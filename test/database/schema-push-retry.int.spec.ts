import type { SQLiteAdapter } from '@payloadcms/db-sqlite'

import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { BasePayload } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import * as baseline from './row-id-migration/migrations/sqlite/20261130_170717_v3_baseline.js'

test.suite(
  'development schema push',
  { config: './config.ts', db: (db) => db === 'sqlite' },
  () => {
    for (const [failure, expectedError] of [
      [
        'v3 row IDs',
        { message: expect.stringContaining('needs the v4 SQL array/block row ID migration') },
      ],
      ['read-only database', { cause: { code: 'SQLITE_READONLY' } }],
    ] as const) {
      test(`retries after a failed push with ${failure}`, async ({ config, onTestFinished }) => {
        // Start without a schema push so the first connection sees the failure under test.
        const payload = await new BasePayload().init({
          config: { ...config, db: sqliteAdapter({ client: { url: ':memory:' }, push: false }) },
          disableOnInit: true,
        })
        onTestFinished(() => payload.destroy())
        const adapter = payload.db as SQLiteAdapter
        if (failure === 'v3 row IDs') {
          await adapter.migrate({
            migrations: [{ ...baseline, name: 'v3_baseline' }],
            forceAcceptWarning: true,
            shouldPrompt: false,
          })
        } else {
          await adapter.client.execute('PRAGMA query_only = ON')
        }

        adapter.push = true
        await expect(adapter.connect({ hotReload: true })).rejects.toMatchObject(expectedError)
        await expect(adapter.connect({ hotReload: true })).rejects.toMatchObject(expectedError)
      })
    }
  },
)
