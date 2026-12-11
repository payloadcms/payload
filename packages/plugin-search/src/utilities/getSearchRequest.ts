import type { PayloadRequest } from 'payload'

import { isBranchProjectionActive, MAIN_BRANCH, resolveBranch } from 'payload'
import { createMainBranchRequest } from 'payload/internal'

/** Shared collections still write to main when the request names a branch. */
export const getSearchRequest = ({
  collectionSlug,
  req,
  searchSlug,
}: {
  collectionSlug: string
  req: PayloadRequest
  searchSlug: string
}): PayloadRequest | undefined => {
  if (isBranchProjectionActive({ collectionSlug, req })) {
    // A shared index cannot store a branch-only source.
    return isBranchProjectionActive({ collectionSlug: searchSlug, req }) ? req : undefined
  }
  return !req.context?._branchBypass && resolveBranch({ req }) === MAIN_BRANCH
    ? req
    : createMainBranchRequest({ req })
}
