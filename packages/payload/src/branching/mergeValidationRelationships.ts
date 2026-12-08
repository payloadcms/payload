import type { PayloadRequest } from '../types/index.js'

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
