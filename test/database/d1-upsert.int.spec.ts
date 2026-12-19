import type { SQL } from '@payloadcms/db-d1-sqlite/drizzle'
import type { AnyD1Database } from '@payloadcms/db-d1-sqlite/drizzle/d1'
import type { SQLiteTable } from '@payloadcms/db-d1-sqlite/drizzle/sqlite-core'
import type { BaseSQLiteAdapter, Insert } from '@payloadcms/drizzle/sqlite'

import { eq, getTableName, sql } from '@payloadcms/db-d1-sqlite/drizzle'
import { drizzle } from '@payloadcms/db-d1-sqlite/drizzle/d1'
import { integer, sqliteTable, text } from '@payloadcms/db-d1-sqlite/drizzle/sqlite-core'
import { insert } from '@payloadcms/drizzle/sqlite'
import { expect, onTestFinished } from 'vitest'

import type {} from '../__helpers/shared/db/d1/startD1.js'

import { test } from '../__helpers/int/vitest.js'

test.suite('D1 upserts', { db: (adapter) => adapter === 'd1' }, () => {
  test.each(['excluded', 'ExClUdEd', 'documents'])(
    'should store all 60 updated fields in %s without exceeding the parameter limit',
    async (tableName) => {
      const names = Array.from({ length: 60 }, (_, index) => `field_${index}`)
      const fields = Object.fromEntries(names.map((name, index) => [`field${index}`, text(name)]))
      const table = sqliteTable(tableName, { id: integer('id').primaryKey(), ...fields })
      const { db, upsert } = await createTable({
        columns: sql.join(
          names.map((name) => sql`${sql.identifier(name)} text`),
          sql`, `,
        ),
        table,
      })
      const initial = {
        id: 1,
        ...Object.fromEntries(Object.keys(fields).map((key) => [key, `initial-${key}`])),
      }
      const updated = {
        id: 1,
        ...Object.fromEntries(Object.keys(fields).map((key) => [key, `updated-${key}`])),
      }

      await db.insert(table).values(initial)

      const result = await upsert({
        onConflictDoUpdate: { set: updated, target: table.id },
        values: updated,
      })

      expect(result).toEqual([updated])
      expect(await db.select().from(table)).toEqual([updated])
    },
  )

  test.each(['excluded', 'documents'])(
    'should preserve distinct updates, expressions and conditions on %s',
    async (tableName) => {
      const table = sqliteTable(tableName, {
        id: integer('id').primaryKey(),
        title: text('title'),
        count: integer('count'),
        visible: integer('is_visible', { mode: 'boolean' }),
      })
      const { db, upsert } = await createTable({
        columns: sql`title text, count integer, is_visible integer`,
        table,
      })

      await db.insert(table).values({ id: 1, title: 'initial', count: 1, visible: false })

      const args = {
        onConflictDoUpdate: {
          set: { title: 'updated', count: sql`${table.count} + 1`, visible: true },
          target: table.id,
          where: eq(table.count, 1),
        },
        values: { id: 1, title: 'inserted', count: 10, visible: true },
      }
      const expected = [{ id: 1, title: 'updated', count: 2, visible: true }]

      expect(await upsert(args)).toEqual(expected)
      expect(await upsert(args)).toEqual([])
      expect(await db.select().from(table)).toEqual(expected)
    },
  )

  test('should read the physical excluded table in a conflict subquery', async () => {
    const table = sqliteTable('excluded', {
      id: integer('id').primaryKey(),
      title: text('title'),
      count: integer('count'),
    })
    const { db, upsert } = await createTable({ columns: sql`title text, count integer`, table })

    await db.insert(table).values([
      { id: 1, count: 1 },
      { id: 2, count: 7 },
    ])

    const result = await upsert({
      onConflictDoUpdate: {
        set: { title: 'updated', count: sql`(select max(${table.count}) from ${table})` },
        target: table.id,
      },
      values: { id: 1, title: 'updated', count: 10 },
    })

    expect(result).toEqual([{ id: 1, title: 'updated', count: 7 }])
  })
})

async function createTable({ columns, table }: { columns: SQL; table: SQLiteTable }) {
  const db = drizzle(global.d1 as unknown as AnyD1Database)
  const tableName = getTableName(table)
  const adapter = {
    limitedBoundParameters: true,
    tables: { [tableName]: table },
  } as unknown as BaseSQLiteAdapter

  await db.run(sql`create table ${table} (id integer primary key, ${columns})`)
  onTestFinished(async () => {
    await db.run(sql`drop table ${table}`)
  })

  return {
    db,
    upsert: (args: Pick<Parameters<Insert>[0], 'onConflictDoUpdate' | 'values'>) =>
      insert.call(adapter, {
        ...args,
        db: db as unknown as Parameters<Insert>[0]['db'],
        tableName,
      }),
  }
}
