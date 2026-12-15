import type * as AWS from '@aws-sdk/client-s3'
import type { StoredObjectHead, StoredObjectRange, StoredObjectRead } from 'payload'

import { StoredFileChangedError } from 'payload'

const isNotFound = (err: unknown): boolean =>
  typeof err === 'object' &&
  err !== null &&
  (('name' in err && (err.name === 'NoSuchKey' || err.name === 'NotFound')) ||
    ('$metadata' in err &&
      (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404))

const isPreconditionFailed = ({ err }: { err: unknown }): boolean =>
  typeof err === 'object' &&
  err !== null &&
  (('name' in err && err.name === 'PreconditionFailed') ||
    ('$metadata' in err &&
      (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 412))

export const headS3Object = async ({
  bucket,
  client,
  storageFilePath,
}: {
  bucket: string
  client: AWS.S3
  storageFilePath: string
}): Promise<null | StoredObjectHead> => {
  try {
    const head = await client.headObject({ Bucket: bucket, Key: storageFilePath })

    if (head.ContentLength === undefined) {
      throw new Error(`S3 object has no known length: ${storageFilePath}`)
    }

    return { mimeType: head.ContentType, objectVersion: head.ETag, sizeInBytes: head.ContentLength }
  } catch (err) {
    if (isNotFound(err)) {
      return null
    }

    throw err
  }
}

export const getS3Object = async ({
  bucket,
  client,
  objectVersion,
  range,
  signal,
  storageFilePath,
}: {
  bucket: string
  client: AWS.S3
  objectVersion?: string
  range: StoredObjectRange
  signal?: AbortSignal
  storageFilePath: string
}): Promise<StoredObjectRead> => {
  let object: Awaited<ReturnType<AWS.S3['getObject']>>

  try {
    object = await client.getObject(
      {
        Bucket: bucket,
        ...(objectVersion ? { IfMatch: objectVersion } : {}),
        Key: storageFilePath,
        Range: `bytes=${range.startByte}-${range.endByte - 1}`,
      },
      { abortSignal: signal },
    )
  } catch (err) {
    // `IfMatch` failed: S3 answers `412 PreconditionFailed`.
    if (isPreconditionFailed({ err })) {
      throw new StoredFileChangedError({ cause: err })
    }

    throw err
  }

  if (!object.Body) {
    throw new Error(`S3 returned no body for ${storageFilePath}`)
  }

  return { objectVersion: object.ETag, stream: object.Body.transformToWebStream() }
}
