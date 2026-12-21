import type { BaseDatabaseAdapter, MigrationResult } from '../types.js'

import { commitTransaction } from '../../utilities/commitTransaction.js'
import { createPayloadRequest } from '../../utilities/createPayloadRequest.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { getMigrations } from './getMigrations.js'
import { readMigrationFiles } from './readMigrationFiles.js'

/**
 * Run all migration down functions before running up
 */
export async function migrateRefresh(this: BaseDatabaseAdapter): Promise<MigrationResult> {
  const { payload } = this
  const migrationFiles = await readMigrationFiles({ payload })

  const { existingMigrations } = await getMigrations({
    payload,
  })

  const req = await createPayloadRequest({ payload })
  const migrated: string[] = []
  const rolledBack: string[] = []

  if (existingMigrations?.length) {
    payload.logger.info({
      msg: `Rolling back all ${existingMigrations.length} migration(s).`,
    })
    // getMigrations already sorts newest batch and name first, which is the order to roll back in

    for (const migration of existingMigrations) {
      try {
        const migrationFile = migrationFiles.find((m) => m.name === migration.name)
        if (!migrationFile) {
          throw new Error(`Migration ${migration.name} not found locally.`)
        }

        payload.logger.info({ msg: `Migrating down: ${migration.name}` })
        const start = Date.now()
        await initTransaction(req)
        const session = payload.db.sessions?.[await req.transactionID!]
        await migrationFile.down({ payload, req, session })
        payload.logger.info({
          msg: `Migrated down:  ${migration.name} (${Date.now() - start}ms)`,
        })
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
        rolledBack.push(migration.name)
      } catch (err: unknown) {
        await killTransaction(req)
        let msg = `Error running migration ${migration.name}. Rolling back.`
        if (err instanceof Error) {
          msg += ` ${err.message}`
        }
        payload.logger.error({
          err,
          msg,
        })
        throw err
      }
    }
  } else {
    payload.logger.info({ msg: 'No migrations to rollback.' })
  }

  // Run all migrate up
  for (const migration of migrationFiles) {
    payload.logger.info({ msg: `Migrating: ${migration.name}` })
    try {
      const start = Date.now()
      await initTransaction(req)
      const session = payload.db.sessions?.[await req.transactionID!]
      await migration.up({ payload, req, session })
      await payload.create({
        collection: 'payload-migrations',
        data: {
          name: migration.name,
          // Every migration was rolled back above, so the replayed ones form batch 1, like on a fresh database
          batch: 1,
        },
        overrideAccess: true,
        req,
      })
      await commitTransaction(req)
      migrated.push(migration.name)

      payload.logger.info({ msg: `Migrated:  ${migration.name} (${Date.now() - start}ms)` })
    } catch (err: unknown) {
      await killTransaction(req)
      let msg = `Error running migration ${migration.name}. Rolling back.`
      if (err instanceof Error) {
        msg += ` ${err.message}`
      }
      payload.logger.error({
        err,
        msg,
      })
      throw err
    }
  }

  return { migrated, rolledBack }
}
