import type { PutObjectCommand, PutObjectCommandOutput } from '@aws-sdk/client-s3'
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
  function setupCloudUpload() {
    const collection = payload.collections.documents.config
    const { beforeChange } = collection.hooks
    const storageClient = new S3({ region: 'us-east-1' })
    // Narrow send to the promise overload used by both putObject and Upload.
    const client: { send(command: PutObjectCommand): Promise<PutObjectCommandOutput> } =
      storageClient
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

    return { create, getClient, send }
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
