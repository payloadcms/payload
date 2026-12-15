import type { PayloadRequest } from '../../types/index.js'
import type { UploadTransformer } from './types.js'

export function getCollectionTransformers({
  collectionSlug,
  req,
}: {
  collectionSlug?: string
  req: PayloadRequest
}): UploadTransformer[] {
  return (
    (collectionSlug && req.payload.collections?.[collectionSlug]?.config.upload?.transformers) || []
  )
}
