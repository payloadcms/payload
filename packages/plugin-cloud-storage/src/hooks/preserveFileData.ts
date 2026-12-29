import type { CollectionBeforeChangeHook, FileData, TypeWithID } from 'payload'

import type { CloudStorageContext } from '../utilities/getIncomingFiles.js'

/**
 * Preserves req.file in req.context and ensures nested calls don't overwrite the original file data.
 *
 * The entry records which document the file belongs to (collection, document
 * id when known, and filename) so the afterChange fallback can tell it apart
 * from a later, unrelated write sharing the same request/context, and so it
 * can be dropped once that upload is done instead of being reused forever.
 */
export const getPreserveFileDataHook =
  (): CollectionBeforeChangeHook<FileData & TypeWithID> =>
  ({ collection, data, originalDoc, req }) => {
    if (req.file && !req.context?._payloadCloudStorage) {
      req.context = req.context || {}
      const preserved: CloudStorageContext = {
        collectionSlug: collection?.slug,
        docID: originalDoc?.id ?? data?.id,
        file: req.file,
        filename: data?.filename ?? originalDoc?.filename,
        uploadSizes: req.payloadUploadSizes,
      }
      req.context._payloadCloudStorage = preserved
    }
  }
