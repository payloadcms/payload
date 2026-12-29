import type { FileData, PayloadRequest } from 'payload'

import type { File } from '../types.js'

export interface CloudStorageContext {
  collectionSlug?: string | undefined
  docID?: number | string | undefined
  file: PayloadRequest['file']
  filename?: string | undefined
  uploadSizes: PayloadRequest['payloadUploadSizes']
}

type PreservedFileIdentity = {
  collectionSlug?: string | undefined
  data: { id?: number | string | undefined } & Partial<FileData>
  entry: CloudStorageContext
}

/**
 * A preserved file belongs to the document it was preserved for. It may only
 * stand in for `req.file` on that document, never on a later write to another
 * (or a data-only save of the same) document sharing the request context.
 */
export function preservedFileMatches({
  collectionSlug,
  data,
  entry,
}: PreservedFileIdentity): boolean {
  if (entry.collectionSlug && collectionSlug && entry.collectionSlug !== collectionSlug) {
    return false
  }
  // When both sides know the document id it decides alone: a filename field
  // hook can rewrite the filename after the file was preserved, and that must
  // not reject the same document's upload. The filename only guards the
  // creates where no id was known at preserve time.
  if (entry.docID != null && data.id != null) {
    return String(entry.docID) === String(data.id)
  }
  if (entry.filename && data.filename && entry.filename !== data.filename) {
    return false
  }
  return true
}

/**
 * Drops the preserved file once the upload it was kept for is done. Only an
 * entry for the current document is removed, so a preserved file still
 * awaiting its own document's afterChange (a nested write cleared
 * `req.file` in between) survives writes to other documents. Every context
 * object the entry may have been written to is checked, since nested Local
 * API calls can replace `req.context` with a copy.
 */
export function clearPreservedFile({
  collectionSlug,
  contexts,
  data,
}: {
  collectionSlug?: string | undefined
  contexts: Array<Record<string, unknown> | undefined>
  data: PreservedFileIdentity['data']
}): void {
  for (const context of contexts) {
    if (!context) {
      continue
    }
    const entry = context._payloadCloudStorage as CloudStorageContext | undefined
    if (entry && preservedFileMatches({ collectionSlug, data, entry })) {
      delete context._payloadCloudStorage
    }
  }
}

export function getIncomingFiles({
  collectionSlug,
  data,
  req,
}: {
  collectionSlug?: string | undefined
  data: { id?: number | string | undefined } & Partial<FileData>
  req: PayloadRequest
}): File[] {
  // Fall back to context if req.file was cleared, but only to the file
  // preserved for this document. A file kept from an earlier upload on the
  // same request/context must never be stored under this document's filename.
  const ctx = req.context?._payloadCloudStorage as CloudStorageContext | undefined
  const preserved =
    ctx && preservedFileMatches({ collectionSlug, data, entry: ctx }) ? ctx : undefined
  const file = req.file ?? preserved?.file
  const payloadUploadSizes = req.payloadUploadSizes ?? preserved?.uploadSizes

  let files: File[] = []

  if (file && data.filename && data.mimeType) {
    const mainFile: File = {
      buffer: file.data,
      filename: data.filename,
      filesize: file.size,
      mimeType: data.mimeType,
      tempFilePath: file.tempFilePath,
      uploadReference: file.uploadReference,
    }

    files = [mainFile]

    if (data?.variants) {
      Object.entries(data.variants).forEach(([key, resizedFileData]) => {
        if (payloadUploadSizes?.[key] && resizedFileData.mimeType) {
          files = files.concat([
            {
              buffer: payloadUploadSizes[key],
              filename: `${resizedFileData.filename}`,
              filesize: payloadUploadSizes[key].length,
              mimeType: resizedFileData.mimeType,
            },
          ])
        }
      })
    }
  }

  return files
}
