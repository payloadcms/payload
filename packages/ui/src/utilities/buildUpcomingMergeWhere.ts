import type { Where } from 'payload'

import { buildPendingBranchMergeWhere } from 'payload/shared'

/** The branch page also loads running jobs to keep the branch read-only. */
export const hasActiveMergeLease = ({
  processingUntil,
}: {
  processingUntil?: Date | null | string
}): boolean => Boolean(processingUntil && new Date(processingUntil).getTime() > Date.now())

/** Jobs that can still be canceled, including overdue jobs waiting for a worker. */
export const buildUpcomingMergeWhere = ({ branchName }: { branchName: string }): Where => ({
  and: [
    buildPendingBranchMergeWhere({ branch: branchName }),
    {
      or: [
        { processingUntil: { exists: false } },
        { processingUntil: { less_than_equal: new Date().toISOString() } },
      ],
    },
  ],
})
