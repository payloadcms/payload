import type { ContainerClient } from '@azure/storage-blob'
import type { StoredObjectHead, StoredObjectRange, StoredObjectRead } from 'payload'

import { RestError } from '@azure/storage-blob'
import { Readable } from 'node:stream'
import { StoredFileChangedError } from 'payload'

const isNotFound = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && 'statusCode' in err && err.statusCode === 404

export const headAzureObject = async ({
  client,
  storageFilePath,
}: {
  client: ContainerClient
  storageFilePath: string
}): Promise<null | StoredObjectHead> => {
  try {
    const properties = await client.getBlockBlobClient(storageFilePath).getProperties()

    if (properties.contentLength === undefined) {
      throw new Error(`Azure blob has no known length: ${storageFilePath}`)
    }

    return {
      mimeType: properties.contentType,
      objectVersion: properties.etag,
      sizeInBytes: properties.contentLength,
    }
  } catch (err) {
    if (isNotFound(err)) {
      return null
    }

    throw err
  }
}

export const getAzureObject = async ({
  client,
  objectVersion,
  range,
  signal,
  storageFilePath,
}: {
  client: ContainerClient
  objectVersion?: string
  range: StoredObjectRange
  signal?: AbortSignal
  storageFilePath: string
}): Promise<StoredObjectRead> => {
  let response: Awaited<ReturnType<ReturnType<ContainerClient['getBlockBlobClient']>['download']>>

  try {
    response = await client
      .getBlockBlobClient(storageFilePath)
      .download(range.startByte, range.endByte - range.startByte, {
        abortSignal: signal,
        ...(objectVersion ? { conditions: { ifMatch: objectVersion } } : {}),
      })
  } catch (err) {
    // `ifMatch` failed: Azure answers `412`.
    if (err instanceof RestError && err.statusCode === 412) {
      throw new StoredFileChangedError({ cause: err })
    }

    throw err
  }

  if (!response.readableStreamBody) {
    throw new Error(`Azure returned no body for ${storageFilePath}`)
  }

  return {
    objectVersion: response.etag,
    // Node's web stream type is not the DOM `ReadableStream` type, but it is the same object.
    stream: Readable.toWeb(
      response.readableStreamBody as Readable,
    ) as unknown as ReadableStream<Uint8Array>,
  }
}
