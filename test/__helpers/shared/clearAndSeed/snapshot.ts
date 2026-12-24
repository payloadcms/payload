import type { SQLiteAdapter as SQLiteD1Adapter } from '@payloadcms/db-d1-sqlite'
import type { PostgresAdapter } from '@payloadcms/db-postgres'
import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Payload } from 'payload'

import { getTableColumns } from 'drizzle-orm'

import { isMongoose } from '../isMongoose.js'

// D1 rejects statements with more than 100 bound parameters
const d1MaxBoundParameters = 100

export const uploadsDirCache: {
  [key: string]: {
    cacheDir: string
    originalDir: string
  }[]
} = {}
// Rows or documents per table or collection, per snapshot key
export const dbSnapshot: Record<string, Record<string, Record<string, unknown>[]>> = {}

async function createMongooseSnapshot(collectionsObj, snapshotKey: string) {
  const snapshot = {}

  // Assuming `collectionsObj` is an object where keys are names and values are collection references
  for (const collectionName of Object.keys(collectionsObj)) {
    const collection = collectionsObj[collectionName]
    const documents = await collection.find({}).toArray() // Get all documents
    snapshot[collectionName] = documents
  }

  dbSnapshot[snapshotKey] = snapshot // Save the snapshot in memory
}

async function restoreFromMongooseSnapshot(collectionsObj, snapshotKey: string) {
  if (!dbSnapshot[snapshotKey]) {
    throw new Error('No snapshot found to restore from.')
  }

  // Assuming `collectionsObj` is an object where keys are names and values are collection references
  for (const [name, documents] of Object.entries(dbSnapshot[snapshotKey])) {
    const collection = collectionsObj[name]
    // You would typically clear the collection here, but as per your requirement, you do it manually
    if ((documents as any[]).length > 0) {
      await collection.insertMany(documents)
    }
  }
}

async function createDrizzleSnapshot(db: PostgresAdapter | SQLiteAdapter, snapshotKey: string) {
  const snapshot = {}
  // Capture the freshly seeded primary state instead of a potentially stale replica.
  const drizzle = db.primaryDrizzle ?? db.drizzle

  if (!Object.keys(db.tables).length) {
    return
  }

  for (const [tableName, table] of Object.entries(db.tables)) {
    const records = await drizzle.select().from(table).execute()
    snapshot[tableName] = records
  }

  dbSnapshot[snapshotKey] = snapshot
}

/**
 * D1 enforces foreign keys even after `PRAGMA foreign_keys = off`, so inserting tables one by one
 * fails as soon as a row references one that isn't restored yet. Insert everything in one batch,
 * which D1 runs as a single transaction, and defer the foreign key checks until it commits.
 */
async function restoreFromD1Snapshot({
  adapter,
  snapshot,
}: {
  adapter: SQLiteD1Adapter
  snapshot: Record<string, Record<string, unknown>[]>
}) {
  const inserts: BatchItem<'sqlite'>[] = []

  for (const [tableName, records] of Object.entries(snapshot)) {
    const table = adapter.tables[tableName]

    if (!table || !records.length) {
      continue
    }

    // Drizzle binds a value for every column of every row, including omitted ones
    const columnsPerRow = Math.max(1, Object.keys(getTableColumns(table)).length)
    const rowsPerInsert = Math.max(1, Math.floor(d1MaxBoundParameters / columnsPerRow))

    for (let i = 0; i < records.length; i += rowsPerInsert) {
      inserts.push(adapter.drizzle.insert(table).values(records.slice(i, i + rowsPerInsert)))
    }
  }

  if (!inserts.length) {
    return
  }

  await adapter.drizzle.batch([adapter.drizzle.run('PRAGMA defer_foreign_keys = on'), ...inserts])
}

async function restoreFromDrizzleSnapshot(
  adapter: PostgresAdapter | SQLiteAdapter | SQLiteD1Adapter,
  snapshotKey: string,
) {
  const snapshot = dbSnapshot[snapshotKey]

  if (!snapshot) {
    throw new Error('No snapshot found to restore from.')
  }

  if (adapter.packageName === '@payloadcms/db-d1-sqlite') {
    await restoreFromD1Snapshot({ adapter: adapter as SQLiteD1Adapter, snapshot })
    return
  }

  const db = adapter.name === 'postgres' ? (adapter as PostgresAdapter) : (adapter as SQLiteAdapter)
  const drizzle = db.primaryDrizzle ?? db.drizzle
  let disableFKConstraintChecksQuery
  let enableFKConstraintChecksQuery

  if (db.name === 'sqlite') {
    disableFKConstraintChecksQuery = 'PRAGMA foreign_keys = off'
    enableFKConstraintChecksQuery = 'PRAGMA foreign_keys = on'
  }
  if (db.name === 'postgres') {
    disableFKConstraintChecksQuery = 'SET session_replication_role = replica;'
    enableFKConstraintChecksQuery = 'SET session_replication_role = DEFAULT;'
  }

  // Temporarily disable foreign key constraint checks
  try {
    await db.execute({
      drizzle,
      raw: disableFKConstraintChecksQuery,
    })
    for (const [tableName, records] of Object.entries(snapshot)) {
      const table = db.tables[tableName]
      if (records.length > 0) {
        await drizzle.insert(table).values(records).execute()
      }
    }
  } finally {
    // Re-enable foreign key constraint checks
    await db.execute({
      drizzle,
      raw: enableFKConstraintChecksQuery,
    })
  }

  if (db.primaryDrizzle) {
    // Keep subsequent test reads on the primary until the replica catches up.
    db.lastWriteTimestamp = Date.now()
  }
}

export async function createSnapshot(
  _payload: Payload,
  snapshotKey: string,
  collectionSlugs: string[],
) {
  if (isMongoose(_payload) && 'collections' in _payload.db) {
    const firstCollectionSlug = collectionSlugs?.[0]

    if (!firstCollectionSlug?.length) {
      throw new Error('No collection slugs provided to reset the database.')
    }

    const mongooseCollections = _payload.db.collections[firstCollectionSlug]?.db.collections

    await createMongooseSnapshot(mongooseCollections, snapshotKey)
  } else {
    const db: PostgresAdapter = _payload.db as unknown as PostgresAdapter
    // Only create snapshot if drizzle is available (Postgres/SQLite adapters)
    if (db.drizzle) {
      await createDrizzleSnapshot(db, snapshotKey)
    }
    // For adapters that don't support snapshots (e.g., content-api), we intentionally
    // don't set dbSnapshot[snapshotKey] at all. This is important because:
    // 1. seedDB() checks if dbSnapshot[snapshotKey] exists (line 78)
    // 2. If it exists but is empty {}, seedDB() won't restore BUT also won't create a snapshot
    // 3. By not setting it, subsequent test runs will always do reset + seed (no snapshot caching)
    // 4. This is correct for remote services like Content API where snapshots aren't possible
  }
}

/**
 * Make sure to delete the db before calling this function
 * @param _payload
 */
export async function restoreFromSnapshot(
  _payload: Payload,
  snapshotKey: string,
  collectionSlugs: string[],
) {
  if (isMongoose(_payload) && 'collections' in _payload.db) {
    const mongooseCollections = _payload.db.collections[collectionSlugs[0]].db.collections
    await restoreFromMongooseSnapshot(mongooseCollections, snapshotKey)
  } else {
    const db: PostgresAdapter = _payload.db as unknown as PostgresAdapter
    // Only restore from snapshot if drizzle is available (Postgres/SQLite adapters)
    if (db.drizzle) {
      await restoreFromDrizzleSnapshot(db, snapshotKey)
    } else {
      // Skip restore for other adapters (e.g., content-api)
      // These adapters typically re-seed or handle cleanup differently
    }
  }
}
