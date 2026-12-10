import type { SQLChunk } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'

import {
  aliasedTable,
  aliasedTableColumn,
  Column,
  getTableColumns,
  getTableName,
  is,
  SQL,
  sql,
} from 'drizzle-orm'

import type { BaseSQLiteAdapter, Insert } from './types.js'

export const insert: Insert = async function (
  // Here 'this' is not a parameter. See:
  // https://www.typescriptlang.org/docs/handbook/2/classes.html#this-parameters
  this: BaseSQLiteAdapter,
  { db, onConflictDoNothing, onConflictDoUpdate, returningInOrder, tableName, values },
): Promise<Record<string, unknown>[]> {
  const table: SQLiteTable = this.tables[tableName]
  const columns = getTableColumns(table)
  // Reuse inserted values instead of binding wide rows twice on D1.
  // Explicit conflict values and SQL update expressions retain their original behavior.
  const conflictUpdate =
    this.limitedBoundParameters && onConflictDoUpdate && !Array.isArray(values)
      ? {
          ...onConflictDoUpdate,
          set: Object.fromEntries(
            Object.entries(onConflictDoUpdate.set).map(([key, value]) => [
              key,
              value !== undefined && value === values[key] && columns[key] && !is(value, SQL)
                ? sql`excluded.${sql.identifier(columns[key].name)}`
                : value,
            ]),
          ),
        }
      : onConflictDoUpdate

  const shouldAliasTarget = Boolean(
    this.limitedBoundParameters &&
    conflictUpdate &&
    !onConflictDoNothing &&
    getTableName(table).toLowerCase() === 'excluded',
  )

  const insertRows = (rows: typeof values) => {
    const query = buildInsertQuery({ db, shouldAliasTarget, table, values: rows })
    if (onConflictDoNothing) {
      return query.onConflictDoNothing(onConflictDoNothing).returning()
    }
    return conflictUpdate ? query.onConflictDoUpdate(conflictUpdate).returning() : query.returning()
  }

  if (!Array.isArray(values) || (!returningInOrder && !this.limitedBoundParameters)) {
    return insertRows(values)
  }

  if (values.length === 0) {
    return []
  }

  // D1 allows 100 bind parameters. Drizzle can bind a default for every omitted column.
  const columnsPerRow = Math.max(1, Object.keys(columns).length)
  const rowsPerStatement = returningInOrder ? 1 : Math.max(1, Math.floor(100 / columnsPerRow))
  if (values.length <= rowsPerStatement) {
    return insertRows(values)
  }

  const first = insertRows(values.slice(0, rowsPerStatement))
  const statements: [typeof first, ...(typeof first)[]] = [first]
  for (let offset = rowsPerStatement; offset < values.length; offset += rowsPerStatement) {
    statements.push(insertRows(values.slice(offset, offset + rowsPerStatement)))
  }

  // A database batch rolls back every chunk on conflict. An active transaction already does so.
  if (typeof db.batch === 'function') {
    return (await db.batch(statements)).flat()
  }
  const inserted = []
  for (const statement of statements) {
    inserted.push(...(await statement))
  }
  return inserted
}

const buildInsertQuery = ({
  db,
  shouldAliasTarget,
  table,
  values,
}: {
  shouldAliasTarget: boolean
  table: SQLiteTable
} & Pick<Parameters<Insert>[0], 'db' | 'values'>) => {
  const query = db.insert(table).values(values)

  if (shouldAliasTarget) {
    // Drizzle has no INSERT target-alias API. Rewrite only table/column SQL chunks,
    // preserving bound values, SQL expressions, and Drizzle's returning-row decoders.
    const getSQL = query.getSQL.bind(query)

    query.getSQL = () => {
      const statement = getSQL()

      statement.queryChunks = statement.queryChunks.map((chunk) =>
        chunk === table
          ? sql`${table} as ${sql.identifier('target')}`
          : aliasTargetReferences({ chunk, table }),
      )

      return statement
    }
  }

  return query
}

const aliasTargetReferences = ({
  chunk,
  table,
}: {
  chunk: SQLChunk
  table: SQLiteTable
}): SQLChunk => {
  if (chunk === table) {
    return aliasedTable(table, 'target')
  }

  if (is(chunk, Column) && chunk.table === table) {
    return aliasedTableColumn(chunk, 'target')
  }

  if (Array.isArray(chunk)) {
    return chunk.map((chunk) => aliasTargetReferences({ chunk, table }))
  }

  if (is(chunk, SQL)) {
    const queryChunks = chunk.queryChunks.map((chunk) => aliasTargetReferences({ chunk, table }))

    return Object.assign(new SQL(queryChunks), chunk, { queryChunks })
  }

  if (is(chunk, SQL.Aliased)) {
    const sql = aliasTargetReferences({ chunk: chunk.sql, table }) as SQL

    return Object.assign(new SQL.Aliased(sql, chunk.fieldAlias), chunk, { sql })
  }

  return chunk
}
