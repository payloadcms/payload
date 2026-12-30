import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { StoredObjectReader } from './types.js'

import { createLocalStoredObjectReader } from './localStoredObjects.js'

/**
 * The reader for a collection's stored files: the storage adapter's when it has `headObject` and
 * `getObject`, else local disk when local storage is on. `null` when neither can read: an adapter
 * without these methods stores the files elsewhere, so local disk would not have them, and
 * fetching the public URL would read the whole file and skip access rules.
 */
export function getStoredObjectReader({
  collection,
}: {
  collection: SanitizedCollectionConfig
}): null | StoredObjectReader {
  const { disableLocalStorage, fileOperations, staticDir } = collection.upload

  if (fileOperations) {
    const { getObject, headObject } = fileOperations

    return getObject && headObject ? { getObject, headObject } : null
  }

  if (!disableLocalStorage && staticDir) {
    return createLocalStoredObjectReader({ staticDir })
  }

  return null
}
