import { isBranchProjectionActive } from 'payload'

import type { SyncWithSearch } from '../../types.js'

import { syncDocAsSearchIndex } from '../../utilities/syncDocAsSearchIndex.js'

export const syncWithSearch: SyncWithSearch = (args) => {
  if (isBranchProjectionActive({ collectionSlug: args.collection, req: args.req })) {
    return args.doc
  }

  return syncDocAsSearchIndex(args)
}
