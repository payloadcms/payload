import type { CollectionConfig } from '../collections/config/types.js'
import type { Where } from '../types/index.js'

/** The same registry filter applies to merge planning, status and admin previews. */
export function getBranchMergeWhere({
  branch,
  collections,
}: {
  branch?: string
  collections: ReadonlyArray<Pick<CollectionConfig, 'branching' | 'slug'>>
}): Where {
  const excluded = collections
    .filter(({ branching }) => typeof branching === 'object' && branching.merge === false)
    .map(({ slug }) => slug)
  const branchWhere: Where = branch ? { branch: { equals: branch } } : {}
  if (!excluded.length) {
    return branchWhere
  }

  const collectionWhere: Where = {
    or: [{ entityType: { equals: 'global' } }, { collectionSlug: { not_in: excluded } }],
  }
  return branch ? { and: [branchWhere, collectionWhere] } : collectionWhere
}
