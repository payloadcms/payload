import type { Client } from '@libsql/client'
import type { Payload } from 'payload'

import { createClient } from '@libsql/client'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { migrateMainCollectionStatus } from './migrateMainCollection.js'

const client: Client = createClient({ url: 'file::memory:' })
const db = drizzle(client)

const payload = { logger: { info: vi.fn() } } as unknown as Payload

// IDs a user can choose for a collection with a custom text `id` field
const injectedIDs = {
  quote: "it's-a-doc",
  unquotedCondition: '1 OR 1=1',
  union: "0 AND 1=0 UNION SELECT 'x'', title = ''overwritten'' WHERE 1=1 --' -- ",
}

describe('migrateMainCollectionStatus (SQLite)', () => {
  beforeEach(async () => {
    for (const table of ['posts', 'posts_locales', '_posts_v', '_posts_v_locales']) {
      await db.run(sql`DROP TABLE IF EXISTS ${sql.identifier(table)}`)
    }

    await db.run(sql`CREATE TABLE posts (id TEXT PRIMARY KEY)`)
    await db.run(
      sql`CREATE TABLE posts_locales (_parent_id TEXT, _locale TEXT, title TEXT, _status TEXT)`,
    )
    await db.run(
      sql`CREATE TABLE _posts_v (id INTEGER PRIMARY KEY, parent_id TEXT, created_at TEXT)`,
    )
    await db.run(
      sql`CREATE TABLE _posts_v_locales (_parent_id INTEGER, _locale TEXT, version__status TEXT)`,
    )

    let versionID = 0

    for (const id of [...Object.values(injectedIDs), 'regular']) {
      versionID += 1

      await db.run(sql`INSERT INTO posts (id) VALUES (${id})`)
      await db.run(
        sql`INSERT INTO posts_locales (_parent_id, _locale, title) VALUES (${id}, 'en', 'original')`,
      )
      await db.run(
        sql`INSERT INTO _posts_v (id, parent_id, created_at) VALUES (${versionID}, ${id}, '2026-01-01')`,
      )
      await db.run(
        sql`INSERT INTO _posts_v_locales (_parent_id, _locale, version__status) VALUES (${versionID}, 'en', ${id === 'regular' ? 'draft' : 'published'})`,
      )
    }
  })

  afterAll(() => {
    client.close()
  })

  it('should migrate documents whose IDs contain SQL syntax without running it', async () => {
    await migrateMainCollectionStatus({
      collectionSlug: 'posts',
      db,
      locales: ['en'],
      payload,
      versionsTable: '_posts_v',
    })

    const rows = await db.all<{ _parent_id: string; _status: string; title: string }>(
      sql`SELECT _parent_id, _status, title FROM posts_locales ORDER BY _parent_id`,
    )

    expect(rows).toStrictEqual(
      [
        { _parent_id: injectedIDs.quote, _status: 'published', title: 'original' },
        { _parent_id: injectedIDs.unquotedCondition, _status: 'published', title: 'original' },
        { _parent_id: injectedIDs.union, _status: 'published', title: 'original' },
        { _parent_id: 'regular', _status: 'draft', title: 'original' },
      ].sort((a, b) => (a._parent_id < b._parent_id ? -1 : 1)),
    )
  })
})
