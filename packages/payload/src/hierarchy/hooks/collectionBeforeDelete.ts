import type { CollectionBeforeDeleteHook } from '../../index.js'

import { Locked } from '../../errors/index.js'
import { getLockedDocumentIds } from '../../utilities/checkDocumentLockStatus.js'
import { cascadeHierarchyDeletion } from '../cascadeHierarchyDeletion.js'

export const hierarchyCollectionBeforeDelete: CollectionBeforeDeleteHook = async ({
  id,
  collection,
  overrideAccess,
  overrideLock,
  req,
}) => {
  // By-ID deletes check locks after beforeDelete. Protect related rows before any writes.
  if (overrideLock === false) {
    const locked = await getLockedDocumentIds({
      collectionSlug: collection.slug,
      ids: [id],
      overrideLock,
      req,
    })
    if (locked.has(String(id))) {
      throw new Locked(`Document with ID ${id} is currently locked and cannot be deleted.`)
    }
  }
  await cascadeHierarchyDeletion({ id, collection, overrideAccess, overrideLock, req })
}
