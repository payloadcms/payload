import type { CollectionBeforeDeleteHook } from '../../index.js'

import { reparentHierarchyChildren } from '../reparentHierarchyChildren.js'

type Args = { parentFieldName: string }

export const hierarchyCollectionBeforeDelete =
  ({ parentFieldName }: Args): CollectionBeforeDeleteHook =>
  async ({ id, collection, req }) => {
    await reparentHierarchyChildren({ id, collection, parentFieldName, req })
  }
