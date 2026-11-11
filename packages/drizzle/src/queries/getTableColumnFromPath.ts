import type { SQL } from 'drizzle-orm'
import type { SQLiteTableWithColumns } from 'drizzle-orm/sqlite-core'
import type {
  FlattenedBlock,
  FlattenedField,
  NumberField,
  PayloadRequest,
  RelationshipField,
  TextField,
  Where,
} from 'payload'

import { and, eq, getTableName, isNull, like, notInArray, or, sql } from 'drizzle-orm'
import { type PgTableWithColumns } from 'drizzle-orm/pg-core'
import { APIError, getBranchPredicateSync, getFieldByPath, resolveBranchReadState } from 'payload'
import { fieldShouldBeLocalized, tabHasName } from 'payload/shared'
import toSnakeCase from 'to-snake-case'
import { validate as uuidValidate } from 'uuid'

import type { DrizzleAdapter, GenericColumn } from '../types.js'
import type { BuildQueryJoinAliases } from './buildQuery.js'

import { isPolymorphicRelationship } from '../utilities/isPolymorphicRelationship.js'
import { isUUIDType } from '../utilities/isUUIDType.js'
import { jsonBuildObject } from '../utilities/json.js'
import { DistinctSymbol } from '../utilities/rawConstraint.js'
import { resolveBlockTableName } from '../utilities/validateExistingBlockIsIdentical.js'
import { addJoinTable } from './addJoinTable.js'
import { buildBranchVisibility } from './buildBranchVisibility.js'
import { getTableAlias } from './getTableAlias.js'
import { appendFieldToStoragePath, resolveRelationshipPath } from './resolveRelationshipPath.js'

type Constraint = {
  columnName: string
  table: PgTableWithColumns<any> | SQLiteTableWithColumns<any>
  value: unknown
}

type TableColumn = {
  columnName?: string
  columns?: {
    idType: 'number' | 'text' | 'uuid'
    rawColumn: SQL<unknown>
  }[]
  constraints: Constraint[]
  field: FlattenedField
  getNotNullColumnByValue?: (val: unknown) => string
  pathSegments?: string[]
  rawColumn?: SQL
  table: PgTableWithColumns<any> | SQLiteTableWithColumns<any>
}

type Args = {
  adapter: DrizzleAdapter
  /** The current table when a query is being built with an alias, such as inside a subquery. */
  aliasTable?: PgTableWithColumns<any> | SQLiteTableWithColumns<any>
  collectionPath: string
  columnPrefix?: string
  constraintPath?: string
  constraints?: Constraint[]
  fields: FlattenedField[]
  joins: BuildQueryJoinAliases
  locale?: string
  /** The aliased table that owns a field nested inside an array or block. */
  parentAliasTable?: PgTableWithColumns<any> | SQLiteTableWithColumns<any>
  parentIsLocalized: boolean
  pathSegments: string[]
  req?: Partial<PayloadRequest>
  rootTableName?: string
  selectFields: Record<string, GenericColumn>
  selectLocale?: boolean
  tableName: string
  /**
   * If creating a new table name for arrays and blocks, this suffix should be appended to the table name
   */
  tableNameSuffix?: string
  /**
   * The raw value of the query before sanitization
   */
  value: unknown
}

const getRelationshipJoinCondition = ({
  adapter,
  collectionSlug,
  relationshipID,
  req,
  table,
  value,
}: {
  adapter: DrizzleAdapter
  collectionSlug: string
  relationshipID: GenericColumn
  req?: Partial<PayloadRequest>
  table: TableColumn['table']
  value: unknown
}): SQL => {
  const branchReadState = resolveBranchReadState({ collectionSlug, req })
  const branchPredicate = branchReadState.useBranching
    ? null
    : getBranchPredicateSync({ collectionSlug, req })
  const shouldMatchCanonicalID = Boolean(
    table._branchDocID &&
    (branchReadState.useBranching || branchPredicate || value === DistinctSymbol),
  )
  const identityCondition = shouldMatchCanonicalID
    ? or(eq(table.id, relationshipID), eq(table._branchDocID, relationshipID))
    : eq(table.id, relationshipID)
  const branchCondition = getBranchTableCondition({ adapter, collectionSlug, req, table })

  return branchCondition ? and(identityCondition, branchCondition) : identityCondition
}

export const getBranchTableCondition = ({
  adapter,
  canonicalIDExpression,
  collectionSlug,
  req,
  table,
}: {
  adapter: DrizzleAdapter
  canonicalIDExpression?: SQL
  collectionSlug: string
  req?: Partial<PayloadRequest>
  table: TableColumn['table']
}): SQL | undefined => {
  const branchReadState = resolveBranchReadState({ collectionSlug, req })

  if (branchReadState.useBranching) {
    return buildBranchVisibility({
      adapter,
      branch: branchReadState.branch,
      canonicalIDExpression,
      collectionSlug,
      table,
    })
  }

  const branchPredicate = getBranchPredicateSync({ collectionSlug, req })

  return branchPredicate
    ? buildBranchPredicateCondition({ table, where: branchPredicate })
    : undefined
}

const buildBranchPredicateCondition = ({
  table,
  where,
}: {
  table: TableColumn['table']
  where: Where
}): SQL | undefined => {
  const conditions: SQL[] = []

  for (const [fieldName, condition] of Object.entries(where)) {
    if ((fieldName === 'and' || fieldName === 'or') && Array.isArray(condition)) {
      const nestedConditions = condition
        .map((nestedWhere) => buildBranchPredicateCondition({ table, where: nestedWhere }))
        .filter((nestedCondition): nestedCondition is SQL => Boolean(nestedCondition))
      const nestedResult = fieldName === 'and' ? and(...nestedConditions) : or(...nestedConditions)

      if (nestedResult) {
        conditions.push(nestedResult)
      }
      continue
    }

    const column = table[fieldName]

    if (!column || !condition || typeof condition !== 'object') {
      continue
    }

    if ('equals' in condition) {
      conditions.push(condition.equals === null ? isNull(column) : eq(column, condition.equals))
    }

    if ('not_in' in condition && Array.isArray(condition.not_in) && condition.not_in.length > 0) {
      conditions.push(notInArray(column, condition.not_in))
    }
  }

  return conditions.length === 1 ? conditions[0] : and(...conditions)
}

/**
 * Resolves a field path to the database table and column that store its value.
 *
 * While walking through relationships, arrays, and blocks, the function adds the joins required
 * to reach the final column. Table aliases are used when the path is resolved inside a subquery.
 *
 * @example
 * Resolving `movies.name` adds joins from the parent collection to its relationship table and then
 * to the `movies` table. The returned column is `movies.name`.
 *
 * @returns The final field and column, plus any extra constraints discovered while resolving it.
 */
export const getTableColumnFromPath = ({
  adapter,
  aliasTable,
  collectionPath,
  columnPrefix = '',
  constraintPath: incomingConstraintPath,
  constraints = [],
  fields,
  joins,
  locale: incomingLocale,
  parentAliasTable,
  parentIsLocalized,
  pathSegments: incomingSegments,
  req,
  rootTableName: incomingRootTableName,
  selectFields,
  selectLocale,
  tableName,
  tableNameSuffix = '',
  value,
}: Args): TableColumn => {
  const fieldPath = incomingSegments[0]
  let locale = incomingLocale
  const rootTableName = incomingRootTableName || tableName
  const tableContainingField = parentAliasTable ?? aliasTable ?? adapter.tables[rootTableName]
  let constraintPath = incomingConstraintPath || ''

  const field = fields.find((fieldToFind) => fieldToFind.name === fieldPath)
  let newTableName = tableName

  if (!field && fieldPath === 'id') {
    const idTable = aliasTable ?? adapter.tables[newTableName]

    return {
      columnName: 'id',
      constraints,
      field: {
        name: 'id',
        type: isUUIDType(adapter.idType) ? 'text' : 'number',
      } as NumberField | TextField,
      table: idTable,
    }
  }

  let localizedPathQuery = false
  if (field) {
    const pathSegments = [...incomingSegments]
    const fieldStoragePath = appendFieldToStoragePath({ field, path: constraintPath })

    const isFieldLocalized = fieldShouldBeLocalized({ field, parentIsLocalized })

    // If next segment is a locale,
    // we need to take it out and use it as the locale from this point on
    if (isFieldLocalized && adapter.payload.config.localization) {
      const matchedLocale = adapter.payload.config.localization.localeCodes.find(
        (locale) => locale === pathSegments[1],
      )

      if (matchedLocale) {
        locale = matchedLocale
        localizedPathQuery = true
        pathSegments.splice(1, 1)
      }
    }

    switch (field.type) {
      case 'array': {
        // Localized groups use a locale table for fields like text, but their array tables
        // are named under the group's base table and carry their own _locale column.
        const arrayParentTableName =
          adapter.localesSuffix && tableName.endsWith(adapter.localesSuffix)
            ? tableName.slice(0, -adapter.localesSuffix.length)
            : tableName
        newTableName = adapter.tableNameMap.get(
          `${arrayParentTableName}_${tableNameSuffix}${toSnakeCase(field.name)}`,
        )

        const arrayParentTable = aliasTable || adapter.tables[arrayParentTableName]

        constraintPath = `${fieldStoragePath}.`
        if (
          locale &&
          (isFieldLocalized || parentIsLocalized) &&
          adapter.payload.config.localization
        ) {
          const conditions = [eq(arrayParentTable.id, adapter.tables[newTableName]._parentID)]

          if (selectLocale) {
            selectFields._locale = adapter.tables[newTableName]._locale
          }

          if (locale !== 'all') {
            conditions.push(eq(adapter.tables[newTableName]._locale, locale))
          }
          addJoinTable({
            condition: and(...conditions),
            fansOut: true,
            isOneToMany: true,
            joins,
            table: adapter.tables[newTableName],
          })
        } else {
          addJoinTable({
            condition: eq(arrayParentTable.id, adapter.tables[newTableName]._parentID),
            fansOut: true,
            isOneToMany: true,
            joins,
            table: adapter.tables[newTableName],
          })
        }

        return getTableColumnFromPath({
          adapter,
          collectionPath,
          constraintPath,
          constraints,
          fields: field.flattenedFields,
          joins,
          locale,
          parentAliasTable: aliasTable,
          parentIsLocalized: false,
          pathSegments: pathSegments.slice(1),
          req,
          rootTableName,
          selectFields,
          selectLocale,
          tableName: newTableName,
          value,
        })
      }
      case 'blocks': {
        if (adapter.blocksAsJSON) {
          break
        }
        let blockTableColumn: TableColumn
        let newTableName: string

        // handle blockType queries
        if (pathSegments[1] === 'blockType') {
          // find the block config using the value
          const blockTypes = Array.isArray(value) ? value : [value]
          blockTypes.forEach((blockType) => {
            const fieldBlock = field.blocks.find((block) =>
              typeof block === 'string' ? block === blockType : block.slug === blockType,
            )
            const registeredBlocks: Record<string, FlattenedBlock | undefined> =
              adapter.payload.blocks
            const block: FlattenedBlock | undefined =
              typeof fieldBlock === 'string' ? registeredBlocks[fieldBlock] : fieldBlock

            if (!block) {
              throw new APIError('Block was not found', 400)
            }

            newTableName = resolveBlockTableName(
              block,
              adapter.tableNameMap.get(`${tableName}_blocks_${toSnakeCase(block.slug)}`),
            )

            const { newAliasTable } = getTableAlias({ adapter, tableName: newTableName })

            joins.push({
              condition: eq(adapter.tables[tableName].id, newAliasTable._parentID),
              fansOut: true,
              table: newAliasTable,
            })
            constraints.push({
              columnName: '_path',
              table: newAliasTable,
              value: `${constraintPath}${pathSegments[0]}`,
            })
          })
          return {
            constraints,
            field,
            getNotNullColumnByValue: () => 'id',
            table: adapter.tables[tableName],
          }
        }

        const hasBlockField = field.blocks.some((_block) => {
          const block = typeof _block === 'string' ? adapter.payload.blocks[_block] : _block

          newTableName = resolveBlockTableName(
            block,
            adapter.tableNameMap.get(`${tableName}_blocks_${toSnakeCase(block.slug)}`),
          )

          let result: TableColumn
          const blockConstraints = []
          const blockSelectFields = {}

          let blockJoin: BuildQueryJoinAliases[0]
          if (isFieldLocalized && adapter.payload.config.localization) {
            const conditions = [
              eq(
                (aliasTable || adapter.tables[tableName]).id,
                adapter.tables[newTableName]._parentID,
              ),
            ]

            if (locale !== 'all') {
              conditions.push(eq(adapter.tables[newTableName]._locale, locale))
            }

            blockJoin = {
              condition: and(...conditions),
              fansOut: true,
              table: adapter.tables[newTableName],
            }
          } else {
            blockJoin = {
              condition: eq(
                (aliasTable || adapter.tables[tableName]).id,
                adapter.tables[newTableName]._parentID,
              ),
              fansOut: true,
              table: adapter.tables[newTableName],
            }
          }

          // Create a new reference for nested joins
          const newJoins = [...joins]

          try {
            result = getTableColumnFromPath({
              adapter,
              collectionPath,
              constraintPath: `${fieldStoragePath}.`,
              constraints: blockConstraints,
              fields: block.flattenedFields,
              joins: newJoins,
              locale,
              // Relationship and hasMany rows belong to the document, so they join on its table.
              parentAliasTable: parentAliasTable ?? aliasTable,
              parentIsLocalized: parentIsLocalized || field.localized,
              pathSegments: pathSegments.slice(1),
              req,
              rootTableName,
              selectFields: blockSelectFields,
              selectLocale,
              tableName: newTableName,
              value,
            })
          } catch (_) {
            // this is fine, not every block will have the field
          }
          if (!result) {
            return
          }
          blockTableColumn = result
          constraints = constraints.concat(blockConstraints)
          selectFields = { ...selectFields, ...blockSelectFields }

          const previousLength = joins.length
          joins.push(blockJoin)
          // Append new joins AFTER the block join to prevent errors with missing FROM clause.
          if (newJoins.length > previousLength) {
            for (let i = previousLength; i < newJoins.length; i++) {
              joins.push(newJoins[i])
            }
          }
          return true
        })
        if (hasBlockField) {
          return {
            columnName: blockTableColumn.columnName,
            constraints,
            field: blockTableColumn.field,
            pathSegments: pathSegments.slice(1),
            rawColumn: blockTableColumn.rawColumn,
            table: blockTableColumn.table,
          }
        }
        break
      }

      case 'group': {
        if (
          locale &&
          isFieldLocalized &&
          adapter.payload.config.localization &&
          !pathEntersArray({ fields: field.flattenedFields, pathSegments: pathSegments.slice(1) })
        ) {
          newTableName = `${tableName}${adapter.localesSuffix}`

          let condition = eq(adapter.tables[tableName].id, adapter.tables[newTableName]._parentID)

          if (locale !== 'all') {
            condition = and(condition, eq(adapter.tables[newTableName]._locale, locale))
          }

          addJoinTable({
            condition,
            joins,
            table: adapter.tables[newTableName],
          })
        }
        return getTableColumnFromPath({
          adapter,
          aliasTable,
          collectionPath,
          columnPrefix: `${columnPrefix}${field.name}_`,
          constraintPath: `${fieldStoragePath}.`,
          constraints,
          fields: field.flattenedFields,
          joins,
          locale,
          parentAliasTable,
          parentIsLocalized: parentIsLocalized || field.localized,
          pathSegments: pathSegments.slice(1),
          req,
          rootTableName,
          selectFields,
          selectLocale,
          tableName: newTableName,
          tableNameSuffix: `${tableNameSuffix}${toSnakeCase(field.name)}_`,
          value,
        })
      }

      case 'join': {
        if (Array.isArray(field.collection)) {
          throw new APIError('Not supported')
        }

        const newCollectionPath = pathSegments.slice(1).join('.')

        // Filtering through a polymorphic `on` relationship is not supported: it is stored in the
        // `_rels` table with no direct column to correlate on, which would otherwise build invalid SQL.
        const onRelationshipField = getFieldByPath({
          fields: adapter.payload.collections[field.collection].config.flattenedFields,
          path: field.on,
        })?.field

        if (
          onRelationshipField &&
          (onRelationshipField.type === 'relationship' || onRelationshipField.type === 'upload') &&
          Array.isArray(onRelationshipField.relationTo)
        ) {
          throw new APIError('Not supported')
        }

        if (field.hasMany) {
          const relationTableName = `${adapter.tableNameMap.get(toSnakeCase(field.collection))}${adapter.relationshipsSuffix}`

          const existingTable = joins.find(
            (e) => e.queryPath === `${constraintPath}${field.name}._rels`,
          )

          const aliasRelationshipTable = (existingTable?.table ??
            getTableAlias({
              adapter,
              tableName: relationTableName,
            }).newAliasTable) as PgTableWithColumns<any>

          const relationshipField = getFieldByPath({
            fields: adapter.payload.collections[field.collection].config.flattenedFields,
            path: field.on,
          })
          if (!relationshipField) {
            throw new APIError('Relationship was not found')
          }

          if (!existingTable) {
            addJoinTable({
              condition: and(
                eq(
                  tableContainingField.id,
                  aliasRelationshipTable[
                    `${(relationshipField.field as RelationshipField).relationTo as string}ID`
                  ],
                ),
                like(aliasRelationshipTable.path, field.on),
              ),
              fansOut: true,
              joins,
              queryPath: `${constraintPath}${field.name}._rels`,
              table: aliasRelationshipTable,
            })
          }

          if (newCollectionPath === 'id') {
            return {
              columnName: 'parent',
              constraints,
              field: {
                name: 'id',
                type: isUUIDType(adapter.idType) ? 'text' : 'number',
              } as NumberField | TextField,
              table: aliasRelationshipTable,
            }
          }

          const relationshipConfig = adapter.payload.collections[field.collection].config
          const relationshipTableName = adapter.tableNameMap.get(
            toSnakeCase(relationshipConfig.slug),
          )

          // parent to relationship join table
          const relationshipFields = relationshipConfig.flattenedFields

          const existingMainTable = joins.find(
            (e) => e.queryPath === `${constraintPath}${field.name}`,
          )

          const relationshipTable = (existingMainTable?.table ??
            getTableAlias({
              adapter,
              tableName: relationshipTableName,
            }).newAliasTable) as PgTableWithColumns<any>

          if (!existingMainTable) {
            const branchCondition = getBranchTableCondition({
              adapter,
              collectionSlug: field.collection,
              req,
              table: relationshipTable,
            })
            const relationshipCondition = eq(aliasRelationshipTable.parent, relationshipTable.id)

            joins.push({
              condition: branchCondition
                ? and(relationshipCondition, branchCondition)
                : relationshipCondition,
              queryPath: `${constraintPath}${field.name}`,
              table: relationshipTable,
            })
          }

          return getTableColumnFromPath({
            adapter,
            aliasTable: relationshipTable,
            collectionPath: newCollectionPath,
            constraints,
            fields: relationshipFields,
            joins,
            locale,
            // A join reads from a different collection, so localization does not carry over
            parentIsLocalized: false,
            pathSegments: pathSegments.slice(1),
            req,
            rootTableName: relationshipTableName,
            selectFields,
            selectLocale,
            tableName: relationshipTableName,
            value,
          })
        }

        const newTableName = adapter.tableNameMap.get(
          toSnakeCase(adapter.payload.collections[field.collection].config.slug),
        )

        const existingTable = joins.find(
          (e) => e.queryPath === `${constraintPath}${field.name}`,
        )?.table
        const newAliasTable =
          existingTable || getTableAlias({ adapter, tableName: newTableName }).newAliasTable

        if (!existingTable) {
          const onSegments = field.on.split('.')
          const collectionFlattenedFields =
            adapter.payload.collections[field.collection].config.flattenedFields
          const firstSegField =
            onSegments.length > 1
              ? collectionFlattenedFields.find((f) => f.name === onSegments[0])
              : null

          const arrayTableName =
            firstSegField?.type === 'array'
              ? adapter.tableNameMap.get(`${newTableName}_${toSnakeCase(onSegments[0])}`)
              : undefined

          if (arrayTableName) {
            // join from main table to array table
            const { newAliasTable: arrayAliasTable } = getTableAlias({
              adapter,
              tableName: arrayTableName,
            })

            joins.push({
              condition: eq(
                arrayAliasTable[onSegments.slice(1).join('_')],
                aliasTable ? aliasTable.id : adapter.tables[tableName].id,
              ),
              fansOut: true,
              queryPath: `${constraintPath}${field.name}._array`,
              table: arrayAliasTable,
            })

            joins.push({
              condition: (() => {
                const relationshipCondition = eq(newAliasTable['id'], arrayAliasTable._parentID)
                const branchCondition = getBranchTableCondition({
                  adapter,
                  collectionSlug: field.collection,
                  req,
                  table: newAliasTable,
                })

                return branchCondition
                  ? and(relationshipCondition, branchCondition)
                  : relationshipCondition
              })(),
              queryPath: `${constraintPath}${field.name}`,
              table: newAliasTable,
            })
          } else {
            const relationshipCondition = eq(
              newAliasTable[field.on.replaceAll('.', '_')],
              aliasTable ? aliasTable.id : adapter.tables[tableName].id,
            )
            const branchCondition = getBranchTableCondition({
              adapter,
              collectionSlug: field.collection,
              req,
              table: newAliasTable,
            })

            joins.push({
              condition: branchCondition
                ? and(relationshipCondition, branchCondition)
                : relationshipCondition,
              fansOut: true,
              queryPath: `${constraintPath}${field.name}`,
              table: newAliasTable,
            })
          }
        }

        if (newCollectionPath === 'id') {
          return {
            columnName: 'id',
            constraints,
            field: {
              name: 'id',
              type: isUUIDType(adapter.idType) ? 'text' : 'number',
            } as NumberField | TextField,
            table: newAliasTable,
          }
        }

        return getTableColumnFromPath({
          adapter,
          aliasTable: newAliasTable,
          collectionPath: newCollectionPath,
          constraintPath: '',
          constraints,
          fields: adapter.payload.collections[field.collection].config.flattenedFields,
          joins,
          locale,
          // A join reads from a different collection, so localization does not carry over
          parentIsLocalized: false,
          pathSegments: pathSegments.slice(1),
          req,
          selectFields,
          tableName: newTableName,
          value,
        })

        break
      }

      case 'number':
      case 'text': {
        if (field.hasMany) {
          let tableType = 'texts'
          let columnName = 'text'
          if (field.type === 'number') {
            tableType = 'numbers'
            columnName = 'number'
          }
          newTableName = `${rootTableName}_${tableType}`

          const existingTable = joins.find((e) => e.queryPath === fieldStoragePath)

          const table = (existingTable?.table ??
            getTableAlias({ adapter, tableName: newTableName })
              .newAliasTable) as PgTableWithColumns<any>

          const joinConstraints = [
            eq(tableContainingField.id, table.parent),
            like(table.path, fieldStoragePath),
          ]

          if (locale && isFieldLocalized && adapter.payload.config.localization) {
            const conditions = [...joinConstraints]

            if (locale !== 'all') {
              conditions.push(eq(table._locale, locale))
            }

            addJoinTable({
              condition: and(...conditions),
              fansOut: true,
              joins,
              queryPath: fieldStoragePath,
              table,
            })
          } else {
            addJoinTable({
              condition: and(...joinConstraints),
              fansOut: true,
              joins,
              queryPath: fieldStoragePath,
              table,
            })
          }

          return {
            columnName,
            constraints,
            field,
            table,
          }
        }
        break
      }
      case 'relationship':
      case 'upload': {
        const newCollectionPath = pathSegments.slice(1).join('.')
        const relationshipQueryPath = `${getTableName(tableContainingField)}.${fieldStoragePath}._rels`
        const targetQueryPath = `${getTableName(tableContainingField)}.${fieldStoragePath}._target${isFieldLocalized && locale ? `.${locale}` : ''}`

        if (Array.isArray(field.relationTo) || field.hasMany) {
          const relationshipPath = resolveRelationshipPath({
            adapter,
            fields,
            locale,
            parentIsLocalized,
            path: field.name,
            pathPrefix: constraintPath,
          })

          if (!relationshipPath) {
            throw new APIError(`Relationship path could not be resolved: ${collectionPath}`)
          }

          let relationshipFields: FlattenedField[]
          const relationTableName = `${rootTableName}${adapter.relationshipsSuffix}`

          const existingJoin = joins.find((e) => e.queryPath === relationshipQueryPath)

          let aliasRelationshipTable: PgTableWithColumns<any> | SQLiteTableWithColumns<any>
          let aliasRelationshipTableName: string
          if (existingJoin) {
            aliasRelationshipTable = existingJoin.table
            aliasRelationshipTableName = getTableName(existingJoin.table)
          } else {
            const res = getTableAlias({
              adapter,
              tableName: relationTableName,
            })
            aliasRelationshipTable = res.newAliasTable
            aliasRelationshipTableName = res.newAliasTableName
          }

          if (selectLocale && relationshipPath.isLocalized && adapter.payload.config.localization) {
            selectFields._locale = aliasRelationshipTable.locale
          }

          // Join in the relationships table
          if (
            relationshipPath.locale &&
            relationshipPath.locale !== 'all' &&
            relationshipPath.isLocalized &&
            adapter.payload.config.localization
          ) {
            const conditions = [
              eq(tableContainingField.id, aliasRelationshipTable.parent),
              like(aliasRelationshipTable.path, relationshipPath.path),
            ]

            conditions.push(eq(aliasRelationshipTable.locale, relationshipPath.locale))

            addJoinTable({
              condition: and(...conditions),
              fansOut: true,
              joins,
              queryPath: relationshipQueryPath,
              table: aliasRelationshipTable,
            })
          } else {
            // Join in the relationships table
            addJoinTable({
              condition: and(
                eq(tableContainingField.id, aliasRelationshipTable.parent),
                like(aliasRelationshipTable.path, relationshipPath.path),
              ),
              fansOut: true,
              joins,
              queryPath: relationshipQueryPath,
              table: aliasRelationshipTable,
            })
          }

          selectFields[`${relationTableName}.path`] = aliasRelationshipTable.path

          let newAliasTable

          if (typeof field.relationTo === 'string') {
            const relationshipConfig = adapter.payload.collections[field.relationTo].config

            newTableName = adapter.tableNameMap.get(toSnakeCase(relationshipConfig.slug))

            // parent to relationship join table
            relationshipFields = relationshipConfig.flattenedFields
            const existingTargetJoin = joins.find((join) => join.queryPath === targetQueryPath)

            if (existingTargetJoin) {
              newAliasTable = existingTargetJoin.table
            } else {
              ;({ newAliasTable } = getTableAlias({ adapter, tableName: newTableName }))

              const relationshipID = aliasRelationshipTable[`${field.relationTo}ID`]
              const condition = getRelationshipJoinCondition({
                adapter,
                collectionSlug: field.relationTo,
                relationshipID,
                req,
                table: newAliasTable,
                value,
              })

              joins.push({
                condition,
                queryPath: targetQueryPath,
                table: newAliasTable,
              })
            }

            if (newCollectionPath === '' || (newCollectionPath === 'id' && !existingTargetJoin)) {
              return {
                columnName: `${field.relationTo}ID`,
                constraints,
                field,
                table: aliasRelationshipTable,
              }
            }
          } else if (newCollectionPath === 'value') {
            const hasCustomCollectionWithCustomID = field.relationTo.some(
              (relationTo) => !!adapter.payload.collections[relationTo].customIDType,
            )

            const columns: TableColumn['columns'] = field.relationTo
              .map((relationTo) => {
                let idType: 'number' | 'text' | 'uuid' = isUUIDType(adapter.idType)
                  ? 'uuid'
                  : 'number'

                const { customIDType } = adapter.payload.collections[relationTo]

                if (customIDType) {
                  idType = customIDType
                }

                const idTypeTextOrUuid = idType === 'text' || idType === 'uuid'

                // Do not add the column to OR if we know that it can't match by the type
                // We can't do the same with idType: 'number' because `value` can be from the REST search query params
                if (typeof value === 'number' && idTypeTextOrUuid) {
                  return null
                }

                if (
                  Array.isArray(value) &&
                  value.every((val) => typeof val === 'number') &&
                  idTypeTextOrUuid
                ) {
                  return null
                }

                // Do not add the UUID type column if incoming query value doesn't match UUID. If there aren't any collections with
                // a custom ID type, we skip this check
                // We need this because Postgres throws an error if querying by UUID column with a value that isn't a valid UUID.
                if (
                  value &&
                  !Array.isArray(value) &&
                  idType === 'uuid' &&
                  hasCustomCollectionWithCustomID
                ) {
                  if (!uuidValidate(value)) {
                    return null
                  }
                }

                if (
                  Array.isArray(value) &&
                  idType === 'uuid' &&
                  hasCustomCollectionWithCustomID &&
                  !value.some((val) => uuidValidate(val))
                ) {
                  return null
                }

                const relationTableName = adapter.tableNameMap.get(
                  toSnakeCase(adapter.payload.collections[relationTo].config.slug),
                )

                return {
                  idType,
                  rawColumn: sql.raw(`"${aliasRelationshipTableName}"."${relationTableName}_id"`),
                }
              })
              .filter(Boolean)

            return {
              columns,
              constraints,
              field,
              table: aliasRelationshipTable,
            }
          } else if (newCollectionPath === 'relationTo') {
            const relationTo = Array.isArray(field.relationTo)
              ? field.relationTo
              : [field.relationTo]

            return {
              constraints,
              field,
              getNotNullColumnByValue: (val) => {
                const matchedRelation = relationTo.find((relation) => relation === val)
                if (matchedRelation) {
                  return `${matchedRelation}ID`
                }
                return undefined
              },
              table: aliasRelationshipTable,
            }
          } else if (isPolymorphicRelationship(value)) {
            const { relationTo } = value

            const relationTableName = adapter.tableNameMap.get(
              toSnakeCase(adapter.payload.collections[relationTo].config.slug),
            )

            return {
              constraints,
              field,
              rawColumn: sql.raw(`"${aliasRelationshipTableName}"."${relationTableName}_id"`),
              table: aliasRelationshipTable,
            }
          } else if (value === DistinctSymbol) {
            const obj: Record<string, SQL> = {}

            field.relationTo.forEach((relationTo) => {
              const relationTableName = adapter.tableNameMap.get(
                toSnakeCase(adapter.payload.collections[relationTo].config.slug),
              )

              obj[relationTo] = sql.raw(`"${aliasRelationshipTableName}"."${relationTableName}_id"`)
            })

            let rawColumn = jsonBuildObject(adapter, obj)
            if (adapter.name === 'postgres') {
              rawColumn = sql`${rawColumn}::text`
            }

            return {
              constraints,
              field,
              rawColumn,
              table: aliasRelationshipTable,
            }
          } else {
            throw new APIError('Not supported')
          }

          return getTableColumnFromPath({
            adapter,
            aliasTable: newAliasTable,
            collectionPath: newCollectionPath,
            constraints,
            fields: relationshipFields,
            joins,
            locale,
            // A relationship jumps to a different collection, so localization does not carry over
            parentIsLocalized: false,
            pathSegments: pathSegments.slice(1),
            req,
            rootTableName: newTableName,
            selectFields,
            selectLocale,
            tableName: newTableName,
            value,
          })
        } else if (
          pathSegments.length > 1 &&
          (!(pathSegments.length === 2 && pathSegments[1] === 'id') ||
            joins.some((join) => join.queryPath === targetQueryPath))
        ) {
          // simple relationships
          const columnName = `${columnPrefix}${field.name}`
          const newTableName = adapter.tableNameMap.get(
            toSnakeCase(adapter.payload.collections[field.relationTo].config.slug),
          )
          const existingTargetJoin = joins.find((join) => join.queryPath === targetQueryPath)
          const newAliasTable = (existingTargetJoin?.table ??
            getTableAlias({ adapter, tableName: newTableName }).newAliasTable) as ReturnType<
            typeof getTableAlias
          >['newAliasTable']

          if (!existingTargetJoin && isFieldLocalized && adapter.payload.config.localization) {
            const { newAliasTable: aliasLocaleTable } = getTableAlias({
              adapter,
              tableName: `${rootTableName}${adapter.localesSuffix}`,
            })

            const condtions = [eq(aliasLocaleTable._parentID, tableContainingField.id)]

            if (selectLocale) {
              selectFields._locale = aliasLocaleTable._locale
            }

            if (locale !== 'all') {
              condtions.push(eq(aliasLocaleTable._locale, locale))
            }

            addJoinTable({
              condition: and(...condtions),
              joins,
              table: aliasLocaleTable,
            })

            const condition = getRelationshipJoinCondition({
              adapter,
              collectionSlug: field.relationTo,
              relationshipID: aliasLocaleTable[columnName],
              req,
              table: newAliasTable,
              value,
            })

            joins.push({
              condition,
              queryPath: targetQueryPath,
              table: newAliasTable,
            })
          } else if (!existingTargetJoin) {
            const relationshipID = aliasTable
              ? aliasTable[columnName]
              : adapter.tables[tableName][columnName]
            const condition = getRelationshipJoinCondition({
              adapter,
              collectionSlug: field.relationTo,
              relationshipID,
              req,
              table: newAliasTable,
              value,
            })

            joins.push({ condition, queryPath: targetQueryPath, table: newAliasTable })
          }

          return getTableColumnFromPath({
            adapter,
            aliasTable: newAliasTable,
            collectionPath: newCollectionPath,
            constraintPath: '',
            constraints,
            fields: adapter.payload.collections[field.relationTo].config.flattenedFields,
            joins,
            locale,
            // A relationship jumps to a different collection, so localization does not carry over
            parentIsLocalized: false,
            pathSegments: pathSegments.slice(1),
            req,
            selectFields,
            tableName: newTableName,
            value,
          })
        }

        break
      }

      case 'select': {
        if (field.hasMany) {
          const newTableName = adapter.tableNameMap.get(
            `${tableName}_${tableNameSuffix}${toSnakeCase(field.name)}`,
          )

          const idColumn = (aliasTable ?? adapter.tables[tableName]).id
          if (locale && isFieldLocalized && adapter.payload.config.localization) {
            const conditions = [
              eq(idColumn, adapter.tables[newTableName].parent),
              eq(adapter.tables[newTableName]._locale, locale),
            ]

            if (locale !== 'all') {
              conditions.push(eq(adapter.tables[newTableName]._locale, locale))
            }

            addJoinTable({
              condition: and(...conditions),
              fansOut: true,
              joins,
              table: adapter.tables[newTableName],
            })
          } else {
            addJoinTable({
              condition: eq(idColumn, adapter.tables[newTableName].parent),
              fansOut: true,
              joins,
              table: adapter.tables[newTableName],
            })
          }

          return {
            columnName: 'value',
            constraints,
            field,
            table: adapter.tables[newTableName],
          }
        }
        break
      }

      case 'tab': {
        if (tabHasName(field)) {
          return getTableColumnFromPath({
            adapter,
            aliasTable,
            collectionPath,
            columnPrefix: `${columnPrefix}${field.name}_`,
            constraintPath: `${fieldStoragePath}.`,
            constraints,
            fields: field.flattenedFields,
            joins,
            locale,
            parentAliasTable,
            parentIsLocalized: parentIsLocalized || field.localized,
            pathSegments: pathSegments.slice(1),
            req,
            rootTableName,
            selectFields,
            selectLocale,
            tableName: newTableName,
            tableNameSuffix: `${tableNameSuffix}${toSnakeCase(field.name)}_`,
            value,
          })
        }
        return getTableColumnFromPath({
          adapter,
          aliasTable,
          collectionPath,
          columnPrefix,
          constraintPath,
          constraints,
          fields: field.flattenedFields,
          joins,
          locale,
          parentAliasTable,
          parentIsLocalized: parentIsLocalized || field.localized,
          pathSegments: pathSegments.slice(1),
          req,
          rootTableName,
          selectFields,
          selectLocale,
          tableName: newTableName,
          tableNameSuffix,
          value,
        })
      }

      default: {
        // fall through
        break
      }
    }

    let newTable = adapter.tables[newTableName]

    if (isFieldLocalized && adapter.payload.config.localization) {
      // If localized, we go to localized table and set aliasTable to undefined
      // so it is not picked up below to be used as targetTable
      const parentTable = aliasTable || adapter.tables[tableName]
      newTableName = `${tableName}${adapter.localesSuffix}`

      // use an alias because the same query may contain constraints with different locale value
      if (localizedPathQuery) {
        const { newAliasTable } = getTableAlias({ adapter, tableName: newTableName })
        newTable = newAliasTable
      } else {
        newTable = adapter.tables[newTableName]
      }

      let condition = eq(parentTable.id, newTable._parentID)

      if (locale !== 'all') {
        condition = and(condition, eq(newTable._locale, locale))
      }

      if (selectLocale) {
        selectFields._locale = newTable._locale
      }

      addJoinTable({
        condition,
        joins,
        table: newTable,
      })

      aliasTable = undefined
    }

    const targetTable = aliasTable || newTable
    const columnName =
      field.name === 'id' &&
      !columnPrefix &&
      adapter.rawTableKinds?.get(newTableName) === 'field' &&
      targetTable._uuid
        ? '_uuid'
        : `${columnPrefix}${field.name}`

    selectFields[`${newTableName}.${columnPrefix}${field.name}`] = targetTable[columnName]

    return {
      columnName,
      constraints,
      field,
      pathSegments,
      table: targetTable,
    }
  }

  throw new APIError(`Cannot find field for path at ${fieldPath}`)
}

const pathEntersArray = ({
  fields,
  pathSegments,
}: {
  fields: FlattenedField[]
  pathSegments: string[]
}): boolean => {
  let currentFields = fields

  for (const segment of pathSegments) {
    const field = currentFields.find((field) => field.name === segment)

    if (field?.type === 'array') {
      return true
    }

    if (field?.type !== 'group' && field?.type !== 'tab') {
      return false
    }

    currentFields = field.flattenedFields
  }

  return false
}
