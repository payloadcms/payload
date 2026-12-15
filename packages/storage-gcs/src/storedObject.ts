import type { Storage } from '@google-cloud/storage'
import type { StoredObjectHead, StoredObjectRange, StoredObjectRead } from 'payload'

import { addAbortSignal, Readable } from 'node:stream'

const isNotFound = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === 404

export const headGCSObject = async ({
  bucket,
  client,
  storageFilePath,
}: {
  bucket: string
  client: Storage
  storageFilePath: string
}): Promise<null | StoredObjectHead> => {
  try {
    const [metadata] = await client.bucket(bucket).file(storageFilePath).getMetadata()

    return {
      mimeType: metadata.contentType,
      objectVersion: metadata.generation === undefined ? undefined : String(metadata.generation),
      sizeInBytes: Number(metadata.size),
    }
  } catch (err) {
    if (isNotFound(err)) {
      return null
    }

    throw err
  }
}

export const getGCSObject = ({
  bucket,
  client,
  objectVersion,
  range,
  signal,
  storageFilePath,
}: {
  bucket: string
  client: Storage
  objectVersion?: string
  range: StoredObjectRange
  signal?: AbortSignal
  storageFilePath: string
}): Promise<StoredObjectRead> => {
  signal?.throwIfAborted()

  // A generation mismatch surfaces as an error while the stream reads, and is not mapped to `StoredFileChangedError`.
  const file = client
    .bucket(bucket)
    .file(storageFilePath, objectVersion ? { generation: Number(objectVersion) } : undefined)
  // `decompress: false` keeps offsets on the stored bytes, even for `Content-Encoding: gzip` objects.
  const readStream = file.createReadStream({
    decompress: false,
    end: range.endByte - 1,
    start: range.startByte,
  })
  // Destroys the stream on abort and removes its listener when the stream ends or errors.
  const nodeStream = signal ? addAbortSignal(signal, readStream) : readStream

  return Promise.resolve({
    objectVersion,
    // Node's web stream type is not the DOM `ReadableStream` type, but it is the same object.
    stream: Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>,
  })
}
