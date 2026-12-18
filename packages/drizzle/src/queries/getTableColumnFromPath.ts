import type { SQL } from 'drizzle-orm'
import type { SQLiteTableWithColumns } from 'drizzle-orm/sqlite-core'
import type {
  FlattenedBlock,
  FlattenedField,
  NumberField,
  RelationshipField,
  TextField,
} from 'payload'

import { and, eq, getTableName, like, sql } from 'drizzle-orm'
import { type PgTableWithColumns } from 'drizzle-orm/pg-core'
import { APIError, getFieldByPath } from 'payload'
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
  /**
   * `true` when the current table is a `<collection>_blocks_<block>` table shared by two block
   * fields and therefore aliased per field. Localized and nested child joins must then be aliased
   * too, so each field's locale rows stay bound to its own block alias instead of collapsing onto a
   * single join via `addJoinTable`.
   */
  withinSharedBlockTable?: boolean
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
  rootTableName: incomingRootTableName,
  selectFields,
  selectLocale,
  tableName,
  tableNameSuffix = '',
  value,
  withinSharedBlockTable,
}: Args): TableColumn => {
  const fieldPath = incomingSegments[0]
  let locale = incomingLocale
  const rootTableName = incomingRootTableName || tableName
  const tableContainingField = parentAliasTable ?? aliasTable ?? adapter.tables[rootTableName]
  let constraintPath = incomingConstraintPath || ''

  const field = fields.find((fieldToFind) => fieldToFind.name === fieldPath)
  let newTableName = tableName

  if (!field && fieldPath === 'id') {
    selectFields.id = adapter.tables[newTableName].id
    return {
      columnName: 'id',
      constraints,
      field: {
        name: 'id',
        type: isUUIDType(adapter.idType) ? 'text' : 'number',
      } as NumberField | TextField,
      table: adapter.tables[newTableName],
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

        // An array in a shared block table is shared too, so alias it per field like the block.
        const arrayTable = withinSharedBlockTable
          ? getTableAlias({ adapter, tableName: newTableName }).newAliasTable
          : adapter.tables[newTableName]

        constraintPath = `${fieldStoragePath}.`
        if (
          locale &&
          (isFieldLocalized || parentIsLocalized) &&
          adapter.payload.config.localization
        ) {
          const conditions = [eq(arrayParentTable.id, arrayTable._parentID)]

          if (selectLocale) {
            selectFields._locale = arrayTable._locale
          }

          if (locale !== 'all') {
            conditions.push(eq(arrayTable._locale, locale))
          }
          addJoinTable({
            condition: and(...conditions),
            fansOut: true,
            isOneToMany: true,
            joins,
            table: arrayTable,
          })
        } else {
          addJoinTable({
            condition: eq(arrayParentTable.id, arrayTable._parentID),
            fansOut: true,
            isOneToMany: true,
            joins,
            table: arrayTable,
          })
        }

        return getTableColumnFromPath({
          adapter,
          aliasTable: withinSharedBlockTable ? arrayTable : undefined,
          collectionPath,
          constraintPath,
          constraints,
          fields: field.flattenedFields,
          joins,
          locale,
          // `_texts`/`_numbers`/`_rels` rows store the document id in `parent`, so a hasMany or
          // relationship leaf nested in this array must resolve its owner to the document, not the
          // array (or an enclosing block) alias.
          parentAliasTable: tableContainingField,
          parentIsLocalized: false,
          pathSegments: pathSegments.slice(1),
          rootTableName,
          selectFields,
          selectLocale,
          tableName: newTableName,
          value,
          withinSharedBlockTable,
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

          // Fields that allow the same block share one table, told apart by `_path`. Alias the
          // table per field and join on its `_path` so a query matches only this field's rows, and
          // two such fields can be combined with `and` / `or` without reusing the same alias.
          // Predicates and sorts on the same field and locale reuse its alias, so they read the
          // same rows.
          const owner = aliasTable || adapter.tables[tableName]
          const blockPath = `${constraintPath}${field.name}`
          const blockLocale = isFieldLocalized ? `:${locale}` : ''
          const blockQueryPath = `${getTableName(owner)}.${blockPath}.${newTableName}${blockLocale}`
          const existingBlockJoin = joins.find((e) => e.queryPath === blockQueryPath)
          const blockTable = (existingBlockJoin?.table ??
            getTableAlias({ adapter, tableName: newTableName })
              .newAliasTable) as PgTableWithColumns<any>

          // Scope `_path` in the join, not the WHERE, so a field with no blocks still gets a null
          // row from the LEFT JOIN and matches `equals: null` / `exists: false`.
          const conditions = [
            eq(owner.id, blockTable._parentID),
            blockPath.includes('%')
              ? like(blockTable._path, blockPath)
              : eq(blockTable._path, blockPath),
          ]

          if (isFieldLocalized && adapter.payload.config.localization && locale !== 'all') {
            conditions.push(eq(blockTable._locale, locale))
          }

          const blockJoin: BuildQueryJoinAliases[0] = {
            condition: and(...conditions),
            fansOut: true,
            queryPath: blockQueryPath,
            table: blockTable,
          }

          // Create a new reference for nested joins
          const newJoins = [...joins]

          try {
            result = getTableColumnFromPath({
              adapter,
              aliasTable: blockTable,
              collectionPath,
              constraintPath: `${fieldStoragePath}.`,
              constraints: blockConstraints,
              fields: block.flattenedFields,
              joins: newJoins,
              locale,
              // Relationship and hasMany rows belong to the document, so they join on its table.
              parentAliasTable: parentAliasTable ?? aliasTable ?? adapter.tables[rootTableName],
              parentIsLocalized: parentIsLocalized || field.localized,
              pathSegments: pathSegments.slice(1),
              rootTableName,
              selectFields: blockSelectFields,
              selectLocale,
              tableName: newTableName,
              value,
              // The shared block table is aliased per field, so localized and nested child joins
              // must be aliased too (see `withinSharedBlockTable`).
              withinSharedBlockTable: true,
            })
          } catch (_) {
            // this is fine, not every block will have the field
          }
          if (!result) {
            return
          }
          blockTableColumn = result
          // A nested blocks field returns a new array, so keep the result's, not the scratch one.
          constraints = constraints.concat(result.constraints ?? blockConstraints)
          selectFields = { ...selectFields, ...blockSelectFields }

          const previousLength = joins.length
          if (!existingBlockJoin) {
            joins.push(blockJoin)
          }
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
        let groupAliasTable = aliasTable
        let groupParentAliasTable = parentAliasTable
        if (
          locale &&
          isFieldLocalized &&
          adapter.payload.config.localization &&
          !pathEntersArray({ fields: field.flattenedFields, pathSegments: pathSegments.slice(1) })
        ) {
          newTableName = `${tableName}${adapter.localesSuffix}`

          // Bind the locales row to the current table's own row — its alias when the group lives in
          // an aliased (shared block) table, since the physical table is not part of the query.
          const localesOwner = aliasTable || adapter.tables[tableName]

          // A shared block table is joined once per field under its own alias, so its locales table
          // must be aliased too; otherwise `addJoinTable` collapses both fields onto one join and
          // every field reads the first block's locale row.
          let localesTable = adapter.tables[newTableName]
          if (withinSharedBlockTable) {
            const { newAliasTable } = getTableAlias({ adapter, tableName: newTableName })
            localesTable = newAliasTable
          }

          let condition = eq(localesOwner.id, localesTable._parentID)

          if (locale !== 'all') {
            condition = and(condition, eq(localesTable._locale, locale))
          }

          addJoinTable({
            condition,
            joins,
            table: localesTable,
          })

          // The group's fields now resolve from the locales table, while hasMany and relationship
          // rows beneath it still belong to the current document — the related document's alias
          // after a relationship hop, or the block's document owner — never the locales row.
          groupAliasTable = localesTable
          groupParentAliasTable = tableContainingField
        }
        return getTableColumnFromPath({
          adapter,
          aliasTable: groupAliasTable,
          collectionPath,
          columnPrefix: `${columnPrefix}${field.name}_`,
          constraintPath: `${fieldStoragePath}.`,
          constraints,
          fields: field.flattenedFields,
          joins,
          locale,
          parentAliasTable: groupParentAliasTable,
          parentIsLocalized: parentIsLocalized || field.localized,
          pathSegments: pathSegments.slice(1),
          rootTableName,
          selectFields,
          selectLocale,
          tableName: newTableName,
          tableNameSuffix: `${tableNameSuffix}${toSnakeCase(field.name)}_`,
          value,
          withinSharedBlockTable,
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

          // See the hasMany text case: a shared block's owners need their own joins.
          const existingTable = withinSharedBlockTable
            ? undefined
            : joins.find((e) => e.queryPath === `${constraintPath}${field.name}._rels`)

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

          const existingMainTable = withinSharedBlockTable
            ? undefined
            : joins.find((e) => e.queryPath === `${constraintPath}${field.name}`)

          const relationshipTable = (existingMainTable?.table ??
            getTableAlias({
              adapter,
              tableName: relationshipTableName,
            }).newAliasTable) as PgTableWithColumns<any>

          if (!existingMainTable) {
            joins.push({
              condition: eq(aliasRelationshipTable.parent, relationshipTable.id),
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
            rootTableName: relationshipTableName,
            selectFields,
            selectLocale,
            tableName: relationshipTableName,
            value,
            withinSharedBlockTable,
          })
        }

        const newTableName = adapter.tableNameMap.get(
          toSnakeCase(adapter.payload.collections[field.collection].config.slug),
        )

        const existingTable = withinSharedBlockTable
          ? undefined
          : joins.find((e) => e.queryPath === `${constraintPath}${field.name}`)?.table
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
              condition: eq(
                (newAliasTable as PgTableWithColumns<any>).id,
                arrayAliasTable._parentID,
              ),
              queryPath: `${constraintPath}${field.name}`,
              table: newAliasTable,
            })
          } else {
            joins.push({
              condition: eq(
                newAliasTable[field.on.replaceAll('.', '_')],
                aliasTable ? aliasTable.id : adapter.tables[tableName].id,
              ),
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
          selectFields,
          tableName: newTableName,
          value,
          withinSharedBlockTable,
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

          // In a shared block the same storage path can belong to different owners (for example
          // through a relationship hop), so each lookup gets its own join.
          const existingTable = withinSharedBlockTable
            ? undefined
            : joins.find((e) => e.queryPath === fieldStoragePath)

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

          // See the hasMany text case: a shared block's owners need their own joins.
          const existingJoin = withinSharedBlockTable
            ? undefined
            : joins.find((e) => e.queryPath === `${constraintPath}.${field.name}`)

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
              queryPath: `${constraintPath}.${field.name}`,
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
              queryPath: `${constraintPath}.${field.name}`,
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
            ;({ newAliasTable } = getTableAlias({ adapter, tableName: newTableName }))

            joins.push({
              condition: eq(newAliasTable.id, aliasRelationshipTable[`${field.relationTo}ID`]),
              table: newAliasTable,
            })

            if (newCollectionPath === '' || newCollectionPath === 'id') {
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
            rootTableName: newTableName,
            selectFields,
            selectLocale,
            tableName: newTableName,
            value,
            withinSharedBlockTable,
          })
        } else if (
          pathSegments.length > 1 &&
          !(pathSegments.length === 2 && pathSegments[1] === 'id')
        ) {
          // simple relationships
          const columnName = `${columnPrefix}${field.name}`
          const newTableName = adapter.tableNameMap.get(
            toSnakeCase(adapter.payload.collections[field.relationTo].config.slug),
          )
          const { newAliasTable } = getTableAlias({ adapter, tableName: newTableName })

          if (isFieldLocalized && adapter.payload.config.localization) {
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

            const localesTable = adapter.tables[`${rootTableName}${adapter.localesSuffix}`]

            addJoinTable({
              condition: and(...condtions),
              joins,
              table: localesTable,
            })

            joins.push({
              condition: eq(localesTable[columnName], newAliasTable.id),
              table: newAliasTable,
            })
          } else {
            joins.push({
              condition: eq(
                newAliasTable.id,
                aliasTable ? aliasTable[columnName] : adapter.tables[tableName][columnName],
              ),
              table: newAliasTable,
            })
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
            selectFields,
            tableName: newTableName,
            value,
            withinSharedBlockTable,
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
          const selectTable = withinSharedBlockTable
            ? getTableAlias({ adapter, tableName: newTableName }).newAliasTable
            : adapter.tables[newTableName]

          if (locale && isFieldLocalized && adapter.payload.config.localization) {
            const conditions = [eq(idColumn, selectTable.parent), eq(selectTable._locale, locale)]

            if (locale !== 'all') {
              conditions.push(eq(selectTable._locale, locale))
            }

            addJoinTable({
              condition: and(...conditions),
              fansOut: true,
              joins,
              table: selectTable,
            })
          } else {
            addJoinTable({
              condition: eq(idColumn, selectTable.parent),
              fansOut: true,
              joins,
              table: selectTable,
            })
          }

          return {
            columnName: 'value',
            constraints,
            field,
            table: selectTable,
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
            rootTableName,
            selectFields,
            selectLocale,
            tableName: newTableName,
            tableNameSuffix: `${tableNameSuffix}${toSnakeCase(field.name)}_`,
            value,
            withinSharedBlockTable,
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
          rootTableName,
          selectFields,
          selectLocale,
          tableName: newTableName,
          tableNameSuffix,
          value,
          withinSharedBlockTable,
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

      // Alias the locales table when the same query may join it more than once: an explicit locale
      // path segment can pin different locales, and a shared block table is joined once per field
      // under its own alias, so each field's locale row must stay bound to that alias rather than
      // being collapsed onto a single shared join by `addJoinTable`.
      if (localizedPathQuery || withinSharedBlockTable) {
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
