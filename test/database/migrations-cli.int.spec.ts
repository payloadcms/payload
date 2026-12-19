/**
 * Verifies that predefined migrations are correctly imported and created through the CLI.
 * This remains separate from the main database test file to limit connection-pool contention.
 */
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'

import { beginTransaction } from '@payloadcms/drizzle'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { removeFiles } from '../__helpers/shared/removeFiles.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const migrationDir = path.join(dirname, './migrations')

test.suite('migrations CLI', { config: './config.ts' }, () => {
  test.afterEach(() => {
    removeFiles(migrationDir)
  })

  test.beforeEach(() => {
    removeFiles(migrationDir)
  })

  test.options(
    'should preserve SQLite child rows when a generated rebuild cannot disable foreign keys',
    { db: (adapter) => adapter === 'sqlite' },
    async ({ payload }) => {
      const db = payload.db as SQLiteAdapter
      const originalSchema = db.schema
      const originalDir = db.migrationDir
      const originalBeginTransaction = db.beginTransaction
      const originalTransactionOptions = db.transactionOptions
      const directory = fs.mkdtempSync(path.join(dirname, 'rebuild-migration-'))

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
        const { generateDrizzleJson, generateMigration } = await db.requireDrizzleKit()
        const oldTables = tables(false)
        const from = await generateDrizzleJson(originalSchema)
        const before = await generateDrizzleJson({ ...originalSchema, ...oldTables })
        for (const statement of await generateMigration(from, before)) {
          await db.client.execute(statement)
        }
        await db.client.execute("INSERT INTO migration_versions VALUES (1, '7')")
        await db.client.execute(
          "INSERT INTO migration_version_locales (id, title, version_id) VALUES (42, 'draft', 1)",
        )

        db.migrationDir = directory
        db.schema = { ...originalSchema, ...tables(true) }
        fs.writeFileSync(
          path.join(directory, '20260101_000000_baseline.json'),
          JSON.stringify(before),
        )
        const migration = await db.createMigration({ migrationName: 'rebuild', payload })
        expect(migration.created).toBe(true)

        db.beginTransaction = beginTransaction
        db.transactionOptions = { behavior: 'immediate' }
        const rejected = await db
          .migrate({ forceAcceptWarning: true })
          .catch((error: unknown) => error)
        const localizedVersions = () =>
          db.client.execute('SELECT id, title, version_id FROM migration_version_locales')
        expect((await localizedVersions()).rows).toEqual([
          { id: 42, title: 'draft', version_id: 1 },
        ])
        expect(rejected).toEqual(
          expect.objectContaining({ message: expect.stringContaining('transactionOptions') }),
        )
        expect((await db.client.execute('SELECT rating FROM migration_versions')).rows).toEqual([
          { rating: '7' },
        ])

        db.beginTransaction = originalBeginTransaction
        db.transactionOptions = originalTransactionOptions
        const result = await db.migrate({ forceAcceptWarning: true })
        expect(result.migrated).toHaveLength(1)
        expect((await db.client.execute('SELECT rating FROM migration_versions')).rows).toEqual([
          { rating: 7 },
        ])
        expect((await localizedVersions()).rows).toEqual([
          { id: 42, title: 'draft', version_id: 1 },
        ])
        expect((await db.client.execute('PRAGMA foreign_keys')).rows[0]?.foreign_keys).toBe(1)
        expect((await db.client.execute('PRAGMA foreign_key_check')).rows).toEqual([])
      } finally {
        db.beginTransaction = originalBeginTransaction
        db.transactionOptions = originalTransactionOptions
        db.schema = originalSchema
        db.migrationDir = originalDir
        removeFiles(directory)
      }
    },
  )

  test('should create migration from external file path via CLI (plugin predefined migration)', async ({
    cli,
  }) => {
    // Tests: Absolute file path imports (goes through Path 2 in getPredefinedMigration.ts)
    // Example: pnpm payload migrate:create --file /absolute/path/to/migration.ts

    const predefinedMigrationPath = path.join(
      dirname,
      './predefinedMigrations/testPluginMigration.ts',
    )

    // Use the CLI interface directly, simulating:
    // pnpm payload migrate:create --file /path/to/predefinedMigrations/testPluginMigration.ts
    await cli({
      command: `migrate:create --file ${JSON.stringify(predefinedMigrationPath)} --force-accept-warning`,
    })

    // Find the created migration file
    const migrationFiles = fs
      .readdirSync(migrationDir)
      .filter((f) => f.endsWith('.ts') && !f.startsWith('index'))

    expect(migrationFiles.length).toBe(1)

    const migrationContent = fs.readFileSync(path.join(migrationDir, migrationFiles[0]!), 'utf8')

    // Verify the migration contains the predefined SQL from the plugin
    expect(migrationContent).toContain('Test predefined migration UP from plugin')
    expect(migrationContent).toContain('Test predefined migration DOWN from plugin')
    expect(migrationContent).toContain("import { sql } from 'drizzle-orm'")
  })

  test.options(
    'should create migration from @payloadcms/db-* adapter predefinedMigrations folder',
    { db: 'mongo' },
    async ({ cli }) => {
      // Tests: Path 1 in getPredefinedMigration.ts - @payloadcms/db-* prefix handling
      // These load directly from adapter's predefinedMigrations folder WITHOUT package.json exports
      // Example: pnpm payload migrate:create --file @payloadcms/db-mongodb/__testing__

      // Use the CLI interface directly, simulating:
      // pnpm payload migrate:create --file @payloadcms/db-mongodb/__testing__
      await cli('migrate:create --file @payloadcms/db-mongodb/__testing__ --force-accept-warning')

      // Find the created migration file
      const migrationFiles = fs
        .readdirSync(migrationDir)
        .filter((f) => f.endsWith('.ts') && !f.startsWith('index'))
      expect(migrationFiles.length).toBe(1)

      const migrationContent = fs.readFileSync(path.join(migrationDir, migrationFiles[0]!), 'utf8')

      // Verify the migration contains the predefined content from the package export
      expect(migrationContent).toContain(
        'Test predefined migration from @payloadcms/db-mongodb/__testing__',
      )
    },
  )

  test('should create migration from package.json export (non-db package)', async ({ cli }) => {
    // Tests: Path 2 in getPredefinedMigration.ts - module specifier via package.json exports
    // Packages WITHOUT @payloadcms/db-* prefix MUST use package.json exports
    // Example: pnpm payload migrate:create --file payload/__testing__/predefinedMigration

    // Use the CLI interface directly, simulating:
    // pnpm payload migrate:create --file payload/__testing__/predefinedMigration
    // payload/__testing__/predefinedMigration is explicitly defined in payload's package.json exports
    await cli(
      'migrate:create --file payload/__testing__/predefinedMigration --force-accept-warning',
    )

    // Find the created migration file
    const migrationFiles = fs
      .readdirSync(migrationDir)
      .filter((f) => f.endsWith('.ts') && !f.startsWith('index'))
    expect(migrationFiles.length).toBe(1)

    const migrationContent = fs.readFileSync(path.join(migrationDir, migrationFiles[0]!), 'utf8')

    // Verify the migration contains the predefined content from the payload package export
    expect(migrationContent).toContain(
      'Test predefined migration from payload/__testing__/predefinedMigration',
    )
  })
})
