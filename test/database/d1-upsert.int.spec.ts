import type { D1Database } from '@cloudflare/workers-types'
import type { BaseSQLiteAdapter, Insert } from '@payloadcms/drizzle/sqlite'
import type { PlatformProxy } from 'wrangler'

import { insert } from '@payloadcms/drizzle/sqlite'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import { getPlatformProxy } from 'wrangler'

import { test } from '../__helpers/int/vitest.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

// These tests exercise the adapter directly without initializing Payload.
test.suite('D1 upserts', { db: (adapter) => adapter === 'd1' }, () => {
  let proxy: PlatformProxy<{ D1: D1Database }>

  test.beforeEach(async () => {
    proxy = await getPlatformProxy<{ D1: D1Database }>({
      configPath: path.resolve(dirname, 'd1-upsert.wrangler.jsonc'),
      persist: false,
    })
  })

  test.afterEach(async () => {
    await proxy?.dispose()
  })

  test.each(['excluded', 'ExClUdEd', 'documents'])(
    'should store all 60 updated fields in %s without exceeding the parameter limit',
    async (tableName) => {
      const fields = Object.fromEntries(
        Array.from({ length: 60 }, (_, index) => [`field${index}`, text(`field_${index}`)]),
      )
      const table = sqliteTable(tableName, { id: integer('id').primaryKey(), ...fields })
      const db = drizzle(proxy.env.D1)
      const adapter = {
        limitedBoundParameters: true,
        tables: { [tableName]: table },
      } as unknown as BaseSQLiteAdapter
      const fieldDefinitions = Object.values(fields).map(
        (_, index) => sql` ${sql.identifier(`field_${index}`)} text`,
      )

      await db.run(
        sql`create table ${table} (id integer primary key, ${sql.join(fieldDefinitions, sql`, `)})`,
      )

      const initial = {
        id: 1,
        ...Object.fromEntries(Object.keys(fields).map((key) => [key, `initial-${key}`])),
      }
      const updated = {
        id: 1,
        ...Object.fromEntries(Object.keys(fields).map((key) => [key, `updated-${key}`])),
      }

      await db.insert(table).values(initial)

      const result = await insert.call(adapter, {
        db: db as unknown as Parameters<Insert>[0]['db'],
        onConflictDoUpdate: { set: updated, target: table.id },
        tableName,
        values: updated,
      })

      expect(result).toEqual([updated])
      expect(await db.select().from(table)).toEqual([updated])
    },
  )

  test('should preserve existing-row expressions and conditions when aliasing excluded', async () => {
    const tableName = 'excluded'
    const table = sqliteTable(tableName, {
      id: integer('id').primaryKey(),
      title: text('title'),
      count: integer('count'),
    })
    const db = drizzle(proxy.env.D1)
    const adapter = {
      limitedBoundParameters: true,
      tables: { [tableName]: table },
    } as unknown as BaseSQLiteAdapter

    await db.run(sql`create table ${table} (id integer primary key, title text, count integer)`)
    await db.insert(table).values({ id: 1, title: 'initial', count: 1 })

    await insert.call(adapter, {
      db: db as unknown as Parameters<Insert>[0]['db'],
      onConflictDoUpdate: {
        set: { title: 'updated', count: sql`${table.count} + 1` },
        target: table.id,
        where: eq(table.count, 1),
      },
      tableName,
      values: { id: 1, title: 'updated', count: 10 },
    })

    expect(await db.select().from(table)).toEqual([{ id: 1, title: 'updated', count: 2 }])
  })
})
