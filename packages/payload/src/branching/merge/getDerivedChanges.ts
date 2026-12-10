import type { ResolvedChange } from '../effectiveOperations.js'

import { extractRelationshipID } from '../../utilities/extractRelationshipID.js'

/** Match an old index row to the selected source document whose main write regenerates it. */
export function getDerivedChanges({
  derivedCollections,
  resolved,
  sources,
}: {
  derivedCollections?: Record<string, string>
  resolved: ResolvedChange[]
  sources: { collectionSlug?: string; docID?: number | string }[]
}): ResolvedChange[] {
  if (
    !derivedCollections ||
    !resolved.some(({ collectionSlug }) => Object.hasOwn(derivedCollections, collectionSlug))
  ) {
    return []
  }

  const sourceKeys = new Set(
    sources
      .filter(
        ({ collectionSlug }) =>
          collectionSlug && !Object.hasOwn(derivedCollections, collectionSlug),
      )
      .map(({ collectionSlug, docID }) => `${collectionSlug}:${docID}`),
  )
  return resolved.filter(({ collectionSlug, shadow }) => {
    if (!Object.hasOwn(derivedCollections, collectionSlug)) {
      return false
    }
    const source = shadow?.[derivedCollections[collectionSlug]!]
    if (
      !source ||
      typeof source !== 'object' ||
      !('relationTo' in source) ||
      typeof source.relationTo !== 'string'
    ) {
      return false
    }
    const id = extractRelationshipID({ relationship: source })
    return id !== undefined && sourceKeys.has(`${source.relationTo}:${id}`)
  })
}
