export type HierarchyDeletionCandidate = {
  id: number | string
  needsTrash: boolean
}

/** Merge stored and draft matches, preserving whether either representation still needs trashing. */
export function mergeHierarchyDeletionCandidates({
  documents,
}: {
  documents: { deletedAt?: unknown; id: number | string }[]
}): Map<string, HierarchyDeletionCandidate> {
  const candidates = new Map<string, HierarchyDeletionCandidate>()
  for (const document of documents) {
    const key = String(document.id)
    candidates.set(key, {
      id: document.id,
      needsTrash: candidates.get(key)?.needsTrash === true || !document.deletedAt,
    })
  }
  return candidates
}
