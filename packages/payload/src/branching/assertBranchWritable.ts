import type { PayloadRequest } from '../types/index.js'

import { Forbidden } from '../errors/index.js'
import { checkBeforeTransactionCommit } from '../utilities/transactionCallbacks.js'
import { createBranchStatusRequest } from './merge/branchMergeStatus.js'
import { hasPendingBranchMerge, loadBranchRow } from './resolveBranch.js'
import { MAIN_BRANCH } from './types.js'

export const assertBranchWritable = async ({
  branch,
  req,
  shouldCheckCommitted = false,
}: {
  branch: string
  req: PayloadRequest
  shouldCheckCommitted?: boolean
}): Promise<void> => {
  if (branch === MAIN_BRANCH) {
    return
  }

  const row = await loadBranchRow({ branch, req })

  if (row?.status === 'closed' || row?.status === 'merging') {
    throw new Forbidden(req.t)
  }

  // A hook can queue a merge on another request even after the database write.
  if (shouldCheckCommitted) {
    return checkBeforeTransactionCommit({
      callback: async () => {
        // MongoDB must read outside its transaction snapshot. PostgreSQL can read
        // committed jobs on its existing connection even when the pool is full.
        const scheduleReq =
          req.payload.db.name === 'mongoose' ? createBranchStatusRequest({ req }) : req

        if (await hasPendingBranchMerge({ branch, req: scheduleReq })) {
          throw new Forbidden(req.t)
        }
      },
      key: `branch:${branch}`,
      req,
    })
  }

  if (await hasPendingBranchMerge({ branch, req })) {
    throw new Forbidden(req.t)
  }
}
