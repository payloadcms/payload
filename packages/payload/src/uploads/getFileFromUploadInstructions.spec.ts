import type { PayloadRequest } from '../types/index.js'
import type { UploadInstructions } from './types.js'

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HEADER_PROBE_BYTE_LENGTH } from './getFileContentRequirement.js'
import {
  fetchFullClientUpload,
  getFileFromUploadInstructions,
} from './getFileFromUploadInstructions.js'

vi.mock('./clientUploadReceipt.js', () => ({
  verifyClientUploadReceipt: vi.fn(({ signedReceipt }: { signedReceipt: unknown }) => {
    if (typeof signedReceipt !== 'string') {
      throw new Error('Invalid upload reference.')
    }
    return JSON.parse(signedReceipt)
  }),
}))

// A minimal valid 1x1 transparent PNG, small enough that a header-only fetch gets all of it.
const MINIMAL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
  'base64',
)

// Local storage needs the whole file, so a video upload is downloaded by default.
const createReq = (
  handlers: Array<(...args: any[]) => any>,
  uploadConfigOverrides: Record<string, unknown> = { disableLocalStorage: false },
): PayloadRequest =>
  ({
    payload: {
      collections: {
        media: {
          config: {
            fields: [{ name: 'prefix', type: 'text' }],
            upload: {
              disableLocalStorage: true,
              handlers,
              uploadInstructions: { requiresUploadReceipt: true },
              ...uploadConfigOverrides,
            },
          },
        },
      },
      db: {
        findOne: vi.fn(async () => null),
      },
      config: {
        upload: {},
      },
      logger: {
        error: vi.fn(),
      },
    },
    headers: new Headers(),
  }) as unknown as PayloadRequest

const createUploadReferenceFile = (
  overrides: Partial<UploadInstructions['file']> = {},
): UploadInstructions['file'] => {
  const filename = overrides.filename ?? 'video.mp4'
  const uploadReference = overrides.uploadReference ?? {}
  const prefix = typeof uploadReference.prefix === 'string' ? uploadReference.prefix : ''
  const objectKey = 'upload-1'
  const storageFilePath = prefix
    ? `${prefix}/${objectKey}/${filename}`
    : `media/${objectKey}/${filename}`
  return {
    filename: 'video.mp4',
    mimeType: 'video/mp4',
    size: 18,
    ...overrides,
    uploadReference: {
      ...uploadReference,
      signedReceipt: JSON.stringify({
        _objectKey: objectKey,
        collectionSlug: 'media',
        filePrefix: prefix,
        filename,
        storageFilePath,
      }),
    },
  } as UploadInstructions['file']
}

describe('getFileFromUploadInstructions', () => {
  const tempFilesToClean: string[] = []

  afterEach(() => {
    for (const filePath of tempFilesToClean) {
      fs.rmSync(filePath, { force: true })
    }
    tempFilesToClean.length = 0
    vi.clearAllMocks()
  })

  it('streams the fetched file to a temp file instead of buffering it in memory', async () => {
    const response = new Response('some file contents', {
      headers: { 'Content-Type': 'video/mp4' },
      status: 200,
    })

    const arrayBufferTripwire = vi.fn(async () => {
      throw new Error('Unexpected whole-body buffering')
    })

    Object.defineProperty(response, 'arrayBuffer', {
      configurable: true,
      value: arrayBufferTripwire,
    })

    const handler = vi.fn(async () => response)

    const req = createReq([handler])
    const uploadReferenceFile = createUploadReferenceFile()

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: uploadReferenceFile,
      req,
    })

    expect(file.tempFilePath).toBeTruthy()
    tempFilesToClean.push(file.tempFilePath!)

    expect(file.data.length).toBe(0)
    expect(fs.readFileSync(file.tempFilePath!, 'utf8')).toBe('some file contents')
    expect(file.uploadReference).toEqual({
      _objectKey: 'upload-1',
      prefix: '',
      signedReceipt: expect.any(String),
    })
    expect(file.mimetype).toBe('video/mp4')
    expect(arrayBufferTripwire).not.toHaveBeenCalled()
  })

  it('writes the temp file under the configured tempFileDir', async () => {
    const customTempDir = path.join(os.tmpdir(), `payload-test-temp-dir-${Date.now()}`)
    const handler = vi.fn(async () => new Response('x', { status: 200 }))
    const req = createReq([handler])
    req.payload.config.upload = { tempFileDir: customTempDir }

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'x.bin',
        mimeType: 'application/octet-stream',
        size: 1,
      }),
      req,
    })

    tempFilesToClean.push(file.tempFilePath!)
    expect(path.dirname(file.tempFilePath!)).toBe(customTempDir)

    fs.rmSync(customTempDir, { force: true, recursive: true })
  })

  // `generateFileData` downloads the whole file only once `canTransform` accepts it.
  it('should use the MIME type of the full download when it fetches a deferred client upload', async () => {
    const handler = vi.fn(
      async () =>
        new Response('some file contents', { headers: { 'Content-Type': 'video/quicktime' } }),
    )
    const { filename, size, uploadReference } = createUploadReferenceFile()

    const file = await fetchFullClientUpload({
      collectionSlug: 'media',
      file: { name: filename, data: Buffer.alloc(0), mimetype: 'video/mp4', size, uploadReference },
      req: createReq([handler]),
    })
    tempFilesToClean.push(file.tempFilePath!)

    expect(file.mimetype).toBe('video/quicktime')
  })

  it('throws when no handler returns a response with a body', async () => {
    const handler = vi.fn(async () => new Response(null, { status: 204 }))
    const req = createReq([handler])

    await expect(
      getFileFromUploadInstructions({
        collectionSlug: 'media',
        file: createUploadReferenceFile(),
        req,
      }),
    ).rejects.toThrow()
  })

  it('should require receipts only when configured by the upload adapter', async () => {
    const customHandler = vi.fn(
      async () =>
        new Response(MINIMAL_PNG, {
          headers: { 'Content-Type': 'image/png' },
          status: 200,
        }),
    )
    const customReq = createReq([customHandler], {
      variants: [{ height: 100, name: 'preview', width: 100 }],
      mimeTypes: ['image/*'],
      uploadInstructions: undefined,
    })

    const customFile = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: {
        filename: 'reference.png',
        mimeType: 'image/png',
        size: MINIMAL_PNG.length,
        uploadReference: { prefix: '' },
      },
      req: customReq,
    })

    tempFilesToClean.push(customFile.tempFilePath!)
    expect(customHandler).toHaveBeenCalled()

    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler], {
      variants: [{ height: 100, name: 'preview', width: 100 }],
      mimeTypes: ['image/*'],
    })

    await expect(
      getFileFromUploadInstructions({
        collectionSlug: 'media',
        file: {
          filename: 'reference.png',
          mimeType: 'image/png',
          size: 18,
          uploadReference: { prefix: 'private' },
        },
        req,
      }),
    ).rejects.toThrow('Invalid upload reference.')

    expect(handler).not.toHaveBeenCalled()
    expect(req.payload.db.findOne).not.toHaveBeenCalled()

    vi.mocked(req.payload.db.findOne).mockResolvedValueOnce({ id: 'existing' })

    await expect(
      getFileFromUploadInstructions({
        collectionSlug: 'media',
        file: createUploadReferenceFile({
          filename: 'preview.png',
          mimeType: 'image/png',
          uploadReference: { prefix: 'private' },
        }),
        req,
      }),
    ).rejects.toThrow('Invalid upload reference.')

    expect(handler).not.toHaveBeenCalled()
    expect(req.payload.db.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          or: [
            { filename: { equals: 'preview.png' } },
            { 'original.filename': { equals: 'preview.png' } },
            { 'variants.preview.filename': { equals: 'preview.png' } },
          ],
        },
      }),
    )

    const overwriteReq = createReq([handler])
    vi.mocked(overwriteReq.payload.db.findOne).mockResolvedValueOnce({ id: 'existing' })
    const overwriteFile = createUploadReferenceFile()
    overwriteFile.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(overwriteFile.uploadReference.signedReceipt as string),
      allowOverwrite: true,
    })

    await expect(
      getFileFromUploadInstructions({
        collectionSlug: 'media',
        file: overwriteFile,
        req: overwriteReq,
      }),
    ).resolves.toMatchObject({ name: 'video.mp4' })

    expect(overwriteReq.payload.db.findOne).not.toHaveBeenCalled()
  })

  it.each([
    {
      filename: 'preview.png',
      label: 'prefix',
      uploadReference: { prefix: '../private' },
    },
    {
      filename: 'nested/preview.png',
      label: 'filename',
      uploadReference: { prefix: 'private' },
    },
  ])('rejects a non-canonical provider $label', async ({ filename, uploadReference }) => {
    const handler = vi.fn(async () => new Response('other file', { status: 200 }))
    const req = createReq([handler])

    await expect(
      getFileFromUploadInstructions({
        collectionSlug: 'media',
        file: createUploadReferenceFile({ filename, uploadReference }),
        req,
      }),
    ).rejects.toThrow('Invalid upload reference.')

    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects a receipt for a key other than the planned original', async () => {
    const handler = vi.fn(async () => new Response('x', { status: 206 }))
    const req = createReq([handler], {})
    const file = createUploadReferenceFile()
    file.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(file.uploadReference.signedReceipt as string),
      storageFilePath: 'media/video.mp4',
    })

    await expect(
      getFileFromUploadInstructions({ collectionSlug: 'media', file, req }),
    ).rejects.toThrow('Invalid upload reference.')
    expect(handler).not.toHaveBeenCalled()
  })

  it('should pass signed adapterData to the handler', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler])
    const file = createUploadReferenceFile()
    file.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(file.uploadReference.signedReceipt as string),
      adapterData: { providerUploadID: 'provider-1' },
    })

    const result = await getFileFromUploadInstructions({ collectionSlug: 'media', file, req })

    tempFilesToClean.push(result.tempFilePath!)
    expect(handler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        params: expect.objectContaining({
          uploadReference: expect.objectContaining({
            adapterData: { providerUploadID: 'provider-1' },
          }),
        }),
      }),
    )
  })

  it('should keep prefix and _objectKey from the receipt when adapterData contains them', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler])
    const file = createUploadReferenceFile()
    file.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(file.uploadReference.signedReceipt as string),
      adapterData: { _objectKey: 'other-upload', prefix: 'private' },
    })

    const result = await getFileFromUploadInstructions({ collectionSlug: 'media', file, req })

    tempFilesToClean.push(result.tempFilePath!)
    expect(result.uploadReference).toEqual({
      _objectKey: 'upload-1',
      adapterData: { _objectKey: 'other-upload', prefix: 'private' },
      prefix: '',
      signedReceipt: expect.any(String),
    })
  })

  it('should pass extra uploadReference fields to the handler as clientData when receipts are on', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler])
    const file = createUploadReferenceFile({
      uploadReference: { providerObjectID: 'object-1' },
    })

    const result = await getFileFromUploadInstructions({ collectionSlug: 'media', file, req })

    tempFilesToClean.push(result.tempFilePath!)
    expect(result.uploadReference).toEqual({
      _objectKey: 'upload-1',
      clientData: { providerObjectID: 'object-1' },
      prefix: '',
      signedReceipt: expect.any(String),
    })
  })

  it('should pass extra uploadReference fields to the handler as clientData when receipts are off', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler], { disableLocalStorage: false, uploadInstructions: undefined })

    const result = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: {
        filename: 'video.mp4',
        mimeType: 'video/mp4',
        size: 18,
        uploadReference: { prefix: '', providerObjectID: 'object-1' },
      },
      req,
    })

    tempFilesToClean.push(result.tempFilePath!)
    expect(result.uploadReference).toEqual({
      clientData: { providerObjectID: 'object-1' },
      prefix: '',
    })
  })

  it('should not copy reserved keys into clientData', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler])
    const file = createUploadReferenceFile({
      uploadReference: {
        adapterData: { providerUploadID: 'forged' },
        clientData: { nested: true },
        prefix: '',
        providerObjectID: 'object-1',
      },
    })
    file.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(file.uploadReference.signedReceipt as string),
      adapterData: { providerUploadID: 'provider-1' },
    })

    const result = await getFileFromUploadInstructions({ collectionSlug: 'media', file, req })

    tempFilesToClean.push(result.tempFilePath!)
    expect(result.uploadReference).toEqual({
      _objectKey: 'upload-1',
      adapterData: { providerUploadID: 'provider-1' },
      clientData: { providerObjectID: 'object-1' },
      prefix: '',
      signedReceipt: expect.any(String),
    })
  })

  it('should not add clientData or unset keys when there are no extra fields', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler], { disableLocalStorage: false, uploadInstructions: undefined })

    const result = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: {
        filename: 'video.mp4',
        mimeType: 'video/mp4',
        size: 18,
        uploadReference: { prefix: '' },
      },
      req,
    })

    tempFilesToClean.push(result.tempFilePath!)
    expect(result.uploadReference).toStrictEqual({ prefix: '' })
  })

  it('should verify a video in a collection with MIME types with a one-byte read', async () => {
    // Its type and content checks run later over byte ranges (see readClientUploadByRanges.ts).
    const handler = vi.fn(
      async () =>
        new Response(Buffer.alloc(1), {
          headers: { 'Content-Range': 'bytes 0-0/18' },
          status: 206,
        }),
    )
    const req = createReq([handler], { mimeTypes: ['video/*'] })

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile(),
      req,
    })

    expect(handler).toHaveBeenCalledOnce()
    expect((handler.mock.calls[0] as unknown as [PayloadRequest])[0].headers.get('range')).toBe(
      'bytes=0-0',
    )
    expect(file).toMatchObject({ data: Buffer.alloc(0), mimetype: 'video/mp4', size: 18 })
    expect(file.tempFilePath).toBeUndefined()
  })

  it('should download a PDF in a collection with MIME types in full', async () => {
    const handler = vi.fn(async () => new Response(Buffer.alloc(18), { status: 200 }))
    const req = createReq([handler], { mimeTypes: ['application/pdf'] })

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({ filename: 'document.pdf', mimeType: 'application/pdf' }),
      req,
    })

    tempFilesToClean.push(file.tempFilePath!)
    expect((handler.mock.calls[0] as unknown as [PayloadRequest])[0].headers.get('range')).toBe(
      null,
    )
    expect(file.tempFilePath).toBeTruthy()
  })

  it('should reject a receipt signed for the beta -original filename', async () => {
    const req = createReq([vi.fn()], {})
    const file = createUploadReferenceFile()
    file.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(file.uploadReference.signedReceipt as string),
      storageFilePath: 'media/upload-1/video-original.mp4',
    })

    await expect(
      getFileFromUploadInstructions({ collectionSlug: 'media', file, req }),
    ).rejects.toThrow('Invalid upload reference.')
  })

  it('should accept a receipt for the plain uploaded filename', async () => {
    const storedFilename = 'video.mp4'
    const handler = vi.fn(
      async () =>
        new Response(Buffer.alloc(18), { headers: { 'Content-Length': '18' }, status: 200 }),
    )
    const req = createReq([handler], {})
    const file = createUploadReferenceFile()
    file.uploadReference.signedReceipt = JSON.stringify({
      ...JSON.parse(file.uploadReference.signedReceipt as string),
      storageFilePath: `media/upload-1/${storedFilename}`,
    })

    await getFileFromUploadInstructions({ collectionSlug: 'media', file, req })

    expect(handler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        params: expect.objectContaining({ filename: storedFilename }),
      }),
    )
    expect(req.context?._payloadVerifiedProviderOriginal).toMatchObject({
      filename: storedFilename,
      key: `media/upload-1/${storedFilename}`,
    })
  })

  it.for([
    {
      name: 'filenameCompoundIndex includes prefix and the reference has a verified receipt',
      compound: ['filename', 'prefix'],
      ok: true,
      receipt: true,
    },
    {
      name: 'filenameCompoundIndex is not set and the reference has a verified receipt',
      compound: undefined,
      ok: false,
      receipt: true,
    },
    {
      name: 'filenameCompoundIndex includes prefix but the reference has no verified receipt',
      compound: ['filename', 'prefix'],
      ok: false,
      receipt: false,
    },
  ])(
    'should handle a filename that exists under another prefix when $name',
    async ({ compound, ok, receipt }) => {
      const handler = vi.fn(
        async () =>
          new Response(Buffer.alloc(18), { headers: { 'Content-Length': '18' }, status: 200 }),
      )
      const req = createReq([handler], {
        filenameCompoundIndex: compound,
        ...(receipt ? {} : { uploadInstructions: undefined }),
      })
      // Only a doc under media/site-a holds logo.png. A lookup scoped to another prefix finds
      // nothing, a global lookup or one scoped to media/site-a finds it.
      vi.mocked(req.payload.db.findOne).mockImplementation((async ({ where }: any) => {
        const prefixConstraint = where.and?.find((c: any) => c.prefix)
        const prefixEquals = prefixConstraint?.prefix?.equals
        return prefixEquals === undefined || prefixEquals === 'media/site-a' ? { id: 1 } : null
      }) as any)
      const file = createUploadReferenceFile({
        filename: 'logo.png',
        mimeType: 'image/png',
        uploadReference: { prefix: 'media/site-b' },
      })
      const result = getFileFromUploadInstructions({ collectionSlug: 'media', file, req })

      if (ok) {
        await expect(result).resolves.toBeDefined()
      } else {
        await expect(result).rejects.toThrow('Invalid upload reference.')
      }
    },
  )

  it.for([
    { name: 'no configured adjustments', data: undefined },
    // Whether a stage applies a saved crop is known only after planning, so generateFileData
    // decides that download.
    {
      name: 'a _transforms crop in the request body',
      data: { _transforms: { crop: { height: 1, width: 1, x: 0, y: 0 } } },
    },
  ])('fetches only a bounded header for an image with $name', async ({ data }) => {
    const handler = vi.fn(async (handlerReq: PayloadRequest) => {
      expect(handlerReq.headers.get('range')).toBe(`bytes=0-${HEADER_PROBE_BYTE_LENGTH - 1}`)
      return new Response(MINIMAL_PNG, {
        headers: {
          'Content-Range': `bytes 0-${MINIMAL_PNG.length - 1}/${MINIMAL_PNG.length}`,
          'Content-Type': 'image/png',
        },
        status: 206,
      })
    })

    const req = createReq([handler], {})
    req.data = data

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'photo.png',
        mimeType: 'image/png',
        size: MINIMAL_PNG.length,
      }),
      req,
    })

    expect(handler).toHaveBeenCalledTimes(1)
    expect(file.tempFilePath).toBeUndefined()
    expect(file.data.equals(MINIMAL_PNG)).toBe(true)
    expect(file.mimetype).toBe('image/png')
  })

  it('fetches the full file for an image with no configured adjustments when the request includes a crop edit', async () => {
    const handler = vi.fn(async (handlerReq: PayloadRequest) => {
      expect(handlerReq.headers.get('range')).toBeNull()
      return new Response(MINIMAL_PNG, { headers: { 'Content-Type': 'image/png' }, status: 200 })
    })

    const req = createReq([handler], {})
    req.query = { uploadEdits: { crop: { height: 10, unit: 'px', width: 10, x: 0, y: 0 } } }

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'photo.png',
        mimeType: 'image/png',
        size: MINIMAL_PNG.length,
      }),
      req,
    })

    expect(handler).toHaveBeenCalledTimes(1)
    expect(file.tempFilePath).toBeTruthy()
    tempFilesToClean.push(file.tempFilePath!)
    expect(file.data.length).toBe(0)
    expect(fs.readFileSync(file.tempFilePath!)).toEqual(MINIMAL_PNG)
  })

  // The header-only fetch when no owner makes variants for the type is covered by "fetches only
  // a bounded header for an image with no configured adjustments".
  it('fetches the whole file in one call for an image when a hook owner makes variants for its type', async () => {
    const ranges: (null | string)[] = []
    const handler = vi.fn(async (handlerReq: PayloadRequest) => {
      const range = handlerReq.headers.get('range')
      ranges.push(range)
      // The fixture fits in the header probe, so a ranged answer has the whole file too.
      return new Response(MINIMAL_PNG, {
        headers: range
          ? {
              'Content-Range': `bytes 0-${MINIMAL_PNG.length - 1}/${MINIMAL_PNG.length}`,
              'Content-Type': 'image/png',
            }
          : { 'Content-Type': 'image/png' },
        status: range ? 206 : 200,
      })
    })
    const req = createReq([handler], {
      variantOwners: [{ slug: 'blurhash', mimeTypes: ['image/png'], variantNames: ['blurhash'] }],
      variants: [{ name: 'blurhash' }],
    })
    req.payload.config.upload.transformers = [
      {
        slug: 'blurhash',
        mimeTypes: ['image/png'],
        transformVariant: () => Promise.resolve({ status: 'skip' }),
      },
    ]

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'photo.png',
        mimeType: 'image/png',
        size: MINIMAL_PNG.length,
      }),
      req,
    })

    if (file.tempFilePath) {
      tempFilesToClean.push(file.tempFilePath)
    }

    // No range header: one fetch of the whole file, not a header fetch and a download later.
    expect(ranges).toEqual([null])
    expect(file.tempFilePath).toBeTruthy()
  })

  it('stops reading once it has enough bytes to probe dimensions, even if the handler ignores the range hint', async () => {
    const prefix = Buffer.alloc(HEADER_PROBE_BYTE_LENGTH)
    MINIMAL_PNG.copy(prefix)

    let cancelled = false
    let hasReadPastBoundary = false
    let servedPrefix = false

    const stream = new ReadableStream(
      {
        cancel() {
          cancelled = true
        },
        pull(controller) {
          if (!servedPrefix) {
            servedPrefix = true
            controller.enqueue(prefix)
            return
          }

          hasReadPastBoundary = true
          controller.error(new Error('Read past header boundary'))
        },
      },
      { highWaterMark: 0 },
    )

    const handler = vi.fn(
      async () =>
        new Response(stream, {
          headers: {
            'Content-Length': String(HEADER_PROBE_BYTE_LENGTH * 4),
            'Content-Type': 'image/png',
          },
          status: 200,
        }),
    )
    const req = createReq([handler], {})

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'header-boundary-tripwire.png',
        mimeType: 'image/png',
        size: HEADER_PROBE_BYTE_LENGTH * 4,
      }),
      req,
    })

    expect(file.tempFilePath).toBeUndefined()
    expect(file.data.length).toBe(HEADER_PROBE_BYTE_LENGTH)
    expect(cancelled).toBe(true)
    expect(hasReadPastBoundary).toBe(false)
  })

  it('preserves native Request accessors like signal on the request passed to a range-scoped handler', async () => {
    const abortController = new AbortController()
    const baseRequest = new Request('http://localhost/api/media', {
      signal: abortController.signal,
    })

    let observedSignal: AbortSignal | null | undefined

    const handler = vi.fn(async (handlerReq: PayloadRequest) => {
      observedSignal = handlerReq.signal
      return new Response(MINIMAL_PNG, {
        headers: {
          'Content-Range': `bytes 0-${MINIMAL_PNG.length - 1}/${MINIMAL_PNG.length}`,
          'Content-Type': 'image/png',
        },
        status: 206,
      })
    })

    const req = Object.assign(baseRequest, {
      payload: {
        collections: {
          media: {
            config: {
              upload: {
                disableLocalStorage: true,
                handlers: [handler],
              },
            },
          },
        },
        db: {
          findOne: vi.fn(async () => null),
        },
        config: {
          upload: {},
        },
        logger: {
          error: vi.fn(),
        },
      },
    }) as unknown as PayloadRequest

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'photo.png',
        mimeType: 'image/png',
        size: MINIMAL_PNG.length,
      }),
      req,
    })

    // req.signal is the Request's own internal signal, which follows the one passed into the
    // constructor rather than being the same object - reading it without throwing, and it
    // reflecting an abort, is what proves the accessor still works on the scoped request.
    expect(observedSignal).toBeInstanceOf(AbortSignal)
    expect(observedSignal?.aborted).toBe(false)
    abortController.abort()
    expect(observedSignal?.aborted).toBe(true)
    expect(file.data.equals(MINIMAL_PNG)).toBe(true)
  })

  it('removes the partial temp file if the response stream fails partway through', async () => {
    const customTempDir = path.join(os.tmpdir(), `payload-test-stream-failure-${randomUUID()}`)
    const streamError = new Error('stream boom')

    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]))
        controller.error(streamError)
      },
    })

    const handler = vi.fn(
      async () => new Response(stream, { headers: { 'Content-Type': 'video/mp4' }, status: 200 }),
    )

    const req = createReq([handler])
    req.payload.config.upload = { tempFileDir: customTempDir }

    await expect(
      getFileFromUploadInstructions({
        collectionSlug: 'media',
        file: createUploadReferenceFile(),
        req,
      }),
    ).rejects.toThrow('stream boom')

    const filesLeftBehind = await fs.promises.readdir(customTempDir).catch(() => [])
    expect(filesLeftBehind).toEqual([])

    await fs.promises.rm(customTempDir, { force: true, recursive: true })
  })

  it('falls back to a full fetch when the header is not enough to determine image dimensions', async () => {
    const garbage = Buffer.from('not a real image')
    const fullImageStandIn = 'full-image-bytes-stand-in'
    const expectedSize = Buffer.byteLength(fullImageStandIn)
    let callCount = 0

    const handler = vi.fn(async (handlerReq: PayloadRequest) => {
      callCount += 1
      if (handlerReq.headers.get('range')) {
        return new Response(garbage, {
          headers: {
            'Content-Range': `bytes 0-${garbage.length - 1}/${expectedSize}`,
            'Content-Type': 'image/png',
          },
          status: 206,
        })
      }
      return new Response(fullImageStandIn, {
        headers: { 'Content-Type': 'image/png' },
        status: 200,
      })
    })

    const req = createReq([handler], {})

    const file = await getFileFromUploadInstructions({
      collectionSlug: 'media',
      file: createUploadReferenceFile({
        filename: 'photo.png',
        mimeType: 'image/png',
        size: expectedSize,
      }),
      req,
    })

    expect(callCount).toBe(2)
    expect(file.tempFilePath).toBeTruthy()
    tempFilesToClean.push(file.tempFilePath!)
    expect(fs.readFileSync(file.tempFilePath!, 'utf8')).toBe(fullImageStandIn)
  })
})
