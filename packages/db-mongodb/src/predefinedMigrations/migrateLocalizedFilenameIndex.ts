import type { CollectionSlug, Payload } from 'payload'

import { isDeepStrictEqual } from 'node:util'

import {
  filenameIndexPath,
  filenameIndexValidator,
  filenameIndexValues,
  indexedFilenameSchemas,
} from '../models/localizedFilenameIndex.js'

/** Run in a separate migration after the filename conversion has committed. */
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
  const raw = model.collection
  // Index and validator changes must see the committed conversion, outside its transaction.
  if (
    await raw.findOne(
      { filename: { $type: 'string' } },
      { projection: { _id: 1 }, readPreference: 'primary' },
    )
  ) {
    throw new Error(
      `Convert scalar filenames in "${collection}" and commit that conversion in a separate migration before building its localized filename index.`,
    )
  }
  await model.createCollection()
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

  // Only drop the scalar constraint after the localized indexes and validator are in place.
  for (const index of await raw.indexes()) {
    if (
      index.name &&
      index.unique &&
      !index.partialFilterExpression &&
      isDeepStrictEqual(index.key, { filename: 1 })
    ) {
      await raw.dropIndex(index.name)
    }
  }
}
