import type { StoredObjectHead, StoredObjectRange, StoredObjectRead } from 'payload'

import { StoredFileChangedError } from 'payload'

import type { R2Bucket } from './types.js'

export const headR2Object = async ({
  bucket,
  storageFilePath,
}: {
  bucket: R2Bucket
  storageFilePath: string
}): Promise<null | StoredObjectHead> => {
  const object = await bucket.head(storageFilePath)

  return object
    ? {
        mimeType: object.httpMetadata?.contentType,
        objectVersion: object.etag,
        sizeInBytes: object.size,
      }
    : null
}

export const getR2Object = async ({
  bucket,
  objectVersion,
  range,
  signal,
  storageFilePath,
}: {
  bucket: R2Bucket
  objectVersion?: string
  range: StoredObjectRange
  signal?: AbortSignal
  storageFilePath: string
}): Promise<StoredObjectRead> => {
  signal?.throwIfAborted()

  const object = await bucket.get(storageFilePath, {
    ...(objectVersion ? { onlyIf: { etagMatches: objectVersion } } : {}),
    range: { length: range.endByte - range.startByte, offset: range.startByte },
  })

  // R2 returns an object without a body when `onlyIf` fails, and null when the key is gone.
  if (!object || !('body' in object) || !object.body) {
    throw new StoredFileChangedError()
  }

  // R2 bindings take no `AbortSignal`. `createStoredFileSource` pipes the stream with the signal,
  // so an abort still cancels the body.
  return { objectVersion: object.etag, stream: object.body }
}
