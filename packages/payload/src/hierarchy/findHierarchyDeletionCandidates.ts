import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type { HierarchyDeletionCandidate } from './mergeHierarchyDeletionCandidates.js'

import { batchProcessing } from '../utilities/batchProcessing.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { mergeHierarchyDeletionCandidates } from './mergeHierarchyDeletionCandidates.js'

type Document = JsonObject & TypeWithID

/** Relationships determine membership. Either representation can still need trashing. */
export async function findHierarchyDeletionCandidates({
  collection,
  req,
  trash,
  where,
}: {
  collection: SanitizedCollectionConfig
  req: PayloadRequest
  trash: boolean
  where: Where
}): Promise<HierarchyDeletionCandidate[]> {
  const query = {
    collection: collection.slug,
    limit: 0,
    locale: req.locale ?? undefined,
    pagination: false,
    req,
  }

  async function readMatches(where: Where) {
    const stored = await req.payload.db.find<Document>({
      ...query,
      joins: false,
      select: { id: true, deletedAt: true },
      sort: 'id',
      where,
    })
    const latest = hasDraftsEnabled(collection)
      ? await req.payload.db.findVersions<Document>({
          ...query,
          select: { parent: true, version: { deletedAt: true } },
          sort: 'parent',
          where: { and: [appendVersionToQueryKey(where), { latest: { equals: true } }] },
        })
      : null
    return mergeHierarchyDeletionCandidates({
      documents: [
        ...stored.docs,
        ...(latest?.docs.map(({ parent, version }) => ({
          id: parent,
          deletedAt: version?.deletedAt,
        })) ?? []),
      ],
    })
  }

  const matches = await readMatches(where)
  if (trash && hasDraftsEnabled(collection)) {
    // A live match is conclusive. For trashed matches the other link may have moved.
    const pending = [...matches.values()].filter(({ needsTrash }) => !needsTrash)
    await batchProcessing({
      input: pending,
      processBatch: async ({ batch }) => {
        const states = await readMatches({ id: { in: batch.map(({ id }) => id) } })
        for (const candidate of batch) {
          candidate.needsTrash = states.get(String(candidate.id))?.needsTrash ?? false
        }
      },
    })
  }
  return [...matches.values()]
}
