import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'
import type { StoredFileRole } from '../fileVersioning/types.js'
import type { FileSource } from '../transformers/types.js'
import type { StoredObjectRange, StoredObjectReader } from './types.js'

import { APIError } from '../../errors/APIError.js'
import {
  getUploadFileEntries,
  getUploadFileObject,
  withLegacyCloudUploadFileData,
} from '../fileVersioning/storedFiles.js'
import { resolveByteRange } from '../transformers/createFileSource.js'
import { getStoredObjectReader } from './getStoredObjectReader.js'

const changedError = (): APIError => new APIError('The stored file changed while it was read.', 409)

/**
 * A `FileSource` over one stored file of a saved upload: the main file, the original, or a size.
 * Each read makes one storage request for exactly the asked bytes. `null` when that role has no
 * stored object, or the object is gone. Throws when the collection has no reader.
 */
export async function createStoredFileSource({
  collection,
  doc,
  req,
  role,
}: {
  collection: SanitizedCollectionConfig
  doc: Record<string, unknown>
  req: PayloadRequest
  role: StoredFileRole
}): Promise<FileSource | null> {
  const reader = getStoredObjectReader({ collection })

  if (!reader) {
    throw new APIError(`No configured storage can read the files of "${collection.slug}".`, 500)
  }

  const stored = await withLegacyCloudUploadFileData({ collection, doc, req })
  const [entry] = getUploadFileEntries({ collection, doc: stored, req, roles: [role] })

  if (entry?.status !== 'stored') {
    return null
  }

  const head = await reader.headObject({ key: entry.key, req })

  if (!head) {
    return null
  }

  const fileObject = getUploadFileObject({ doc: stored, role })
  const { objectVersion, sizeInBytes } = head

  const openRange = async ({
    range,
    signal,
  }: {
    range: StoredObjectRange
    signal?: AbortSignal
  }): Promise<ReadableStream<Uint8Array>> =>
    readRange({ key: entry.key, objectVersion, range, reader, req, signal })

  return {
    filename: String(fileObject?.filename),
    mimeType:
      typeof fileObject?.mimeType === 'string'
        ? fileObject.mimeType
        : (head.mimeType ?? 'application/octet-stream'),
    readFileBytes: async ({ numberOfBytes, signal, startByte }) => {
      const range = resolveByteRange({ numberOfBytes, sizeInBytes, startByte })
      signal?.throwIfAborted()

      if (range.endByte === range.startByte) {
        return new Uint8Array(0)
      }

      const bytes = new Uint8Array(
        await new Response(await openRange({ range, signal })).arrayBuffer(),
      )
      signal?.throwIfAborted()

      if (bytes.length !== range.endByte - range.startByte) {
        throw changedError()
      }

      return bytes
    },
    sizeInBytes,
    streamFile: async ({ numberOfBytes, signal, startByte = 0 } = {}) => {
      const range = resolveByteRange({ numberOfBytes, sizeInBytes, startByte })
      signal?.throwIfAborted()

      const stream =
        range.endByte === range.startByte
          ? new ReadableStream<Uint8Array>({ start: (controller) => controller.close() })
          : await openRange({ range, signal })

      // Piping with a signal errors the stream and cancels the storage read when it aborts.
      return signal ? stream.pipeThrough(new TransformStream(), { signal }) : stream
    },
  }
}

const readRange = async ({
  key,
  objectVersion,
  range,
  reader,
  req,
  signal,
}: {
  key: string
  objectVersion?: string
  range: StoredObjectRange
  reader: StoredObjectReader
  req: PayloadRequest
  signal?: AbortSignal
}): Promise<ReadableStream<Uint8Array>> => {
  let read: Awaited<ReturnType<StoredObjectReader['getObject']>>

  try {
    read = await reader.getObject({ key, objectVersion, range, req, signal })
  } catch (error) {
    if (error instanceof Error && error.message === 'The stored file changed while it was read.') {
      throw changedError()
    }

    throw error
  }

  if (objectVersion && read.objectVersion && read.objectVersion !== objectVersion) {
    await read.stream.cancel().catch(() => {})
    throw changedError()
  }

  return read.stream
}
