import type { SQL } from 'drizzle-orm'

import type { D1BatchClient } from './prepareD1Statements.js'

import { prepareD1Statements } from './prepareD1Statements.js'

export type SQLiteRowsDatabase = {
  $client?: unknown
  all: (query: SQL) => Promise<Record<string, unknown>[]>
}

/**
 * Read independent statements in input order, using one native batch on D1.
 * Other SQLite clients execute the reads sequentially; this is not an atomicity guarantee.
 */
export async function readSQLiteRows({
  db,
  statements,
}: {
  db: SQLiteRowsDatabase
  statements: SQL[]
}): Promise<Record<string, unknown>[][]> {
  if (!statements.length) {
    return []
  }
  const client = db.$client as D1BatchClient | undefined

  if (typeof client?.prepare === 'function') {
    // D1 counts a batch as one database call, including batches of read queries.
    const results = (await client.batch(prepareD1Statements({ client, statements }))) as {
      results: Record<string, unknown>[]
    }[]

    return results.map(({ results }) => results)
  }

  const results = []

  for (const statement of statements) {
    results.push(await db.all(statement))
  }
  return results
}
