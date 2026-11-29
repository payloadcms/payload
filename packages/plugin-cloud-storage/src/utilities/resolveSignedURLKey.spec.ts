import { createClientUploadReceipt, getSafeFileName } from 'payload/internal'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveSignedURLKey } from './resolveSignedURLKey.js'

vi.mock('payload/internal', () => ({
  createClientUploadReceipt: vi.fn(() => 'receipt'),
  getSafeFileName: vi.fn(async ({ desiredFilename }) => desiredFilename),
}))

describe('resolveSignedURLKey', () => {
  const req = { payload: { collections: {} } } as never

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('should sign the plain sanitized filename after checking for collisions', async () => {
    vi.mocked(getSafeFileName).mockResolvedValueOnce('photo-1.png')

    const result = await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'uploads',
      filename: 'nested\\folder/photo.png',
      req,
    })

    expect(getSafeFileName).toHaveBeenCalledWith({
      collectionSlug: 'uploads',
      desiredFilename: 'photo.png',
      req,
    })
    expect(createClientUploadReceipt).toHaveBeenCalledWith({
      _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
      collectionSlug: 'uploads',
      filePrefix: 'media',
      filename: 'photo-1.png',
      req,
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
      req,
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
      req,
    })

    expect(createClientUploadReceipt).toHaveBeenCalledWith({
      _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
      collectionSlug: 'media',
      filePrefix: result.sanitizedDocPrefix,
      filename: 'photo-1.jpg',
      req,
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
      req,
    })

    expect(createClientUploadReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ adapterData: { providerUploadID: 'provider-1' } }),
    )
  })

  it('should check collisions within the prefix when filename is unique per prefix', async () => {
    const reqWithCompoundIndex = {
      payload: {
        collections: {
          media: { config: { upload: { filenameCompoundIndex: ['filename', 'prefix'] } } },
        },
      },
    } as never

    await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'media',
      docPrefix: 'site-b',
      filename: 'logo.png',
      req: reqWithCompoundIndex,
    })

    expect(getSafeFileName).toHaveBeenCalledWith({
      collectionSlug: 'media',
      desiredFilename: 'logo.png',
      prefix: 'media/site-b',
      req: reqWithCompoundIndex,
    })
  })

  it('should check collisions globally when filename is not unique per prefix', async () => {
    const reqWithoutCompoundIndex = {
      payload: {
        collections: {
          media: { config: { upload: {} } },
        },
      },
    } as never

    await resolveSignedURLKey({
      collectionPrefix: 'media',
      collectionSlug: 'media',
      docPrefix: 'site-b',
      filename: 'logo.png',
      req: reqWithoutCompoundIndex,
    })

    expect(getSafeFileName).toHaveBeenCalledWith({
      collectionSlug: 'media',
      desiredFilename: 'logo.png',
      prefix: undefined,
      req: reqWithoutCompoundIndex,
    })
  })
})
