import type { Where } from '../../types/index.js'

/** A due or running merge still owns the branch until it completes or fails permanently. */
export const buildPendingBranchMergeWhere = ({ branch }: { branch?: string }): Where => ({
  and: [
    { taskSlug: { equals: 'scheduleMerge' } },
    { completedAt: { exists: false } },
    { hasError: { not_equals: true } },
    ...(branch ? [{ 'input.branch': { equals: branch } }] : []),
  ],
})
