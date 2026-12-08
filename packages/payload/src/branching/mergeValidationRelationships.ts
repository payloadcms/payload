import type { PayloadRequest } from '../types/index.js'
import type { BranchMergeValidationCandidate } from './validation.js'

export type MergeValidationRelationshipTargets = Map<string, Set<string>>

const targetsByRequest = new WeakMap<PayloadRequest, MergeValidationRelationshipTargets>()

export const attachMergeValidationRelationshipTargets = ({
  req,
  targets,
}: {
  req: PayloadRequest
  targets: MergeValidationRelationshipTargets | undefined
}): void => {
  if (targets) {
    targetsByRequest.set(req, targets)
  }
}

/** Selected creates are checked against filterOptions when their ordered writes reach main. */
export const getMergeValidationRelationshipTargets = ({
  collectionSlug,
  req,
}: {
  collectionSlug: string
  req: PayloadRequest
}): ReadonlySet<string> | undefined => targetsByRequest.get(req)?.get(collectionSlug)

/** Collect IDs from selected changes without materializing the locale candidate stream. */
export const collectMergeValidationRelationshipTargets = ({
  changes,
}: {
  changes: Iterable<Pick<BranchMergeValidationCandidate, 'collectionSlug' | 'docID'>>
}): MergeValidationRelationshipTargets => {
  const targets: MergeValidationRelationshipTargets = new Map()

  for (const { collectionSlug, docID } of changes) {
    if (collectionSlug && docID !== undefined) {
      const ids = targets.get(collectionSlug) ?? new Set<string>()

      ids.add(String(docID))
      targets.set(collectionSlug, ids)
    }
  }

  return targets
}
