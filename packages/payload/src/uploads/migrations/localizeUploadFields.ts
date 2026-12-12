import type { CollectionSlug, Payload } from '../../index.js'
import type { JsonObject } from '../../types/index.js'

import { getFileFieldNames } from '../localizedFile.js'

/**
 * Converts the file portion of a scalar document or version snapshot for a project migration.
 * Apply this patch to the raw record. Retain document IDs, version metadata and storage objects.
 */
export function localizeUploadFields({
  collection: slug,
  document,
  locale,
  payload,
}: {
  collection: CollectionSlug
  document: JsonObject
  locale: string
  payload: Payload
}): JsonObject {
  const collection = payload.collections[slug]?.config
  const { localization } = payload.config
  if (
    !collection?.upload?.localized ||
    !localization ||
    !localization.localeCodes.includes(locale)
  ) {
    throw new Error(
      'The migration requires a localized upload collection and a configured destination locale.',
    )
  }
  if (typeof document.filename !== 'string' || !document.filename) {
    return {}
  }
  const patch: JsonObject = {}
  for (const field of getFileFieldNames(collection)) {
    if (document[field] !== undefined) {
      patch[field] = { [locale]: document[field] }
    }
  }
  return patch
}
