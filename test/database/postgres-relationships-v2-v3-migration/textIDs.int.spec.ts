import type { Payload } from 'payload'

import { sql } from 'drizzle-orm'
import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The full v2-v3 migration needs a v2 schema snapshot, so this calls its relationships step directly
// eslint-disable-next-line payload/no-relative-monorepo-imports
import { migrateRelationships } from '../../../packages/drizzle/src/postgres/predefinedMigrations/v2-v3/migrateRelationships.js'
import { initPayloadInt } from '../../__helpers/shared/initPayloadInt.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const describePostgres = process.env.PAYLOAD_DATABASE === 'postgres' ? describe : describe.skip

let payload: Payload

describePostgres('Postgres relationships v2-v3 migration with text IDs', () => {
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname, undefined, undefined, 'config.textIDs.ts'))
  })

  afterAll(async () => {
    // payload is undefined when beforeAll failed, and that error is the one worth reporting
    if (!payload) {
      return
    }

    await payload.db.drizzle.execute(sql`DROP TABLE IF EXISTS text_id_posts_rels`)
    await payload.destroy()
  })

  it('should move relationships of documents whose IDs contain SQL without running it', async () => {
    const author = await payload.create({
      collection: 'users',
      data: { email: 'author@example.com', password: 'test' },
    })
    const injectedID = "x') OR 1=1; UPDATE users SET email = 'owned@example.com'; --"

    await payload.create({ collection: 'text-id-posts', data: { id: injectedID } })
    await payload.create({ collection: 'text-id-posts', data: { id: 'regular' } })

    // The v2 schema stored single relationships in a `_rels` table
    await payload.db.drizzle.execute(
      sql`CREATE TABLE text_id_posts_rels (id serial PRIMARY KEY, "order" integer, parent_id varchar NOT NULL, path varchar NOT NULL, users_id integer)`,
    )
    await payload.db.drizzle.execute(
      sql`INSERT INTO text_id_posts_rels (parent_id, path, users_id) VALUES (${injectedID}, 'author', ${author.id}), ('regular', 'author', ${author.id})`,
    )

    await migrateRelationships({
      adapter: payload.db as unknown as Parameters<typeof migrateRelationships>[0]['adapter'],
      collectionSlug: 'text-id-posts',
      db: payload.db.drizzle,
      debug: false,
      fields: payload.collections['text-id-posts'].config.flattenedFields,
      isVersions: false,
      pathsToQuery: new Set(['author']),
      payload,
      tableName: 'text_id_posts',
    })

    const posts = await payload.find({ collection: 'text-id-posts', depth: 0, sort: 'id' })

    expect(posts.docs.map(({ id, author }) => ({ id, author }))).toStrictEqual([
      { id: 'regular', author: author.id },
      { id: injectedID, author: author.id },
    ])

    const storedAuthor = await payload.findByID({ id: author.id, collection: 'users' })

    expect(storedAuthor.email).toBe('author@example.com')
  })
})
