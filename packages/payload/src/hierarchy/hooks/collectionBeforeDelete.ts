import type { CollectionBeforeDeleteHook } from '../../index.js'

import { cascadeHierarchyDescendants } from '../cascadeHierarchyDescendants.js'
import { handleHierarchyAssignmentsOnDelete } from '../handleHierarchyAssignmentsOnDelete.js'

type Args = { parentFieldName: string }

export const hierarchyCollectionBeforeDelete =
  ({ parentFieldName }: Args): CollectionBeforeDeleteHook =>
  async ({ id, collection, overrideAccess, overrideLock, req }) => {
    await cascadeHierarchyDescendants({
      id,
      action: 'delete',
      collection,
      overrideAccess,
      overrideLock,
      parentFieldName,
      req,
    })
    await handleHierarchyAssignmentsOnDelete({ id, collection, overrideAccess, overrideLock, req })
  }
