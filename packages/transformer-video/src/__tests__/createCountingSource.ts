import type { FileSource } from 'payload'

const CHUNK_SIZE = 64 * 1024

/**
 * An in-memory `FileSource` that supports byte ranges, like a storage adapter does, and counts the
 * bytes that a reader pulls from it.
 */
export function createCountingSource({
  bytes,
  filename,
  mimeType,
}: {
  bytes: Uint8Array
  filename: string
  mimeType: string
}): { reads: { bytes: number; requests: number }; source: FileSource } {
  const reads = { bytes: 0, requests: 0 }

  const source: FileSource = {
    filename,
    mimeType,
    readFileBytes: ({ numberOfBytes, startByte }) => {
      const slice = bytes.slice(startByte, startByte + numberOfBytes)

      reads.bytes += slice.byteLength
      reads.requests += 1

      return Promise.resolve(slice)
    },
    sizeInBytes: bytes.byteLength,
    streamFile: ({ numberOfBytes, startByte = 0 } = {}) => {
      const endByte = Math.min(
        bytes.byteLength,
        numberOfBytes === undefined ? bytes.byteLength : startByte + numberOfBytes,
      )
      let position = startByte

      reads.requests += 1

      const stream = new ReadableStream<Uint8Array>({
        pull: (controller) => {
          if (position >= endByte) {
            controller.close()
            return
          }

          const chunk = bytes.slice(position, Math.min(endByte, position + CHUNK_SIZE))

          position += chunk.byteLength
          reads.bytes += chunk.byteLength

          controller.enqueue(chunk)
        },
      })

      return Promise.resolve(stream)
    },
  }

  return { reads, source }
}
