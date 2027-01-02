import { createClientUploadReceipt, getSafeFileName } from 'payload/internal'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveSignedURLKey } from './resolveSignedURLKey.js'

vi.mock('payload/internal', () => ({
  createClientUploadReceipt: vi.fn(() => 'receipt'),
  getSafeFileName: vi.fn(async ({ desiredFilename }) => desiredFilename),
}))

describe('resolveSignedURLKey', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should sign the plain sanitized filename after checking for collisions', async () => {
    vi.mocked(getSafeFileName).mockResolvedValueOnce('photo-1.png')

    const result = await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'uploads',
      filename: 'nested\\folder/photo.png',
      req: {} as never,
    })

    expect(getSafeFileName).toHaveBeenCalledWith({
      collectionSlug: 'uploads',
      desiredFilename: 'photo.png',
      req: {},
    })
    expect(createClientUploadReceipt).toHaveBeenCalledWith({
      _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
      collectionSlug: 'uploads',
      filePrefix: 'media',
      filename: 'photo-1.png',
      req: {},
      storageFilePath: expect.stringMatching(/^media\/[0-9a-f-]+\/photo-1\.png$/),
    })
    expect(result).toEqual({
      sanitizedDocPrefix: 'media',
      sanitizedFilename: 'photo-1.png',
      storageFilePath: expect.stringMatching(/^media\/[0-9a-f-]+\/photo-1\.png$/),
      uploadReference: {
        _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
        prefix: 'media',
        signedReceipt: 'receipt',
      },
    })
  })

  it('should use the filename from one collision lookup', async () => {
    vi.mocked(getSafeFileName).mockResolvedValueOnce('photo-3.png')

    const result = await resolveSignedURLKey({
      collectionSlug: 'uploads',
      filename: 'photo.png',
      req: {} as never,
    })

    expect(getSafeFileName).toHaveBeenCalledTimes(1)
    expect(result.sanitizedFilename).toBe('photo-3.png')
  })

  it('should mint the receipt for a key contained by the collection prefix', async () => {
    vi.mocked(getSafeFileName).mockResolvedValueOnce('photo-1.jpg')

    const result = await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'media',
      docPrefix: 'media-archive',
      filename: 'photo.jpg',
      req: {} as never,
    })

    expect(createClientUploadReceipt).toHaveBeenCalledWith({
      _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
      collectionSlug: 'media',
      filePrefix: result.sanitizedDocPrefix,
      filename: 'photo-1.jpg',
      req: {},
      storageFilePath: result.storageFilePath,
    })
    expect(result).toEqual({
      sanitizedDocPrefix: 'media/media-archive',
      sanitizedFilename: 'photo-1.jpg',
      storageFilePath: expect.stringMatching(/^media\/media-archive\/[0-9a-f-]+\/photo-1\.jpg$/),
      uploadReference: {
        _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
        prefix: 'media/media-archive',
        signedReceipt: 'receipt',
      },
    })
  })

  it('should sign adapterData into the receipt', async () => {
    await resolveSignedURLKey({
      adapterData: { providerUploadID: 'provider-1' },
      collectionSlug: 'media',
      filename: 'photo.jpg',
      req: {} as never,
    })

    expect(createClientUploadReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ adapterData: { providerUploadID: 'provider-1' } }),
    )
  })

  it('should scope the filename lookup to the signed prefix when filenames are unique per prefix', async () => {
    const req = {
      payload: {
        collections: {
          uploads: {
            config: {
              upload: { filenameCompoundIndex: ['filename', 'prefix'] },
            },
          },
        },
      },
    }

    const result = await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'uploads',
      docPrefix: 'media/site-b',
      filename: 'logo.png',
      req: req as never,
    })

    expect(vi.mocked(getSafeFileName).mock.calls[0][0].prefix).toBe('media/site-b')
    expect(result.sanitizedDocPrefix).toBe('media/site-b')
    expect(result.sanitizedFilename).toBe('logo.png')
    expect(result.uploadReference.prefix).toBe('media/site-b')
  })

  it('should keep the filename lookup global without a compound prefix index', async () => {
    const req = {
      payload: {
        collections: {
          uploads: {
            config: {
              upload: {},
            },
          },
        },
      },
    }

    const result = await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'uploads',
      docPrefix: 'media/site-b',
      filename: 'logo.png',
      req: req as never,
    })

    expect(vi.mocked(getSafeFileName).mock.calls[0][0].prefix).toBeUndefined()
    expect(result.sanitizedDocPrefix).toBe('media/site-b')
  })
})
