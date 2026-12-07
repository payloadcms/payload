import type { JsonObject, Where } from '../types/index.js'
import type { BranchMergeValidationCandidate } from './validation.js'

type SourceKey = Pick<BranchMergeValidationCandidate, 'changeID' | 'draft' | 'locale' | 'operation'>
type AuthorizedSource = { source?: JsonObject; where?: Where }

const maxCachedSources = 32

/** Access checks finish before content validation. Preserve access conditions on every reread. */
export class MergeValidationSources {
  private readonly entries = new Map<string, AuthorizedSource>()
  private remainingDocuments: number

  constructor({ cacheDocuments }: { cacheDocuments: boolean }) {
    this.remainingDocuments = cacheDocuments ? maxCachedSources : 0
  }

  private key({ changeID, draft, locale, operation }: SourceKey): string {
    return JSON.stringify([changeID, operation, draft, locale ?? null])
  }

  read(candidate: BranchMergeValidationCandidate): AuthorizedSource | undefined {
    if (!this.entries.size) {
      return
    }
    const key = this.key(candidate)
    const entry = this.entries.get(key)
    if (entry?.source) {
      // Only the built-in validator caches documents. It consumes each candidate once.
      this.entries.delete(key)
    }
    return entry
  }

  remember({ key, source, where }: { key: SourceKey; source: JsonObject; where?: Where }): void {
    if (this.remainingDocuments > 0) {
      this.remainingDocuments--
      this.entries.set(this.key(key), { source, where })
    } else if (where) {
      this.entries.set(this.key(key), { where })
    }
  }
}
