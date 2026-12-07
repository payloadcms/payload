import type { CollectionBeforeDeleteHook } from '../../index.js'

import { removeHierarchyAssignments } from '../removeHierarchyAssignments.js'
import { reparentHierarchyChildren } from '../reparentHierarchyChildren.js'

type Args = { parentFieldName: string }

export const hierarchyCollectionBeforeDelete =
  ({ parentFieldName }: Args): CollectionBeforeDeleteHook =>
  async ({ id, collection, req }) => {
    await reparentHierarchyChildren({ id, collection, parentFieldName, req })
    await removeHierarchyAssignments({ id, collection, req })
  }
