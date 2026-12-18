import type { PayloadRequest, Where } from 'payload'

import { branchChangesCollectionSlug, combineQueries } from 'payload/shared'

/** Apply the registry's display filter before counting or sampling pending changes. */
export async function getBranchReviewWhere({
  branch,
  limit,
  req,
  sort,
}: {
  branch: string
  limit: number
  req: PayloadRequest
  sort: string
}): Promise<Where> {
  const { baseFilter } = req.payload.collections[branchChangesCollectionSlug]!.config.admin
  const filter = await baseFilter?.({ limit, locale: req.locale, page: 1, req, sort })
  const where: Where = { branch: { equals: branch } }
  return filter ? combineQueries(where, filter) : where
}
