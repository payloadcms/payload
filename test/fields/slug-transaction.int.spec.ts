import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, expect } from 'vitest'

import { describe, it } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { slugFieldAutosaveSlug } from './collections/SlugFieldAutosave/shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

describe('Slug field transactions', { db: (adapter) => adapter === 'postgres' }, () => {
  let payload: Payload

  beforeAll(async () => {
    process.env.SEED_IN_CONFIG_ONINIT = 'false'
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  it('should autosave a new draft on a single connection', async () => {
    const doc = await payload.create({
      collection: slugFieldAutosaveSlug,
      data: {},
      draft: true,
    })

    const { pool } = payload.db as unknown as PostgresAdapter

    while (pool.idleCount > 0) {
      const client = await pool.connect()
      client.release(true)
    }

    // Leave one connection for the save, so a query outside its transaction times out.
    pool.options.max = pool.totalCount + 1
    pool.options.connectionTimeoutMillis = 2000

    const updated = await payload.update({
      id: doc.id,
      autosave: true,
      collection: slugFieldAutosaveSlug,
      data: { title: 'My First Post' },
      draft: true,
    })

    expect(updated.slug).toBe('my-first-post')
  })
})
