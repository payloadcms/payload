import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { parseDocumentID } from '../utilities/parseDocumentID.js'

export function getDocumentUploadKey({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): string {
  const payload = req.payload
  const parsed = parseDocumentID({ id, collectionSlug: collection.slug, payload })
  const databaseGeneratesID = !payload.collections[collection.slug]?.customIDType
  const caseInsensitiveID =
    databaseGeneratesID && (payload.db.name === 'mongoose' || payload.db.name === 'postgres')
  return JSON.stringify([
    'document',
    collection.slug,
    caseInsensitiveID ? String(parsed).toLowerCase() : String(parsed),
  ])
}

export class UploadFilenameConflict extends APIError {
  constructor({ req }: { req: PayloadRequest }) {
    super(req.t('error:uploadFilenameBusy'), 409)
  }
}
