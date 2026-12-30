import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { parseDocumentID } from '../utilities/parseDocumentID.js'
import { referencesCollectionSlug } from './collection.js'
import { referenceTargetKey } from './keys.js'
import { isReferenceIndexComplete } from './reindex.js'

export const referenceConfirmationCode = 'REFERENCE_CONFIRMATION_REQUIRED'

type Target = { collection: SanitizedCollectionConfig; id: number | string; req: PayloadRequest }

export async function hasIndexedReferences({
  id,
  collection,
  req,
}: Target): Promise<boolean | undefined> {
  if (!collection.references) {
    return undefined
  }

  const key = referenceTargetKey({
    id: parseDocumentID({ id, collectionSlug: collection.slug, payload: req.payload }),
    collection: collection.slug,
  })
  return Boolean(
    await req.payload.db.findOne({
      collection: referencesCollectionSlug,
      req,
      select: { id: true },
      where: { targetKey: { equals: key } },
    }),
  )
}

export async function requireReferenceConfirmation({
  confirmed,
  hasReferences,
  req,
}: {
  confirmed?: boolean
  hasReferences: boolean
  req: PayloadRequest
}) {
  if (confirmed !== true && (hasReferences || !(await isReferenceIndexComplete({ req })))) {
    throw new APIError(req.t('general:referenceWarning'), 409, { code: referenceConfirmationCode })
  }
}

/** Check only targets already selected by the existing access constraints. */
export async function getUnconfirmedReferenceIDs({
  collection,
  confirmedIDs,
  ids,
  req,
}: {
  collection: SanitizedCollectionConfig
  confirmedIDs?: (number | string)[]
  ids: (number | string)[]
  req: PayloadRequest
}): Promise<Set<number | string>> {
  const warned = new Set<number | string>()
  if (!collection.references || !ids.length) {
    return warned
  }
  const reviewed = new Set(
    (confirmedIDs ?? []).map((id) =>
      parseDocumentID({ id, collectionSlug: collection.slug, payload: req.payload }),
    ),
  )
  const candidates = ids.filter((id) => !reviewed.has(id))
  if (!candidates.length || !(await isReferenceIndexComplete({ req }))) {
    return new Set(candidates)
  }

  const batchSize = 50
  for (let offset = 0; offset < candidates.length; offset += batchSize) {
    const keys = new Map(
      candidates
        .slice(offset, offset + batchSize)
        .map((id) => [referenceTargetKey({ id, collection: collection.slug }), id]),
    )
    const { values } = await req.payload.db.findDistinct({
      collection: referencesCollectionSlug,
      field: 'targetKey',
      limit: keys.size,
      req,
      where: { targetKey: { in: [...keys.keys()] } },
    })
    for (const { targetKey } of values) {
      const id = keys.get(targetKey)
      if (id !== undefined) {
        warned.add(id)
      }
    }
  }

  return warned
}
