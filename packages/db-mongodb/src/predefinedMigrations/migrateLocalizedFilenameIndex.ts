import type { CollectionSlug, Payload } from 'payload'

import { isDeepStrictEqual } from 'node:util'

import {
  filenameIndexPath,
  filenameIndexValidator,
  filenameIndexValues,
  indexedFilenameSchemas,
} from '../models/localizedFilenameIndex.js'

/** Run after migrating scalar filenames to locale maps and before resuming uploads. */
export async function migrateLocalizedFilenameIndex({
  collection,
  payload,
}: {
  collection: CollectionSlug
  payload: Payload
}): Promise<void> {
  const model = payload.db.collections[collection]
  if (!model || !indexedFilenameSchemas.has(model.schema)) {
    return
  }
  await model.createCollection()
  const raw = model.collection
  const db = model.db.db!
  await raw.updateMany({ filename: { $type: 'object' } }, [
    { $set: { [filenameIndexPath]: filenameIndexValues } },
  ])
  await model.createIndexes()

  // Keep validators installed directly on the database as well as those in the schema.
  const info = await db.listCollections({ name: raw.name }, { nameOnly: false }).next()
  const current = info?.options?.validator
  if (
    !isDeepStrictEqual(current, filenameIndexValidator) &&
    !(
      Array.isArray(current?.$and) &&
      current.$and.some((validator: unknown) =>
        isDeepStrictEqual(validator, filenameIndexValidator),
      )
    )
  ) {
    await db.command({
      collMod: raw.name,
      validator:
        current && Object.keys(current).length
          ? { $and: [current, filenameIndexValidator] }
          : filenameIndexValidator,
    })
  }
}
