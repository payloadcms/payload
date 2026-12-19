import type { PayloadRequest } from '../types/index.js'
import type { BranchMergeValidationCandidate } from './validation.js'

export type DeferredFilterOptionTargets = Map<string, Set<string>>

const targetsByRequest = new WeakMap<PayloadRequest, DeferredFilterOptionTargets>()

export const setDeferredFilterOptionTargets = ({
  req,
  targets,
}: {
  req: PayloadRequest
  targets: DeferredFilterOptionTargets | undefined
}): void => {
  if (targets) {
    targetsByRequest.set(req, targets)
  }
}

/** Selected creates are checked against filterOptions when their ordered writes reach main. */
export const getDeferredFilterOptionTargets = ({
  collectionSlug,
  req,
}: {
  collectionSlug: string
  req: PayloadRequest
}): ReadonlySet<string> | undefined => targetsByRequest.get(req)?.get(collectionSlug)

/** Collect IDs from selected changes without materializing the locale candidate stream. */
export const collectDeferredFilterOptionTargets = ({
  changes,
}: {
  changes: Iterable<Pick<BranchMergeValidationCandidate, 'collectionSlug' | 'docID'>>
}): DeferredFilterOptionTargets => {
  const targets: DeferredFilterOptionTargets = new Map()

  for (const { collectionSlug, docID } of changes) {
    if (collectionSlug && docID !== undefined) {
      const ids = targets.get(collectionSlug) ?? new Set<string>()

      ids.add(String(docID))
      targets.set(collectionSlug, ids)
    }
  }

  return targets
}
