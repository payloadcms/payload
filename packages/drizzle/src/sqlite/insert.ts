import type { SQLiteTable } from 'drizzle-orm/sqlite-core'

import { getTableColumns } from 'drizzle-orm'

import type { BaseSQLiteAdapter, Insert } from './types.js'

export const insert: Insert = async function (
  // Here 'this' is not a parameter. See:
  // https://www.typescriptlang.org/docs/handbook/2/classes.html#this-parameters
  this: BaseSQLiteAdapter,
  { db, onConflictDoUpdate, returningInOrder, tableName, values },
): Promise<Record<string, unknown>[]> {
  const table: SQLiteTable = this.tables[tableName]

  const insertRows = (rows: typeof values) => {
    const query = db.insert(table).values(rows)
    return onConflictDoUpdate
      ? query.onConflictDoUpdate(onConflictDoUpdate).returning()
      : query.returning()
  }

  if (!Array.isArray(values) || (!returningInOrder && !this.limitedBoundParameters)) {
    return insertRows(values)
  }

  if (values.length === 0) {
    return []
  }

  // D1 allows 100 bind parameters. Drizzle can bind a default for every omitted column.
  const columnsPerRow = Math.max(1, Object.keys(getTableColumns(table)).length)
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
