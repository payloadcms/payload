import type { MigrationResult } from 'payload'

import {
  commitTransaction,
  createPayloadRequest,
  getMigrations,
  initTransaction,
  killTransaction,
  readMigrationFiles,
} from 'payload'

import type { DrizzleAdapter } from './types.js'

import { runMigrationFile } from './migrate.js'
import { getTransaction } from './utilities/getTransaction.js'
import { migrationTableExists } from './utilities/migrationTableExists.js'
import { parseError } from './utilities/parseError.js'

/**
 * Run all migration down functions before running up
 */
export async function migrateRefresh(this: DrizzleAdapter): Promise<MigrationResult> {
  const { payload } = this
  const migrationFiles = await readMigrationFiles({ payload })

  const { existingMigrations } = await getMigrations({
    payload,
  })

  if (!existingMigrations?.length) {
    payload.logger.info({ msg: 'No migrations to rollback.' })
    return { migrated: [], rolledBack: [] }
  }

  payload.logger.info({
    msg: `Rolling back all ${existingMigrations.length} migration(s).`,
  })

  const req = await createPayloadRequest({ payload })
  const migrated: string[] = []
  const rolledBack: string[] = []

  // getMigrations already sorts by descending batch and then descending name.
  for (const migration of existingMigrations) {
    try {
      const migrationFile = migrationFiles.find((m) => m.name === migration.name)
      if (!migrationFile) {
        throw new Error(`Migration ${migration.name} not found locally.`)
      }

      payload.logger.info({ msg: `Migrating down: ${migration.name}` })
      const start = Date.now()
      await initTransaction(req)
      const db = await getTransaction(this, req)
      await migrationFile.down({ db, payload, req })
      payload.logger.info({
        msg: `Migrated down:  ${migration.name} (${Date.now() - start}ms)`,
      })

      const tableExists = await migrationTableExists(this, db)
      if (tableExists) {
        await payload.delete({
          collection: 'payload-migrations',
          overrideAccess: true,
          req,
          where: {
            name: {
              equals: migration.name,
            },
          },
        })
      }
      await commitTransaction(req)
      rolledBack.push(migration.name)
    } catch (err: unknown) {
      await killTransaction(req)
      payload.logger.error({
        err,
        msg: parseError(err, `Error running migration ${migration.name}. Rolling back.`),
      })
      throw err
    }
  }

  // Refresh reapplies all files as a single new batch, just like a fresh migrate.
  for (const migration of migrationFiles) {
    await runMigrationFile({ batch: 1, migration, payload })
    migrated.push(migration.name)
  }

  return { migrated, rolledBack }
}
