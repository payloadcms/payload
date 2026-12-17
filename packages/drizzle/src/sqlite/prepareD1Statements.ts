import type { SQL } from 'drizzle-orm'

import { SQLiteAsyncDialect } from 'drizzle-orm/sqlite-core'

type D1BatchStatement = {
  bind: (...params: unknown[]) => D1BatchStatement
}

export type D1BatchClient = {
  batch(queries: D1BatchStatement[]): Promise<unknown>
  prepare(query: string): D1BatchStatement
}

/** Compile Drizzle SQL and bind its parameters for a native D1 batch. */
export function prepareD1Statements<
  TStatement extends { bind: (...params: unknown[]) => TStatement },
>({
  client,
  statements,
}: {
  client: { prepare: (query: string) => TStatement }
  statements: SQL[]
}) {
  const dialect = new SQLiteAsyncDialect()

  return statements.map((statement) => {
    const query = dialect.sqlToQuery(statement)
    const prepared = client.prepare(query.sql)

    return query.params.length ? prepared.bind(...query.params) : prepared
  })
}
