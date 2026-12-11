import type { CollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { extractRelationshipID } from '../utilities/extractRelationshipID.js'
import { branchChangesCollectionSlug } from './types.js'

export type ChangeSource = { collectionSlug: string; docID: number | string }

const sourceKey = ({ collectionSlug, docID }: ChangeSource): string =>
  JSON.stringify([collectionSlug, String(docID)])

/** Keep the source identity after a target delete clears database relationships. */
export function getChangeSource({
  collection,
  doc,
}: {
  collection: CollectionConfig
  doc: Record<string, unknown>
}): { rowID: string; sourceKey: string } | undefined {
  const branching = collection.branching
  if (typeof branching !== 'object' || branching.merge !== false || !branching.sourceField) {
    return
  }

  const relationship = doc[branching.sourceField]
  const docID = extractRelationshipID({ relationship })
  if (docID === undefined) {
    return
  }
  const field = collection.fields.find(
    (field) => 'name' in field && field.name === branching.sourceField,
  )
  const collectionSlug =
    field?.type === 'relationship' && typeof field.relationTo === 'string'
      ? field.relationTo
      : relationship && typeof relationship === 'object' && 'relationTo' in relationship
        ? relationship.relationTo
        : undefined
  if (typeof collectionSlug === 'string') {
    return { rowID: String(doc.id), sourceKey: sourceKey({ collectionSlug, docID }) }
  }
}

export async function findGeneratedChanges({
  branch,
  req,
  sources,
}: {
  branch: string
  req: PayloadRequest
  sources: ChangeSource[]
}) {
  const collections = req.payload.config.collections
    .filter(
      ({ branching }) =>
        typeof branching === 'object' && branching.merge === false && branching.sourceField,
    )
    .map(({ slug }) => slug)
  if (!collections.length || !sources.length) {
    return []
  }
  const changes = await req.payload.db.find<{
    collectionSlug: string
    id: number | string
    rowID: string
  }>({
    branch: false,
    collection: branchChangesCollectionSlug,
    limit: 0,
    pagination: false,
    req,
    where: {
      and: [
        { branch: { equals: branch } },
        { collectionSlug: { in: collections } },
        { sourceKey: { in: sources.map(sourceKey) } },
      ],
    },
  })
  return changes.docs
}
