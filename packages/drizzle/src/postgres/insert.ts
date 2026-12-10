import type { PgTable } from 'drizzle-orm/pg-core'

import type { BasePostgresAdapter, Insert } from './types.js'

export const insert: Insert = async function insert(
  this: BasePostgresAdapter,
  { db, onConflictDoNothing, onConflictDoUpdate, returningInOrder, tableName, values },
): Promise<Record<string, unknown>[]> {
  const table: PgTable = this.tables[tableName]
  const insertRows = (connection: typeof db, rows: typeof values) => {
    const query = connection.insert(table).values(rows)
    if (onConflictDoNothing) {
      return query.onConflictDoNothing(onConflictDoNothing).returning()
    }
    return onConflictDoUpdate
      ? query.onConflictDoUpdate(onConflictDoUpdate).returning()
      : query.returning()
  }

  if (returningInOrder && Array.isArray(values)) {
    return db.transaction(async (transaction) => {
      const inserted = []
      for (const row of values) {
        inserted.push(...(await insertRows(transaction, row)))
      }
      return inserted
    })
  }
  return insertRows(db, values)
}
