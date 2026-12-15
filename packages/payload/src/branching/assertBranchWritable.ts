import type { PayloadRequest } from '../types/index.js'

import { Forbidden } from '../errors/index.js'
import { hasPendingBranchMerge, loadBranchRow } from './resolveBranch.js'
import { MAIN_BRANCH } from './types.js'

/**
 * Recheck the schedule at the start of a write. The request may have read permissions
 * before the job was queued. Later hooks for the same operation reuse this lookup.
 */
export const assertBranchWritable = async ({
  branch,
  req,
  shouldRefresh = false,
}: {
  branch: string
  req: PayloadRequest
  shouldRefresh?: boolean
}): Promise<void> => {
  if (branch === MAIN_BRANCH) {
    return
  }

  const row = await loadBranchRow({ branch, req })

  if (
    row?.status === 'closed' ||
    row?.status === 'merging' ||
    (await hasPendingBranchMerge({ branch, req, shouldRefresh }))
  ) {
    throw new Forbidden(req.t)
  }
}
