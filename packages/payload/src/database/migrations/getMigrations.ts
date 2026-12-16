import type { Payload } from '../../index.js'
import type { MigrationData } from '../types.js'

/**
 * Gets all existing migrations from the database, excluding the dev migration
 */
export async function getMigrations({
  payload,
}: {
  payload: Payload
}): Promise<{ existingMigrations: MigrationData[]; latestBatch: number }> {
  const migrationQuery = await payload.find({
    collection: 'payload-migrations',
    limit: 0,
    overrideAccess: true,
    sort: ['-batch', '-name'],
    where: {
      batch: {
        not_equals: -1,
      },
    },
  })

  const existingMigrations = migrationQuery.docs as unknown as MigrationData[]

  // Older refresh runs left batch unset. PostgreSQL sorts NULL first for DESC,
  // so treat those rows as batch zero and preserve name order within each batch.
  if (existingMigrations.some(({ batch }) => batch == null)) {
    for (const migration of existingMigrations) {
      migration.batch ??= 0
    }
    existingMigrations.sort((a, b) => (b.batch ?? 0) - (a.batch ?? 0))
  }

  // Get the highest batch number from existing migrations
  const latestBatch = Number(existingMigrations?.[0]?.batch) || 0

  return {
    existingMigrations,
    latestBatch,
  }
}
