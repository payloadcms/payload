import type { FlattenedField, SanitizedCompoundIndex } from 'payload'

import { branchField, InvalidConfiguration, MAIN_BRANCH } from 'payload'
import toSnakeCase from 'to-snake-case'

import type {
  DrizzleAdapter,
  IDType,
  RawColumn,
  RawForeignKey,
  RawIndex,
  RawRelation,
  RawTable,
  RawTableKind,
  RelationMap,
  SetColumnID,
} from '../types.js'

import { createTableName } from '../createTableName.js'
import { buildForeignKeyName } from '../utilities/buildForeignKeyName.js'
import { buildIndexName } from '../utilities/buildIndexName.js'
import { exceedsIdentifierLength, fitIdentifierLength } from '../utilities/fitIdentifierLength.js'
import { isUUIDType } from '../utilities/isUUIDType.js'
import { traverseFields } from './traverseFields.js'

type Args = {
  adapter: DrizzleAdapter
  baseColumns?: Record<string, RawColumn>
  /**
   * After table is created, run these functions to add extra config to the table
   * ie. indexes, multiple columns, etc
   */
  baseForeignKeys?: Record<string, RawForeignKey>
  /**
   * After table is created, run these functions to add extra config to the table
   * ie. indexes, multiple columns, etc
   */
  baseIndexes?: Record<string, RawIndex>
  blocksTableNameMap: Record<string, number>
  buildNumbers?: boolean
  buildRelationships?: boolean
  compoundIndexes?: SanitizedCompoundIndex[]
  disableNotNull: boolean
  disableRelsTableUnique?: boolean
  disableUnique: boolean
  fields: FlattenedField[]
  /** Branch copies may submit the same logical array and block IDs as main. */
  isBranchable?: boolean
  parentIsLocalized: boolean
  rootRelationships?: Set<string>
  rootRelationsToBuild?: RelationMap
  rootTableIDColType?: IDType
  rootTableName?: string
  rootUniqueRelationships?: Set<string>
  setColumnID: SetColumnID
  tableName: string
  timestamps?: boolean
  versions: boolean
  /**
   * Tracks whether or not this table is built
   * from the result of a localized array or block field at some point
   */
  withinLocalizedArrayOrBlock?: boolean
}

type Result = {
  hasLocalizedManyNumberField: boolean
  hasLocalizedManyTextField: boolean
  hasLocalizedRelationshipField: boolean
  hasManyNumberField: 'index' | boolean
  hasManyTextField: 'index' | boolean
  relationsToBuild: RelationMap
}

export const buildTable = ({
  adapter,
  baseColumns = {},
  baseForeignKeys = {},
  baseIndexes = {},
  blocksTableNameMap,
  compoundIndexes,
  disableNotNull,
  disableRelsTableUnique = false,
  disableUnique = false,
  fields,
  isBranchable = false,
  parentIsLocalized,
  rootRelationships,
  rootRelationsToBuild,
  rootTableIDColType,
  rootTableName: incomingRootTableName,
  rootUniqueRelationships,
  setColumnID,
  tableName,
  timestamps,
  versions,
  withinLocalizedArrayOrBlock,
}: Args): Result => {
  const isRoot = !incomingRootTableName
  const rootTableName = incomingRootTableName || tableName
  const columns: Record<string, RawColumn> = baseColumns
  const indexes: Record<string, RawIndex> = baseIndexes

  const localesColumns: Record<string, RawColumn> = {}
  const localesIndexes: Record<string, RawIndex> = {}
  let localesTable: RawTable
  let textsTable: RawTable
  let numbersTable: RawTable

  // Relationships to the base collection
  const relationships: Set<string> = rootRelationships || new Set()

  // Unique relationships to the base collection
  const uniqueRelationships: Set<string> = rootUniqueRelationships || new Set()

  let relationshipsTable: RawTable

  // Drizzle relations
  const relationsToBuild: RelationMap = new Map()

  const idColType: IDType = setColumnID({ adapter, columns, fields })

  const {
    hasLocalizedField,
    hasLocalizedManyNumberField,
    hasLocalizedManyTextField,
    hasLocalizedRelationshipField,
    hasManyNumberField,
    hasManyTextField,
  } = traverseFields({
    adapter,
    blocksTableNameMap,
    columns,
    disableNotNull,
    disableRelsTableUnique,
    disableUnique,
    fields,
    indexes,
    isBranchable,
    localesColumns,
    localesIndexes,
    newTableName: tableName,
    parentIsLocalized,
    parentTableName: tableName,
    relationships,
    relationsToBuild,
    rootRelationsToBuild: rootRelationsToBuild || relationsToBuild,
    rootTableIDColType: rootTableIDColType || idColType,
    rootTableName,
    setColumnID,
    uniqueRelationships,
    versions,
    withinLocalizedArrayOrBlock,
  })

  // split the relationsToBuild by localized and non-localized
  const localizedRelations = new Map()
  const nonLocalizedRelations = new Map()

  relationsToBuild.forEach(({ type, localized, relationName, target }, key) => {
    const map = localized ? localizedRelations : nonLocalizedRelations
    map.set(key, { type, relationName, target })
  })

  if (timestamps) {
    columns.createdAt = {
      name: 'created_at',
      type: 'timestamp',
      defaultNow: true,
      mode: 'string',
      notNull: true,
      precision: 3,
      withTimezone: true,
    }

    columns.updatedAt = {
      name: 'updated_at',
      type: 'timestamp',
      defaultNow: true,
      mode: 'string',
      notNull: true,
      precision: 3,
      withTimezone: true,
    }
  }

  const table: RawTable = {
    name: tableName,
    columns,
    foreignKeys: baseForeignKeys,
    indexes,
  }

  // A table built earlier can already use this name, for example the `_locales` table of an array
  // called `items` next to an array called `itemsLocales`.
  trackTableName({ adapter, kind: isRoot ? 'root' : 'field', tableName })

  adapter.rawTables[tableName] = promoteLongInlineForeignKeys({ adapter, table })

  if (hasLocalizedField || localizedRelations.size) {
    const localeTableName = `${tableName}${adapter.localesSuffix}`
    trackTableName({ adapter, kind: 'companion', tableName: localeTableName })
    adapter.rawTables[localeTableName] = localesTable

    localesColumns.id = {
      name: 'id',
      type: 'serial',
      primaryKey: true,
    }

    localesColumns._locale = {
      name: '_locale',
      type: 'enum',
      locale: true,
      notNull: true,
    }

    localesColumns._parentID = {
      name: '_parent_id',
      type: idColType,
      notNull: true,
    }

    localesIndexes._localeParent = {
      name: buildIndexName({
        name: `${localeTableName}_parent_id_locale_unique`,
        adapter,
        appendSuffix: false,
      }),
      on: ['_parentID', '_locale'],
      unique: true,
    }

    localesTable = {
      name: localeTableName,
      columns: localesColumns,
      foreignKeys: {
        _parentIdFk: {
          name: buildForeignKeyName({ name: `${localeTableName}_parent_id`, adapter }),
          columns: ['_parentID'],
          foreignColumns: [
            {
              name: 'id',
              table: tableName,
            },
          ],
          onDelete: 'cascade',
        },
      },
      indexes: localesIndexes,
    }

    adapter.rawTables[localeTableName] = promoteLongInlineForeignKeys({
      adapter,
      table: localesTable,
    })

    const localeRelations: Record<string, RawRelation> = {
      _parentID: {
        type: 'one',
        fields: [
          {
            name: '_parentID',
            table: localeTableName,
          },
        ],
        references: ['id'],
        relationName: '_locales',
        to: tableName,
      },
    }

    localizedRelations.forEach(({ type, target }, key) => {
      if (type === 'one') {
        localeRelations[key] = {
          type: 'one',
          fields: [
            {
              name: key,
              table: localeTableName,
            },
          ],
          references: ['id'],
          relationName: key,
          to: target,
        }
      }
      if (type === 'many') {
        localeRelations[key] = {
          type: 'many',
          relationName: key,
          to: target,
        }
      }
    })
    adapter.rawRelations[localeTableName] = localeRelations
  }

  if (compoundIndexes) {
    for (const index of compoundIndexes) {
      const hasLocalizedField = index.fields.some((field) => field.pathHasLocalized)
      const canStoreInLocalesTable = index.fields.every(
        ({ path, pathHasLocalized }) => pathHasLocalized || path === branchField,
      )
      const shouldUseLocalesTable = hasLocalizedField && canStoreInLocalesTable
      const columns: string[] = []

      const tableToUse = shouldUseLocalesTable ? localesTable : table

      for (const { path, pathHasLocalized } of index.fields) {
        const canStoreFieldInTable =
          pathHasLocalized === shouldUseLocalesTable ||
          (shouldUseLocalesTable && path === branchField)

        if (!canStoreFieldInTable) {
          throw new InvalidConfiguration(
            `Compound indexes within localized and non localized fields are not supported in SQL. Expected ${path} to be ${shouldUseLocalesTable ? '' : 'non'} localized.`,
          )
        }

        const columnPath = path.replaceAll('.', '_')

        if (shouldUseLocalesTable && path === branchField && !tableToUse.columns[columnPath]) {
          tableToUse.columns[columnPath] = {
            name: branchField,
            type: 'varchar',
            default: MAIN_BRANCH,
            notNull: true,
          }
        }

        if (!tableToUse.columns[columnPath]) {
          throw new InvalidConfiguration(
            `Column ${columnPath} for compound index on ${path} was not found in the ${tableToUse.name} table.`,
          )
        }

        columns.push(columnPath)
      }

      if (shouldUseLocalesTable) {
        columns.push('_locale')
      }

      let name = columns.join('_')
      // truncate against the limit, buildIndexName will handle collisions
      if (name.length > 63) {
        name = 'compound_index'
      }

      const indexName = buildIndexName({ name, adapter })

      tableToUse.indexes[indexName] = {
        name: indexName,
        on: columns,
        unique: disableUnique ? false : index.unique,
      }

      const userFields = index.fields.filter(({ path }) => path !== branchField)

      if (!disableUnique && index.unique && userFields.length === 1) {
        adapter.fieldConstraints[tableToUse.name] ??= {}
        adapter.fieldConstraints[tableToUse.name][indexName] = userFields[0].path
      }
    }
  }

  if (isRoot) {
    if (hasManyTextField) {
      const textsTableName = `${rootTableName}_texts`
      trackTableName({ adapter, kind: 'companion', tableName: textsTableName })
      adapter.rawTables[textsTableName] = textsTable

      const columns: Record<string, RawColumn> = {
        id: {
          name: 'id',
          type: 'serial',
          primaryKey: true,
        },
        order: {
          name: 'order',
          type: 'integer',
          notNull: true,
        },
        parent: {
          name: 'parent_id',
          type: idColType,
          notNull: true,
        },
        path: {
          name: 'path',
          type: 'varchar',

          notNull: true,
        },
        text: {
          name: 'text',
          type: 'varchar',
        },
      }

      if (hasLocalizedManyTextField) {
        columns.locale = {
          name: 'locale',
          type: 'enum',
          locale: true,
        }
      }

      const textsTableIndexes: Record<string, RawIndex> = {
        orderParentIdx: {
          name: buildIndexName({
            name: `${textsTableName}_order_parent`,
            adapter,
            appendSuffix: false,
          }),
          on: ['order', 'parent'],
        },
      }

      if (hasManyTextField === 'index') {
        textsTableIndexes.text_idx = {
          name: buildIndexName({ name: `${textsTableName}_text`, adapter }),
          on: 'text',
        }
      }

      if (hasLocalizedManyTextField) {
        textsTableIndexes.localeParent = {
          name: buildIndexName({
            name: `${textsTableName}_locale_parent`,
            adapter,
            appendSuffix: false,
          }),
          on: ['locale', 'parent'],
        }
      }

      textsTable = {
        name: textsTableName,
        columns,
        foreignKeys: {
          parentFk: {
            name: buildForeignKeyName({ name: `${textsTableName}_parent`, adapter }),
            columns: ['parent'],
            foreignColumns: [
              {
                name: 'id',
                table: tableName,
              },
            ],
            onDelete: 'cascade',
          },
        },
        indexes: textsTableIndexes,
      }

      adapter.rawTables[textsTableName] = textsTable

      adapter.rawRelations[textsTableName] = {
        parent: {
          type: 'one',
          fields: [
            {
              name: 'parent',
              table: textsTableName,
            },
          ],
          references: ['id'],
          relationName: '_texts',
          to: tableName,
        },
      }
    }

    if (hasManyNumberField) {
      const numbersTableName = `${rootTableName}_numbers`
      trackTableName({ adapter, kind: 'companion', tableName: numbersTableName })
      adapter.rawTables[numbersTableName] = numbersTable
      const columns: Record<string, RawColumn> = {
        id: {
          name: 'id',
          type: 'serial',
          primaryKey: true,
        },
        number: {
          name: 'number',
          type: 'numeric',
        },
        order: {
          name: 'order',
          type: 'integer',
          notNull: true,
        },
        parent: {
          name: 'parent_id',
          type: idColType,
          notNull: true,
        },
        path: {
          name: 'path',
          type: 'varchar',
          notNull: true,
        },
      }

      if (hasLocalizedManyNumberField) {
        columns.locale = {
          name: 'locale',
          type: 'enum',
          locale: true,
        }
      }

      const numbersTableIndexes: Record<string, RawIndex> = {
        orderParentIdx: {
          name: buildIndexName({ name: `${numbersTableName}_order_parent`, adapter }),
          on: ['order', 'parent'],
        },
      }

      if (hasManyNumberField === 'index') {
        numbersTableIndexes.numberIdx = {
          name: buildIndexName({ name: `${numbersTableName}_number`, adapter }),
          on: 'number',
        }
      }

      if (hasLocalizedManyNumberField) {
        numbersTableIndexes.localeParent = {
          name: buildIndexName({
            name: `${numbersTableName}_locale_parent`,
            adapter,
            appendSuffix: false,
          }),
          on: ['locale', 'parent'],
        }
      }

      numbersTable = {
        name: numbersTableName,
        columns,
        foreignKeys: {
          parentFk: {
            name: buildForeignKeyName({ name: `${numbersTableName}_parent`, adapter }),
            columns: ['parent'],
            foreignColumns: [
              {
                name: 'id',
                table: tableName,
              },
            ],
            onDelete: 'cascade',
          },
        },
        indexes: numbersTableIndexes,
      }

      adapter.rawTables[numbersTableName] = numbersTable

      adapter.rawRelations[numbersTableName] = {
        parent: {
          type: 'one',
          fields: [
            {
              name: 'parent',
              table: numbersTableName,
            },
          ],
          references: ['id'],
          relationName: '_numbers',
          to: tableName,
        },
      }
    }

    if (relationships.size) {
      const relationshipColumns: Record<string, RawColumn> = {
        id: {
          name: 'id',
          type: 'serial',
          primaryKey: true,
        },
        order: {
          name: 'order',
          type: 'integer',
        },
        parent: {
          name: 'parent_id',
          type: idColType,
          notNull: true,
        },
        path: {
          name: 'path',
          type: 'varchar',
          notNull: true,
        },
      }

      if (hasLocalizedRelationshipField) {
        relationshipColumns.locale = {
          name: 'locale',
          type: 'enum',
          locale: true,
        }
      }

      const relationshipsTableName = `${tableName}${adapter.relationshipsSuffix}`
      trackTableName({ adapter, kind: 'companion', tableName: relationshipsTableName })

      const relationshipIndexes: Record<string, RawIndex> = {
        order: {
          name: buildIndexName({ name: `${relationshipsTableName}_order`, adapter }),
          on: 'order',
        },
        parentIdx: {
          name: buildIndexName({ name: `${relationshipsTableName}_parent`, adapter }),
          on: 'parent',
        },
        pathIdx: {
          name: buildIndexName({ name: `${relationshipsTableName}_path`, adapter }),
          on: 'path',
        },
      }

      if (hasLocalizedRelationshipField) {
        relationshipIndexes.localeIdx = {
          name: buildIndexName({ name: `${relationshipsTableName}_locale`, adapter }),
          on: 'locale',
        }
      }

      const relationshipForeignKeys: Record<string, RawForeignKey> = {
        parentFk: {
          name: buildForeignKeyName({ name: `${relationshipsTableName}_parent`, adapter }),
          columns: ['parent'],
          foreignColumns: [
            {
              name: 'id',
              table: tableName,
            },
          ],
          onDelete: 'cascade',
        },
      }

      relationships.forEach((relationTo) => {
        const relationshipConfig = adapter.payload.collections[relationTo].config
        const formattedRelationTo = createTableName({
          adapter,
          config: relationshipConfig,
          throwValidationError: true,
        })
        let colType: 'integer' | 'numeric' | 'uuid' | 'varchar' = isUUIDType(adapter.idType)
          ? 'uuid'
          : 'integer'
        const relatedCollectionCustomIDType =
          adapter.payload.collections[relationshipConfig.slug]?.customIDType

        if (relatedCollectionCustomIDType === 'number') {
          colType = 'numeric'
        }
        if (relatedCollectionCustomIDType === 'text') {
          colType = 'varchar'
        }

        const colName = `${relationTo}ID`

        relationshipColumns[colName] = {
          name: `${formattedRelationTo}_id`,
          type: colType,
        }

        relationshipForeignKeys[`${relationTo}IdFk`] = {
          name: buildForeignKeyName({
            name: `${relationshipsTableName}_${toSnakeCase(relationTo)}`,
            adapter,
          }),
          columns: [colName],
          foreignColumns: [
            {
              name: 'id',
              table: formattedRelationTo,
            },
          ],
          onDelete: 'cascade',
        }

        const indexColumns = [colName]

        const unique = !disableUnique && uniqueRelationships.has(relationTo)

        if (unique) {
          indexColumns.push('path')
        }
        if (hasLocalizedRelationshipField) {
          indexColumns.push('locale')
        }

        const indexName = buildIndexName({
          name: `${relationshipsTableName}_${formattedRelationTo}_id`,
          adapter,
        })

        relationshipIndexes[indexName] = {
          name: indexName,
          on: indexColumns,
          unique,
        }
      })

      relationshipsTable = {
        name: relationshipsTableName,
        columns: relationshipColumns,
        foreignKeys: relationshipForeignKeys,
        indexes: relationshipIndexes,
      }

      adapter.rawTables[relationshipsTableName] = relationshipsTable

      const relationshipsTableRelations: Record<string, RawRelation> = {
        parent: {
          type: 'one',
          fields: [
            {
              name: 'parent',
              table: relationshipsTableName,
            },
          ],
          references: ['id'],
          relationName: '_rels',
          to: tableName,
        },
      }

      relationships.forEach((relationTo) => {
        const relatedTableName = createTableName({
          adapter,
          config: adapter.payload.collections[relationTo].config,
          throwValidationError: true,
        })
        const idColumnName = `${relationTo}ID`

        relationshipsTableRelations[idColumnName] = {
          type: 'one',
          fields: [
            {
              name: idColumnName,
              table: relationshipsTableName,
            },
          ],
          references: ['id'],
          relationName: relationTo,
          to: relatedTableName,
        }
      })
      adapter.rawRelations[relationshipsTableName] = relationshipsTableRelations
    }
  }

  const tableRelations: Record<string, RawRelation> = {}

  nonLocalizedRelations.forEach(({ type, relationName, target }, key) => {
    if (type === 'one') {
      tableRelations[key] = {
        type: 'one',
        fields: [
          {
            name: key,
            table: tableName,
          },
        ],
        references: ['id'],
        relationName: key,
        to: target,
      }
    }
    if (type === 'many') {
      tableRelations[key] = {
        type: 'many',
        relationName: relationName || key,
        to: target,
      }
    }
  })

  if (hasLocalizedField) {
    tableRelations._locales = {
      type: 'many',
      relationName: '_locales',
      to: localesTable.name,
    }
  }

  if (isRoot && textsTable) {
    tableRelations._texts = {
      type: 'many',
      relationName: '_texts',
      to: textsTable.name,
    }
  }

  if (isRoot && numbersTable) {
    tableRelations._numbers = {
      type: 'many',
      relationName: '_numbers',
      to: numbersTable.name,
    }
  }

  if (relationships.size && relationshipsTable) {
    tableRelations._rels = {
      type: 'many',
      relationName: '_rels',
      to: relationshipsTable.name,
    }
  }

  adapter.rawRelations[tableName] = tableRelations

  return {
    hasLocalizedManyNumberField,
    hasLocalizedManyTextField,
    hasLocalizedRelationshipField,
    hasManyNumberField,
    hasManyTextField,
    relationsToBuild,
  }
}

/**
 * Records what a table name is used for before the table is written, since writing a second table
 * with the same name replaces the first.
 *
 * Companion tables (`_locales`, `_texts`, `_numbers`, `_rels`) are named by appending a suffix to
 * the parent table name, so they can match an array, block or `hasMany` select table. That clash is
 * recorded, and `buildRawSchema` builds the schema again with a new name for the field table.
 *
 * Any other clash keeps the schema it has always had and is only reported. Renaming can't fix two
 * field tables with the same name, since both would get the same new name.
 */
const trackTableName = ({
  adapter,
  kind,
  tableName,
}: {
  adapter: DrizzleAdapter
  kind: RawTableKind
  tableName: string
}): void => {
  const existingKind = adapter.rawTableKinds?.get(tableName)

  if (existingKind) {
    const isFieldAndCompanion =
      (existingKind === 'field' && kind === 'companion') ||
      (existingKind === 'companion' && kind === 'field')

    if (isFieldAndCompanion) {
      adapter.subTableNameClashes?.add(tableName)
    } else {
      adapter.sharedTableNames?.add(tableName)
    }
  }

  adapter.rawTableKinds?.set(tableName, kind)
}

/**
 * Single-relation relationship/upload columns use Drizzle's inline `.references()`, which names
 * the foreign key `<table>_<column>_<target>_<targetColumn>_fk` with no way to override it.
 * When that name exceeds the Postgres identifier limit, Postgres stores a truncated name, so push
 * never matches it and drops and re-adds the foreign key on every run, which can fail with
 * "already exists". Those foreign keys are moved to explicitly named table-level foreign keys
 * instead. Names that fit, and every foreign key on non-Postgres adapters, keep `.references()`.
 */
const promoteLongInlineForeignKeys = ({
  adapter,
  table,
}: {
  adapter: DrizzleAdapter
  table: RawTable
}): RawTable => {
  for (const [columnKey, column] of Object.entries(table.columns)) {
    if (!column.reference) {
      continue
    }

    const { name: targetColumnName, onDelete, table: targetTableName } = column.reference
    const drizzleForeignKeyName = `${table.name}_${column.name}_${targetTableName}_${targetColumnName}`

    if (!exceedsIdentifierLength({ adapter, identifier: `${drizzleForeignKeyName}_fk` })) {
      continue
    }

    table.foreignKeys ??= {}
    table.foreignKeys[`${columnKey}Fk`] = {
      name: fitIdentifierLength({ name: drizzleForeignKeyName, adapter, suffix: '_fk' }),
      columns: [columnKey],
      foreignColumns: [{ name: targetColumnName, table: targetTableName }],
      onDelete,
    }

    delete column.reference
  }

  return table
}
