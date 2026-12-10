import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import { expect, test } from 'vitest'

import type { BaseSQLiteAdapter } from './types.js'

import { insert } from './insert.js'

test('should preserve distinct conflict values, expressions, and conditions on D1', async () => {
  const table = sqliteTable('counters', {
    id: integer('id').primaryKey(),
    name: text('name'),
    value: integer('value'),
  })
  const queries: { params: unknown[]; query: string }[] = []
  const db = drizzle((query, params) => {
    queries.push({ params, query })
    return Promise.resolve({ rows: [] })
  })

  await insert.call(
    { limitedBoundParameters: true, tables: { counters: table } } as unknown as BaseSQLiteAdapter,
    {
      db,
      onConflictDoUpdate: {
        set: { name: 'updated', value: sql`${table.value} + 1` },
        target: table.id,
        where: sql`${table.value} < ${10}`,
      },
      tableName: 'counters',
      values: { id: 1, name: 'inserted', value: 0 },
    },
  )

  expect(queries[0]!.params).toEqual([1, 'inserted', 0, 'updated', 10])
  expect(queries[0]!.query).toContain('"value" = "counters"."value" + 1')
  expect(queries[0]!.query).toContain('where "counters"."value" < ?')
})
