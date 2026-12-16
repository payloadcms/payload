import type { SanitizedCollectionConfig } from 'payload'

import { InvalidConfiguration } from 'payload'

import type { DrizzleAdapter } from '../types.js'

import { buildForeignKeyName } from '../utilities/buildForeignKeyName.js'
import { buildIndexName } from '../utilities/buildIndexName.js'

export function buildFilenameIndex({
  adapter,
  collection,
  tableName,
}: {
  adapter: DrizzleAdapter
  collection: SanitizedCollectionConfig
  tableName: string
}) {
  const fields = collection.upload.filenameCompoundIndex!
  const parent = adapter.rawTables[tableName]!
  const locales = adapter.rawTables[`${tableName}${adapter.localesSuffix}`]
  const useLocales = Boolean(
    collection.upload.localized &&
    locales &&
    fields.some(
      (field) => !Object.hasOwn(parent.columns, field) && Object.hasOwn(locales.columns, field),
    ),
  )
  const table = useLocales ? locales! : parent
  const routeIndex =
    fields.includes('filename') &&
    fields.every((field) => field === 'prefix' || field === 'filename')
  const parentKeys: string[] = []

  const columns = fields.map((field, position) => {
    if (useLocales && field === 'id') {
      return '_parentID'
    }
    if (Object.hasOwn(table.columns, field)) {
      return field
    }

    const source = parent.columns[field]
    if (!useLocales || !source || !Object.hasOwn(parent.columns, field)) {
      throw new InvalidConfiguration(
        `Unknown field "${field}" in filenameCompoundIndex for "${collection.slug}". Use a field stored in a column on the collection or its locales table.`,
      )
    }
    if (source.type !== 'text' && source.type !== 'varchar') {
      throw new InvalidConfiguration(
        `Shared field "${field}" in the mixed filenameCompoundIndex for "${collection.slug}" must be a text field.`,
      )
    }

    const key = `_filename_index_${position}`
    if (
      [parent, table].some(({ columns }) => Object.values(columns).some(({ name }) => name === key))
    ) {
      throw new InvalidConfiguration(
        `Column "${key}" in "${collection.slug}" is reserved by its filenameCompoundIndex.`,
      )
    }
    const column = `"${source.name.replaceAll('"', '""')}"`
    // A missing prefix addresses the same route as an empty prefix. Other nullable
    // fields follow SQL uniqueness, so each parent gets its own key when the value is null.
    const generatedAs = routeIndex
      ? `coalesce(${column}, '')`
      : `coalesce('v' || ${column}, 'n' || cast("id" as text))`
    parent.columns[key] = { name: key, type: 'text', generatedAs }
    table.columns[key] = { name: key, type: 'text', notNull: true }
    parentKeys.push(key)
    return key
  })

  if (parentKeys.length) {
    if (adapter.packageName === '@payloadcms/db-d1-sqlite') {
      throw new InvalidConfiguration(
        `D1 cannot replace a mixed filenameCompoundIndex on "${collection.slug}" in an interactive transaction. Use only shared fields or only localized fields in this index.`,
      )
    }
    // The foreign key also updates locales when a shared field changes through raw
    // SQL or an atomic update. A conflicting change rolls back in the same statement.
    const foreignColumns = ['id', ...parentKeys]
    parent.indexes!.filename_index_parent = {
      name: buildIndexName({ name: `${tableName}_filename_parent`, adapter }),
      constraint: true,
      on: foreignColumns,
      unique: true,
    }
    table.foreignKeys!.filename_index_parent = {
      name: buildForeignKeyName({ name: `${table.name}_filename_parent`, adapter }),
      columns: ['_parentID', ...parentKeys],
      foreignColumns: foreignColumns.map((name) => ({ name, table: tableName })),
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }
  }

  if (useLocales) {
    table.parentFilenameIndexColumns = parentKeys
  }
  if (useLocales && !routeIndex) {
    columns.push('_locale')
  }
  const name = buildIndexName({ name: `${tableName}_filename_compound`, adapter })
  if (parentKeys.length) {
    const constraints = (adapter.fieldConstraints[tableName] ??= {})
    constraints[name] = fields[0]!
    constraints[`${table.columns[columns[0]!]!.name}_idx`] = fields[0]!
  }
  table.indexes!.filename_compound_index = {
    name,
    on: columns,
    unique: true,
  }
}
