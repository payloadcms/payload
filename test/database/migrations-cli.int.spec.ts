/**
 * Verifies that predefined migrations are correctly imported and created through the CLI.
 * This remains separate from the main database test file to limit connection-pool contention.
 */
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

  for (const command of ['migrateReset', 'migrateRefresh'] as const) {
    test.options(
      `${command} should roll back by descending batch and then descending name`,
      { db: 'drizzle' },
      async ({ payload }) => {
        const originalDir = payload.db.migrationDir
        payload.db.migrationDir = migrationDir
        try {
          fs.mkdirSync(migrationDir, { recursive: true })
          // An older migration can arrive in a later batch when branches merge.
          for (const data of [
            // Older refresh runs left these migrations without a batch.
            { name: '000_legacy' },
            { name: '003_first', batch: 1 },
            { name: '001_second', batch: 2 },
            { name: '002_third', batch: 2 },
          ]) {
            fs.writeFileSync(
              path.join(migrationDir, `${data.name}.js`),
              `export async function down() {}
              export async function up({ db, payload }) {
                await db.select().from(payload.db.tables.payload_migrations).limit(1)
              }`,
            )
            await payload.create({ collection: 'payload-migrations', data, overrideAccess: true })
          }

          const result = await payload.db[command]()
          expect(result?.rolledBack).toEqual(['002_third', '001_second', '003_first', '000_legacy'])
          if (command === 'migrateRefresh') {
            const down = await payload.db.migrateDown()
            expect(down?.batch).toBe(1)
            expect(down?.rolledBack).toEqual(['003_first', '002_third', '001_second', '000_legacy'])
          }
        } finally {
          payload.db.migrationDir = originalDir
        }
      },
    )
  }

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
