import type { Where } from 'payload'

import { buildPendingBranchMergeWhere } from 'payload/shared'

/** Jobs that can still be canceled, including overdue jobs waiting for a worker. */
export const buildUpcomingMergeWhere = ({ branchName }: { branchName: string }): Where => ({
  and: [
    buildPendingBranchMergeWhere({ branch: branchName }),
    { processingUntil: { exists: false } },
  ],
})
