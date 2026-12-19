import type { StoredObjectHead, StoredObjectRange, StoredObjectRead } from 'payload'

import { BlobNotFoundError, head } from '@vercel/blob'

import { buildBlobUrl } from './generateURL.js'

export const headBlobObject = async ({
  baseUrl,
  storageFilePath,
  token,
}: {
  baseUrl: string
  storageFilePath: string
  token: string
}): Promise<null | StoredObjectHead> => {
  try {
    const blob = await head(buildBlobUrl(baseUrl, storageFilePath), { token })

    return {
      mimeType: blob.contentType,
      objectVersion: new Date(blob.uploadedAt).toISOString(),
      sizeInBytes: blob.size,
    }
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return null
    }

    throw err
  }
}

/**
 * Keeps bytes `startByte` up to (not including) `endByte` of a full-body stream, then cancels
 * the upstream body so the download stops.
 */
const sliceStream = ({
  body,
  range,
}: {
  body: ReadableStream<Uint8Array>
  range: StoredObjectRange
}): ReadableStream<Uint8Array> => {
  const reader = body.getReader()
  let position = 0

  return new ReadableStream<Uint8Array>({
    cancel: (reason) => reader.cancel(reason),
    pull: async (controller) => {
      while (true) {
        if (position >= range.endByte) {
          controller.close()
          await reader.cancel().catch(() => {})
          return
        }

        const { done, value } = await reader.read()

        if (done) {
          controller.close()
          return
        }

        const chunkStart = position
        position += value.byteLength

        const from = Math.max(range.startByte - chunkStart, 0)
        const to = Math.min(range.endByte - chunkStart, value.byteLength)

        if (to > from) {
          controller.enqueue(value.subarray(from, to))
          return
        }
      }
    },
  })
}

export const getBlobObject = async ({
  baseUrl,
  objectVersion,
  range,
  signal,
  storageFilePath,
}: {
  baseUrl: string
  objectVersion?: string
  range: StoredObjectRange
  signal?: AbortSignal
  storageFilePath: string
}): Promise<StoredObjectRead> => {
  const url = buildBlobUrl(baseUrl, storageFilePath)
  const response = await fetch(objectVersion ? `${url}?${objectVersion}` : url, {
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Range: `bytes=${range.startByte}-${range.endByte - 1}`,
    },
    signal,
  })

  if ((response.status !== 206 && response.status !== 200) || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw new Error(`Vercel Blob did not return the range for ${storageFilePath}`)
  }

  // A server (and the local emulator) may ignore `Range` and send the whole file with a 200.
  // Cut the range out of that body ourselves.
  if (response.status === 200) {
    return { objectVersion, stream: sliceStream({ body: response.body, range }) }
  }

  return { objectVersion, stream: response.body }
}
