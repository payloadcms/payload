/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import type { ContainerClient } from '@azure/storage-blob'
import type { CollectionSlug, Payload } from 'payload'

import { BlobServiceClient } from '@azure/storage-blob'
import { readFile } from 'node:fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import { copyAzureFile } from '../../packages/storage-azure/src/copyFile.js'
import { getStoredUploadKeys } from '../__helpers/int/storedUploadKeys.js'
import { test } from '../__helpers/int/vitest.js'
import { runStoredFileSourceTests } from '../__helpers/shared/storedFileSourceTests.js'
import { runTransformReadsRealSourceTest } from '../__helpers/shared/transformSourceTests.js'
import {
  mediaSlug,
  mediaWithAlwaysInsertFieldsSlug,
  mediaWithPrefixSlug,
  prefix,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

test.suite('@payloadcms/storage-azure', { config: './config.ts', resetBetweenTests: false }, () => {
  let TEST_CONTAINER: string
  let client: ContainerClient

  const clearContainer = async () => {
    for await (const blob of client.listBlobsFlat()) {
      await client.deleteBlob(blob.name)
    }
  }

  test.beforeAll(async () => {
    TEST_CONTAINER = process.env.AZURE_STORAGE_CONTAINER_NAME!

    const blobServiceClient = BlobServiceClient.fromConnectionString(
      process.env.AZURE_STORAGE_CONNECTION_STRING!,
    )
    client = blobServiceClient.getContainerClient(TEST_CONTAINER)

    await client.createIfNotExists()
    await clearContainer()
  }, 90000)

  test.afterEach(async () => {
    await clearContainer()
  })

  test('preserves mime type when uploaded via rest endpoint', async ({ restClient }) => {
    const fileBuffer = await readFile(`${dirname}/../uploads/image.png`)

    const data = new FormData()
    data.append('file', new Blob([fileBuffer], { type: 'image/png' }), 'image2.png')
    const newMedia: { doc: { url: string } } = await (
      await restClient.POST('/media', {
        body: data,
      })
    ).json()
    const response = await restClient.GET(newMedia.doc.url.replace(/^\/api/, '') as `/${string}`)
    expect(response.headers.get('content-type')).toEqual('image/png')
  })

  test('should copy a private blob without replacing an existing destination', async () => {
    const source = client.getBlockBlobClient('copy-source.txt')
    const destination = client.getBlockBlobClient('copy-destination.txt')
    await source.uploadData(Buffer.from('copy source'), {
      blobHTTPHeaders: { blobContentType: 'text/plain' },
      metadata: { owner: 'payload' },
      tags: { role: 'original' },
    })

    await copyAzureFile({ client, from: source.name, to: destination.name })

    expect((await destination.getProperties()).contentType).toBe('text/plain')
    expect((await destination.getProperties()).metadata).toEqual({ owner: 'payload' })
    expect((await destination.getTags()).tags).toEqual({ role: 'original' })
    expect((await source.getProperties()).contentLength).toBe(11)
    await expect(
      copyAzureFile({ client, from: source.name, to: destination.name }),
    ).rejects.toThrow()
    expect((await destination.getProperties()).contentLength).toBe(11)
  })

  test('can upload', async ({ payload }) => {
    const upload = await payload.create({
      collection: mediaSlug,
      data: {},
      filePath: path.resolve(dirname, '../uploads/image.png'),
      overrideAccess: true,
    })

    expect(upload.id).toBeTruthy()
    await verifyUploads({ payload }, { collectionSlug: mediaSlug, uploadId: upload.id })
    expect(upload.url).toEqual(`/api/${mediaSlug}/file/${String(upload.filename)}`)
  })

  test('can upload with prefix', async ({ payload }) => {
    const upload = await payload.create({
      collection: mediaWithPrefixSlug,
      data: {},
      filePath: path.resolve(dirname, '../uploads/image.png'),
      overrideAccess: true,
    })

    expect(upload.id).toBeTruthy()
    await verifyUploads(
      { payload },
      {
        collectionSlug: mediaWithPrefixSlug,
        prefix,
        uploadId: upload.id,
      },
    )
    expect(upload.url).toEqual(
      `/api/${mediaWithPrefixSlug}/file/${String(upload.filename)}?prefix=${prefix}`,
    )
  })

  test('returns 404 for non-existing file', async ({ restClient }) => {
    const response = await restClient.GET(`/${mediaSlug}/file/nonexistent.png`)
    expect(response.status).toBe(404)
  })

  test('has prefix field by default even when plugin is disabled', async ({ payload }) => {
    // This collection uses an azureStorage plugin with enabled: false.
    // The upload uses local storage, but the prefix field still exists.
    const upload = await payload.create({
      collection: mediaWithAlwaysInsertFieldsSlug,
      data: {
        prefix: 'test',
      },
      filePath: path.resolve(dirname, '../uploads/image.png'),
      overrideAccess: true,
    })

    expect(upload.id).toBeTruthy()
    expect(upload.prefix).toBe('test')
  })

  async function verifyUploads(
    { payload }: { payload: Payload },
    {
      collectionSlug,
      prefix = '',
      uploadId,
    }: {
      collectionSlug: CollectionSlug
      prefix?: string
      uploadId: number | string
    },
  ) {
    const uploadData = (await payload.db.findOne({
      collection: collectionSlug,
      where: { id: { equals: uploadId } },
    })) as unknown as {
      filename: string
      original?: { filename?: string }
      variants: Record<string, { filename: string }>
    }
    const fileKeys = getStoredUploadKeys({ collectionSlug, doc: uploadData, payload })
    const filenames = [
      uploadData.filename,
      uploadData.original?.filename,
      ...Object.values(uploadData.variants || {}).map(({ filename }) => filename),
    ].filter((filename): filename is string => Boolean(filename))

    expect(fileKeys.length).toBeGreaterThan(0)
    for (const filename of filenames) {
      expect(fileKeys.some((key) => path.basename(key) === filename)).toBe(true)
    }

    for (const key of fileKeys) {
      if (prefix) {
        expect(key.startsWith(`${prefix}/`)).toBe(true)
      }
      const blobClient = client.getBlobClient(key)
      try {
        const props = await blobClient.getProperties()
        expect(props).toBeDefined()
        expect(props.contentLength).toBeGreaterThan(0)
      } catch (error) {
        console.error('Error verifying uploads:', key, error)
        throw error
      }
    }
  }

  runStoredFileSourceTests({ collection: mediaWithPrefixSlug })

  runTransformReadsRealSourceTest({ collection: mediaWithPrefixSlug })
})
