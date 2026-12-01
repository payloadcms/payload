import type { JsonObject } from '../types/index.js'
import type { BranchMergeValidationCandidate } from './validation.js'

/** One new map per preflight pass, shared by authorization and candidate preparation. */
export type MergeValidationSources = Map<string, JsonObject>

// Keep trusted target data out of the public replacement-validator candidate shape.
const sourcesByCandidate = new WeakMap<BranchMergeValidationCandidate, JsonObject>()

export const getMergeValidationSourceKey = ({
  changeID,
  draft,
  locale,
  operation,
}: Pick<BranchMergeValidationCandidate, 'changeID' | 'draft' | 'locale' | 'operation'>): string =>
  JSON.stringify([changeID, operation, draft, locale ?? null])

export const attachMergeValidationSources = ({
  candidates,
  sources,
}: {
  candidates: BranchMergeValidationCandidate[]
  sources?: MergeValidationSources
}): BranchMergeValidationCandidate[] => {
  if (sources) {
    for (const candidate of candidates) {
      const source = sources.get(getMergeValidationSourceKey(candidate))

      if (source) {
        sourcesByCandidate.set(candidate, source)
      }
    }
  }

  return candidates
}

export const getMergeValidationSource = ({
  candidate,
}: {
  candidate: BranchMergeValidationCandidate
}): JsonObject | undefined => sourcesByCandidate.get(candidate)
