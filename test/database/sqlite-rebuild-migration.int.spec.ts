import type { SQLiteAdapter } from '@payloadcms/db-sqlite'

import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { beginTransaction } from '@payloadcms/drizzle'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { BasePayload, buildConfig } from 'payload'
import { fileURLToPath, pathToFileURL } from 'url'
import { expect, vi } from 'vitest'

import { describe, it } from '../__helpers/int/vitest.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

describe('SQLite rebuild migration', () => {
  it(
    'should preserve SQLite child rows when a generated rebuild cannot disable foreign keys',
    { db: (adapter) => adapter === 'sqlite' },
    async () => {
      const directory = fs.mkdtempSync(path.join(dirname, 'rebuild-migration-'))
      const dbDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'payload-rebuild-migration-'))
      const payload = new BasePayload()
      const tables = (numericRating: boolean) => {
        const versions = sqliteTable('migration_versions', {
          id: integer('id').primaryKey(),
          rating: numericRating ? integer('rating') : text('rating'),
        })
        const locales = sqliteTable('migration_version_locales', {
          id: integer('id').primaryKey(),
          title: text('title').notNull(),
          versionID: integer('version_id')
            .notNull()
            .references(() => versions.id, { onDelete: 'cascade' }),
        })
        return { locales, versions }
      }

      try {
        await payload.init({
          config: buildConfig({
            db: sqliteAdapter({
              client: { url: pathToFileURL(path.join(dbDirectory, 'data.sqlite')).href },
              migrationDir: directory,
              push: false,
            }),
            secret: 'sqlite-rebuild-test',
          }),
        })
        const db = payload.db as SQLiteAdapter
        const originalSchema = db.schema
        const originalBeginTransaction = db.beginTransaction
        const originalTransactionOptions = db.transactionOptions
        db.schema = { ...originalSchema, ...tables(false) }
        await db.createMigration({ migrationName: 'baseline', payload })
        await db.migrate()

        await db.client.execute("INSERT INTO migration_versions VALUES (1, '7')")
        await db.client.execute(
          "INSERT INTO migration_version_locales (id, title, version_id) VALUES (42, 'draft', 1)",
        )
        db.schema = { ...originalSchema, ...tables(true) }
        await db.createMigration({ migrationName: 'rebuild', payload })

        db.beginTransaction = beginTransaction
        db.transactionOptions = { behavior: 'immediate' }
        const migrationFailed = new Error('Migration exited with status 1')
        const exit = vi.spyOn(process, 'exit').mockImplementationOnce(() => {
          throw migrationFailed
        })
        let failure: unknown
        try {
          failure = await db.migrate().catch((error: unknown) => error)
        } finally {
          exit.mockRestore()
        }

        const localizedVersions = () =>
          db.client.execute('SELECT id, title, version_id FROM migration_version_locales')
        expect((await localizedVersions()).rows).toEqual([
          { id: 42, title: 'draft', version_id: 1 },
        ])
        expect(failure).toBe(migrationFailed)
        expect((await db.client.execute('SELECT rating FROM migration_versions')).rows).toEqual([
          { rating: '7' },
        ])
        expect(await payload.count({ collection: 'payload-migrations' })).toMatchObject({
          totalDocs: 1,
        })

        db.beginTransaction = originalBeginTransaction
        db.transactionOptions = originalTransactionOptions
        await db.migrate()
        expect(await payload.count({ collection: 'payload-migrations' })).toMatchObject({
          totalDocs: 2,
        })
        expect((await db.client.execute('SELECT rating FROM migration_versions')).rows).toEqual([
          { rating: 7 },
        ])
        expect((await localizedVersions()).rows).toEqual([
          { id: 42, title: 'draft', version_id: 1 },
        ])
        expect((await db.client.execute('PRAGMA foreign_keys')).rows[0]?.foreign_keys).toBe(1)
        expect((await db.client.execute('PRAGMA foreign_key_check')).rows).toEqual([])
      } finally {
        const adapter = payload.db as SQLiteAdapter | undefined
        adapter?.client?.close()
        await payload.destroy()
        fs.rmSync(directory, { recursive: true })
        await fs.promises.rm(dbDirectory, { maxRetries: 2, recursive: true }).catch((error) => {
          // libSQL may retain a completed transaction's file handle until it is collected.
          if (process.platform !== 'win32' || !['EBUSY', 'EPERM'].includes(error.code)) {
            throw error
          }
        })
      }
    },
  )
})
