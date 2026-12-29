import type {
  DeleteObjectCommandInput,
  DeleteObjectCommandOutput,
  PutObjectCommand,
  PutObjectCommandOutput,
} from '@aws-sdk/client-s3'
import type { Payload } from 'payload'

import { S3 } from '@aws-sdk/client-s3'
import fs from 'fs'
import path from 'path'
import { FileUploadError } from 'payload'
import { fileURLToPath } from 'url'
import { promisify } from 'util'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'

import { getBeforeChangeHook } from '../../packages/payload-cloud/src/hooks/beforeChange.js'
import * as storage from '../../packages/payload-cloud/src/utilities/getStorageClient.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { createStreamableFile } from '../uploads/createStreamableFile.js'

const stat = promisify(fs.stat)

let restClient: NextRESTClient
let payload: Payload

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('@payloadcms/payload--cloud', () => {
  beforeAll(async () => {
    ;({ payload, restClient } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  // Exercise the real upload hook and SDK without enabling Cloud for the other tests.
  function setupCloudUpload({ slug = 'documents' }: { slug?: 'documents' | 'media' } = {}) {
    const collection = payload.collections[slug].config
    const { beforeChange } = collection.hooks
    const storageClient = new S3({ region: 'us-east-1' })
    // Narrow the SDK methods to their promise overloads.
    const client: {
      deleteObject(input: DeleteObjectCommandInput): Promise<DeleteObjectCommandOutput>
      send(command: PutObjectCommand): Promise<PutObjectCommandOutput>
    } = storageClient
    const deleteObject = vi.spyOn(client, 'deleteObject').mockResolvedValue({ $metadata: {} })
    const send = vi.spyOn(client, 'send').mockResolvedValue({ $metadata: {}, ETag: 'etag' })
    const getClient = vi.spyOn(storage, 'getStorageClient').mockResolvedValue({
      identityID: 'test',
      storageClient,
    })
    vi.stubEnv('PAYLOAD_CLOUD_BUCKET', 'test-bucket')
    collection.hooks.beforeChange = [...beforeChange, getBeforeChangeHook({ collection })]

    onTestFinished(() => {
      collection.hooks.beforeChange = beforeChange
      getClient.mockRestore()
      vi.unstubAllEnvs()
      storageClient.destroy()
    })

    const create = () =>
      payload.create({
        collection: 'documents',
        data: {},
        file: {
          name: 'cloud-upload.txt',
          data: Buffer.from('test'),
          mimetype: 'text/plain',
          size: 4,
        },
        overrideAccess: true,
      })

    const createMedia = (overwriteExistingFiles = false) =>
      payload.create({
        collection: 'media',
        data: {},
        filePath: path.join(dirname, 'image.png'),
        overrideAccess: true,
        overwriteExistingFiles,
      })

    return { create, createMedia, deleteObject, getClient, send }
  }

  it('should upload a buffered file only once and skip metadata-only updates', async () => {
    const { create, getClient, send } = setupCloudUpload()
    const doc = await create()
    try {
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0]?.[0]).toMatchObject({
        input: { Key: expect.stringContaining(`/documents/${doc.filename}`) },
      })
      getClient.mockClear()
      await payload.update({
        collection: 'documents',
        id: doc.id,
        data: { title: 'Updated' },
        overrideAccess: true,
      })
      expect(getClient).not.toHaveBeenCalled()
    } finally {
      await payload.delete({ collection: 'documents', id: doc.id, overrideAccess: true })
    }
  })

  it('should reject the create without saving a document when storage fails', async () => {
    const { create, send } = setupCloudUpload()
    send.mockRejectedValue(new Error('Storage unavailable'))
    await expect(create()).rejects.toBeInstanceOf(FileUploadError)
    expect(send).toHaveBeenCalledTimes(1)
    const { totalDocs } = await payload.count({ collection: 'documents', overrideAccess: true })
    expect(totalDocs).toBe(0)
  })

  it('should log each failed upload with its key in rejection order', async () => {
    const { createMedia, deleteObject, send } = setupCloudUpload({ slug: 'media' })
    deleteObject.mockRejectedValueOnce(new Error('Cleanup failed'))
    const logError = vi.spyOn(payload.logger, 'error')
    onTestFinished(() => {
      logError.mockRestore()
    })
    const firstFailure = new Error('First failure')
    const laterFailure = new Error('Later failure')

    send
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => setImmediate(resolve))
        throw laterFailure
      })
      .mockRejectedValueOnce(firstFailure)
      .mockResolvedValueOnce({ $metadata: {}, VersionId: 'uploaded-version' })

    await expect(createMedia()).rejects.toBeInstanceOf(FileUploadError)
    expect(deleteObject).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenNthCalledWith(1, {
      err: firstFailure,
      key: send.mock.calls[1]?.[0].input.Key,
      msg: 'Upload failed',
    })
    expect(logError).toHaveBeenNthCalledWith(2, {
      err: laterFailure,
      key: send.mock.calls[0]?.[0].input.Key,
      msg: 'Upload failed',
    })
    expect(logError).toHaveBeenCalledTimes(3) // Two uploads and one failed cleanup.
  })

  it('should roll back only new versions when a same-name replacement fails', async () => {
    const { createMedia, deleteObject, send } = setupCloudUpload({ slug: 'media' })
    const upload = payload.collections.media.config.upload
    const previous = upload.disableLocalStorage
    upload.disableLocalStorage = true
    onTestFinished(() => {
      upload.disableLocalStorage = previous
    })

    send.mockResolvedValue({ $metadata: {}, VersionId: 'original' })
    const doc = await createMedia(true)
    try {
      expect(deleteObject).not.toHaveBeenCalled()
      const key = send.mock.calls[0]?.[0].input.Key
      send.mockClear()
      send
        .mockResolvedValueOnce({ $metadata: { attempts: 2 }, VersionId: 'replacement' })
        .mockRejectedValueOnce(new Error('Variant failed'))
        .mockResolvedValueOnce({ $metadata: {}, VersionId: 'other-version' })

      await expect(
        payload.update({
          collection: 'media',
          id: doc.id,
          data: { alt: 'replacement' },
          filePath: path.join(dirname, 'image.png'),
          overrideAccess: true,
          overwriteExistingFiles: true,
        }),
      ).rejects.toBeInstanceOf(FileUploadError)
      expect(send).toHaveBeenCalledTimes(3)
      expect(send.mock.calls[0]?.[0].input.Key).toBe(key)
      expect(deleteObject).toHaveBeenCalledTimes(2)
      expect(deleteObject).toHaveBeenCalledWith({
        Bucket: 'test-bucket',
        Key: key,
        VersionId: 'replacement',
      })
      expect(deleteObject).toHaveBeenCalledWith({
        Bucket: 'test-bucket',
        Key: send.mock.calls[2]?.[0].input.Key,
        VersionId: 'other-version',
      })
      const saved = await payload.findByID({
        collection: 'media',
        id: doc.id,
        overrideAccess: true,
      })
      expect(saved.alt).toBe(doc.alt)
    } finally {
      await payload.delete({ collection: 'media', id: doc.id, overrideAccess: true })
    }
  })

  it('should clean up only the versions uploaded by a failed create', async () => {
    const { createMedia, deleteObject, send } = setupCloudUpload({ slug: 'media' })
    send
      .mockRejectedValueOnce(new Error('Upload failed'))
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => setImmediate(resolve))
        return { $metadata: {}, VersionId: 'first-version' }
      })
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => setImmediate(resolve))
        return { $metadata: {}, VersionId: 'second-version' }
      })
    deleteObject.mockRejectedValueOnce(new Error('Cleanup failed'))

    await expect(createMedia()).rejects.toBeInstanceOf(FileUploadError)
    expect(send).toHaveBeenCalledTimes(3)
    expect(deleteObject).toHaveBeenCalledTimes(2)
    for (const [command] of send.mock.calls) {
      expect(command.input).not.toHaveProperty('IfMatch')
      expect(command.input).not.toHaveProperty('IfNoneMatch')
    }
    expect(deleteObject).toHaveBeenCalledWith({
      Bucket: 'test-bucket',
      Key: send.mock.calls[1]?.[0].input.Key,
      VersionId: 'first-version',
    })
    expect(deleteObject).toHaveBeenCalledWith({
      Bucket: 'test-bucket',
      Key: send.mock.calls[2]?.[0].input.Key,
      VersionId: 'second-version',
    })
    expect((await payload.count({ collection: 'media', overrideAccess: true })).totalDocs).toBe(0)
  })

  it('should not clean up uploads without a unique version after a failed create', async () => {
    const { createMedia, deleteObject, send } = setupCloudUpload({ slug: 'media' })
    send
      .mockRejectedValueOnce(new Error('Upload failed'))
      .mockResolvedValueOnce({ $metadata: {}, ETag: 'unversioned-etag' })
      .mockResolvedValueOnce({ $metadata: {}, ETag: 'suspended-etag', VersionId: 'null' })

    await expect(createMedia()).rejects.toBeInstanceOf(FileUploadError)
    expect(send).toHaveBeenCalledTimes(3)
    expect(deleteObject).not.toHaveBeenCalled()
  })

  describe('tests', () => {
    it('should not throw file MIME type error when useTempFiles is true', async () => {
      const formData = new FormData()
      const filePath = path.join(dirname, './image.png')
      const { file, handle } = await createStreamableFile(filePath)
      formData.append('file', file)

      const response = await restClient.POST(`/media`, {
        body: formData,
        file,
      })

      await handle.close()

      expect(response.status).toBe(201)
    })

    it.each([
      { fileType: 'text', fileName: 'test-document.txt' },
      { fileType: 'PDF', fileName: 'test-pdf.pdf' },
      { fileType: 'audio', fileName: 'audio.mp3' },
    ])(
      'should save $fileType files with correct file size when useTempFiles is true',
      async ({ fileName }) => {
        const formData = new FormData()
        const filePath = path.join(dirname, `./${fileName}`)
        const originalStats = await stat(filePath)
        const { file, handle } = await createStreamableFile(filePath)
        formData.append('file', file)

        const response = await restClient.POST(`/documents`, {
          body: formData,
          file,
        })

        const { doc } = await response.json()

        await handle.close()

        expect(response.status).toBe(201)
        expect(doc.filename).toBeDefined()

        // Verify the file was saved with the correct size
        const savedFilePath = path.join(dirname, './documents', doc.filename)
        const savedStats = await stat(savedFilePath)

        // The saved file should have the same size as the original file
        expect(savedStats.size).toBe(originalStats.size)
        expect(savedStats.size).toBeGreaterThan(0)
        expect(doc.filesize).toBe(originalStats.size)

        await payload.delete({
          collection: 'documents',
          id: doc.id,
        })
      },
    )
  })
})
