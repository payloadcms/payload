import type { SQLiteAdapter } from '@payloadcms/db-sqlite'

import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { BasePayload, reload } from 'payload'
import { afterEach, beforeEach, expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import configPromise from './config.js'

test.options.describe('SQLite client', { db: (type) => type === 'sqlite' }, () => {
  let payload: BasePayload

  beforeEach(async () => {
    const config = await configPromise

    // Each test gets a new in-memory database, but the push is skipped when the schema is unchanged.
    vi.stubEnv('PAYLOAD_FORCE_DRIZZLE_PUSH', 'true')
    payload = new BasePayload()
    await payload.init({
      config: {
        ...config,
        db: sqliteAdapter({ client: { url: ':memory:' } }),
        typescript: { ...config.typescript, autoGenerate: false },
      },
      disableOnInit: true,
    })
    vi.unstubAllEnvs()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await payload?.destroy()
  })

  test('closes the client when Payload is destroyed', async () => {
    const { client } = payload.db as unknown as SQLiteAdapter

    expect(client.closed).toBe(false)

    await payload.destroy()

    expect(client.closed).toBe(true)
  })

  test('can be destroyed twice', async () => {
    await payload.destroy()

    await expect(payload.destroy()).resolves.toBeUndefined()
  })

  test('keeps the client and its data on hot reload', async () => {
    const { client } = payload.db as unknown as SQLiteAdapter

    await payload.create({
      collection: 'simple',
      data: { text: 'before reload' },
      overrideAccess: true,
    })

    await reload(payload.config, payload, true)

    expect((payload.db as unknown as SQLiteAdapter).client).toBe(client)
    expect(client.closed).toBe(false)

    // An in-memory database only survives while its client stays open.
    const { totalDocs } = await payload.count({ collection: 'simple', overrideAccess: true })

    expect(totalDocs).toBe(1)
  })
})
