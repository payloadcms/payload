import type { CollectionConfig } from 'payload'

import { AbortError } from '@azure/abort-controller'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@payloadcms/plugin-cloud-storage/utilities', () => ({
  buildStoragePathData: vi.fn(() => ({ storageFilePath: 'image.png' })),
  getFilePrefix: vi.fn().mockResolvedValue(''),
}))

import { getFile } from './getFile.js'

const etag = '"0x8DC0000000000000"'

// Mimics the Azure SDK: aborting the download destroys the body stream with an AbortError.
const createClient = ({ nodeStream = true }: { nodeStream?: boolean } = {}) => {
  const stream = new PassThrough()
  if (!nodeStream) {
    // Fails the adapter's Node stream check, so getFile returns 500 without streaming the body.
    Object.assign(stream, { pipe: undefined })
  }
  const download = vi.fn(
    (
      _offset: number,
      _count: number | undefined,
      { abortSignal }: { abortSignal: AbortSignal },
    ) => {
      abortSignal.addEventListener('abort', () => {
        stream.destroy(new AbortError('The operation was aborted.'))
      })
      return Promise.resolve({ readableStreamBody: stream })
    },
  )
  const client = {
    getBlockBlobClient: () => ({
      download,
      getProperties: () => Promise.resolve({ contentLength: 4, contentType: 'image/png', etag }),
    }),
  }

  return { client, download, stream }
}

const createReq = (headers?: HeadersInit) => {
  const logger = { error: vi.fn() }
  return { logger, req: { headers: new Headers(headers), payload: { logger } } as never }
}

// Lets a pending 'error' event on the stream fire before asserting.
const flush = () => new Promise((resolve) => setImmediate(resolve))

describe('storage-azure getFile', () => {
  it('should return 304 without downloading when if-none-match matches the ETag', async () => {
    const { client, download } = createClient()
    const { req } = createReq({ 'if-none-match': etag })

    const response = await getFile({
      client: client as never,
      collection: { slug: 'media', upload: {} } as CollectionConfig,
      filename: 'image.png',
      req,
    })
    await flush()

    expect(response.status).toBe(304)
    expect(download).not.toHaveBeenCalled()
  })

  it('should handle the abort error when the downloaded body is not streamed (regression)', async () => {
    const { client, stream } = createClient({ nodeStream: false })
    const { logger, req } = createReq()

    const response = await getFile({
      client: client as never,
      collection: { slug: 'media', upload: {} } as CollectionConfig,
      filename: 'image.png',
      req,
    })
    await flush()

    expect(response.status).toBe(500)
    expect(stream.destroyed).toBe(true)
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(AbortError) }),
    )
  })
})
