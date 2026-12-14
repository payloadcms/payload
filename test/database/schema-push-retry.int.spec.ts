import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { fileURLToPath } from 'node:url'
import { BasePayload } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite(
  'development schema push',
  { config: './config.ts', db: (db) => db === 'sqlite' },
  () => {
    let payload: BasePayload

    test.beforeEach(async ({ config }) => {
      // Start without a schema push so the first connection sees the failure under test.
      payload = new BasePayload()
      await payload.init({
        config: {
          ...config,
          db: sqliteAdapter({
            client: { url: ':memory:' },
            migrationDir: fileURLToPath(
              new URL('./row-id-migration/migrations/sqlite/', import.meta.url),
            ),
            push: false,
          }),
        },
        disableOnInit: true,
      })
    })

    test.afterEach(async () => {
      await payload?.destroy()
    })

    for (const [failure, expectedError] of [
      [
        'v3 row IDs',
        { message: expect.stringContaining('needs the v4 SQL array/block row ID migration') },
      ],
      ['read-only database', { cause: { code: 'SQLITE_READONLY' } }],
    ] as const) {
      test(`retries after a failed push with ${failure}`, async () => {
        const adapter = payload.db
        if (!adapter.connect) {
          throw new Error('Expected the SQLite adapter to support connect')
        }
        if (failure === 'v3 row IDs') {
          await adapter.migrate({
            forceAcceptWarning: true,
            shouldPrompt: false,
          })
        } else {
          await adapter.execute({ drizzle: adapter.drizzle, raw: 'PRAGMA query_only = ON' })
        }

        adapter.push = true
        await expect(adapter.connect({ hotReload: true })).rejects.toMatchObject(expectedError)
        await expect(adapter.connect({ hotReload: true })).rejects.toMatchObject(expectedError)
      })
    }
  },
)
