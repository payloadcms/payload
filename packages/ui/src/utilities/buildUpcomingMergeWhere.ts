import type { Where } from 'payload'

/**
 * Builds the query for a branch's upcoming scheduled merges.
 *
 * This client-safe helper mirrors `buildUpcomingScheduleWhere`: the same jobs
 * collection shape, filtered by the branch name carried in the job input.
 */
export const buildUpcomingMergeWhere = ({
  branchID,
  branchName,
}: {
  branchID?: number | string
  branchName: string
}): Where => ({
  and: [
    { taskSlug: { equals: 'scheduleMerge' } },
    { completedAt: { exists: false } },
    { processingUntil: { exists: false } },
    { waitUntil: { greater_than: new Date() } },
    { 'input.branch': { equals: branchName } },
    ...(branchID != null ? [{ 'input.branchID': { equals: String(branchID) } }] : []),
  ],
})
