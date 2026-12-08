import type { CollectionBeforeDeleteHook } from '../../index.js'

import { cascadeHierarchyDescendants } from '../cascadeHierarchyDescendants.js'
import { handleHierarchyAssignmentsOnDelete } from '../handleHierarchyAssignmentsOnDelete.js'

type Args = { parentFieldName: string }

export const hierarchyCollectionBeforeDelete =
  ({ parentFieldName }: Args): CollectionBeforeDeleteHook =>
  async ({ id, collection, overrideAccess, req }) => {
    await cascadeHierarchyDescendants({
      id,
      action: 'delete',
      collection,
      overrideAccess,
      parentFieldName,
      req,
    })
    await handleHierarchyAssignmentsOnDelete({ id, collection, overrideAccess, req })
  }
