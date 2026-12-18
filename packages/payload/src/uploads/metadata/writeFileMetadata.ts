import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../../types/index.js'

/**
 * Writes `_metadata` straight to the database. It runs no collection hooks, saves no version, and
 * keeps `updatedAt`, like the file versioning writes in `fileVersioning/archive.ts`. Only core
 * calls it, with values it made itself; client input never reaches it.
 */
export async function writeFileMetadata({
  id,
  collection,
  req,
  value,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
  value: JsonObject | null
}): Promise<void> {
  if (!collection.upload) {
    throw new Error(`Collection "${collection.slug}" is not an upload collection.`)
  }

  // `updatedAt: null` tells the adapters to leave `updatedAt` as it is, instead of setting a new one.
  await req.payload.db.updateOne({
    id,
    collection: collection.slug,
    data: { _metadata: value, updatedAt: null },
    req,
    returning: false,
  })
}
