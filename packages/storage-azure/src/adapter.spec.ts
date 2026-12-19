import type { CollectionConfig } from 'payload'

import { RestError } from '@azure/storage-blob'
import { Readable } from 'node:stream'
import { StoredFileChangedError } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { createAzureAdapter } from './adapter.js'
import { getAzureObject } from './storedObject.js'

const createAdapter = () =>
  createAzureAdapter({
    allowContainerCreate: false,
    baseURL: 'https://account.blob.core.windows.net',
    clientUploads: true,
    containerName: 'media',
    createContainerIfNotExists: vi.fn(),
    getStorageClient: vi.fn(),
  })

describe('Azure client uploads', () => {
  it.each([
    ['secure defaults', { upload: true }, false],
    ['explicit opt-out', { upload: { allowRestrictedFileTypes: true } }, true],
  ])('should use server uploads for %s', (_, collection, expected) => {
    const adapter = createAdapter()({
      collection: collection as unknown as CollectionConfig,
      prefix: '',
    })

    expect(adapter.uploadInstructions?.enabled).toBe(expected)
  })
})

it('should generate a public URL for the stored legacy prefix', () => {
  const collection: CollectionConfig = { slug: 'media', fields: [] }
  const adapter = createAdapter()({
    collection,
    prefix: 'uploads',
  })

  expect(
    adapter.generateURL!({ collection, data: {}, filename: 'file.png', prefix: 'legacy' }),
  ).toBe('https://account.blob.core.windows.net/media/legacy/file.png')
})

it('should ask Azure for the exact range, pinned to the version', async () => {
  const download = vi.fn(async () => ({
    etag: '"v1"',
    readableStreamBody: Readable.from([Buffer.from('ile')]),
  }))
  const getBlockBlobClient = vi.fn(() => ({ download }))

  const read = await getAzureObject({
    client: { getBlockBlobClient } as never,
    objectVersion: '"v1"',
    range: { endByte: 4, startByte: 1 },
    storageFilePath: 'media/file.txt',
  })

  expect(getBlockBlobClient).toHaveBeenCalledWith('media/file.txt')
  expect(download).toHaveBeenCalledWith(
    1,
    3,
    expect.objectContaining({ conditions: { ifMatch: '"v1"' } }),
  )
  expect(await new Response(read.stream).text()).toBe('ile')
})

it('should throw StoredFileChangedError when the version no longer matches', async () => {
  const download = vi.fn(async () => {
    throw new RestError('The condition specified using HTTP conditional header(s) is not met.', {
      statusCode: 412,
    })
  })

  await expect(
    getAzureObject({
      client: { getBlockBlobClient: () => ({ download }) } as never,
      objectVersion: '"v1"',
      range: { endByte: 4, startByte: 1 },
      storageFilePath: 'media/file.txt',
    }),
  ).rejects.toBeInstanceOf(StoredFileChangedError)
})
