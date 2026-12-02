import type { CollectionBeforeDeleteHook } from '../../index.js'

import { moveHierarchyChildrenUpOneLevel } from '../moveHierarchyChildrenUpOneLevel.js'

type Args = { parentFieldName: string }

export const hierarchyCollectionBeforeDelete =
  ({ parentFieldName }: Args): CollectionBeforeDeleteHook =>
  async ({ id, collection, req }) => {
    await moveHierarchyChildrenUpOneLevel({ id, collection, parentFieldName, req })
  }
