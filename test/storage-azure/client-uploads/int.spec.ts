/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options", "test.for", "test.each"] }] -- Tests use the shared fixture wrapper. */
import type { ContainerClient } from '@azure/storage-blob'
import type { Payload, UploadInstructions } from 'payload'

import { BlobServiceClient, BlockBlobClient } from '@azure/storage-blob'
import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'path'
import * as qs from 'qs-esm'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

import type { RESTClient } from '../../__helpers/shared/RESTClient.js'

import { getStoredUploadKeys } from '../../__helpers/int/storedUploadKeys.js'
import { test } from '../../__helpers/int/vitest.js'
import { mediaSlug } from '../shared.js'
import { mediaHeaderOnlySlug } from './collections/MediaHeaderOnly.js'
import {
  mediaHeaderOnlyVideoSlug,
  mediaVideoAllowListSlug,
} from './collections/MediaHeaderOnlyVideo.js'
import { mediaHeaderOnlyWithSizesSlug } from './collections/MediaHeaderOnlyWithSizes.js'
import { mediaWithDocPrefixSlug } from './collections/MediaWithDocPrefix.js'
import { posterPNGPath, posterRecords, resetPosterRecords } from './rangedPosterTransformer.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
let containerClient: ContainerClient
let TEST_CONTAINER: string

test.suite('@payloadcms/storage-azure clientUploads', { config: './config.ts' }, () => {
  const clearContainer = async () => {
    for await (const blob of containerClient.listBlobsFlat()) {
      await containerClient.deleteBlob(blob.name)
    }
  }

  /**
   * Completes the browser-equivalent side of a client upload (requesting upload instructions,
   * then PUTting the file straight to Azure) and returns the form data for the follow-up document
   * POST. Callers must install any `BlockBlobClient` spies after this resolves, so the browser's
   * own Azure SDK calls don't pollute server-side read-count assertions.
   */
  const stageAzureClientUpload = async ({
    collectionSlug,
    file,
    filename,
    mimeType,
    restClient,
  }: {
    collectionSlug: string
    file: Buffer
    filename: string
    mimeType: string
    restClient: RESTClient
  }) => {
    const instructions = (await restClient
      .POST('/upload-instructions', {
        body: JSON.stringify({
          collectionSlug,
          filename,
          filesize: file.length,
          mimeType,
        }),
      })
      .then((res) => res.json())) as UploadInstructions

    if (instructions.type !== 'dispatch') {
      throw new Error('Expected dispatch upload instructions')
    }

    const { url } = instructions.data as { url: string }
    await new BlockBlobClient(url).uploadData(file, {
      blobHTTPHeaders: { blobContentType: mimeType },
    })

    const form = new FormData()
    form.append('file', JSON.stringify(instructions.file))

    return form
  }

  test.beforeEach(async () => {
    TEST_CONTAINER = process.env.AZURE_STORAGE_CONTAINER_NAME!
    containerClient = BlobServiceClient.fromConnectionString(
      process.env.AZURE_STORAGE_CONNECTION_STRING!,
    ).getContainerClient(TEST_CONTAINER)
    await containerClient.createIfNotExists()
    await clearContainer()
  }, 90000)

  test.afterEach(async () => {
    await clearContainer()
  })

  const seedLegacyUpload = async ({ payload }: { payload: Payload }) => {
    const file = await readFile(path.resolve(dirname, '../../uploads/image.png'))
    const filename = 'legacy.png'
    const prefix = 'legacy-invoices'

    await containerClient.getBlockBlobClient(`${prefix}/${filename}`).uploadData(file, {
      blobHTTPHeaders: { blobContentType: 'image/png' },
    })

    // Seed persisted pre-upgrade metadata directly; current upload hooks must not run.
    const doc = await payload.db.create({
      collection: mediaWithDocPrefixSlug,
      data: {
        filename,
        filesize: file.length,
        mimeType: 'image/png',
        prefix,
        url: `/api/${mediaWithDocPrefixSlug}/file/${filename}`,
      },
    })

    return { doc: { ...doc, filename, prefix }, file, key: `${prefix}/${filename}` }
  }

  test('should reject an unmatched query prefix for an existing legacy upload', async ({
    payload,
    restClient,
  }) => {
    const { doc } = await seedLegacyUpload({ payload })
    const response = await restClient.GET(
      `/${mediaWithDocPrefixSlug}/file/${doc.filename}?prefix=unmatched-prefix`,
    )

    expect(response.status).toBe(403)
  })

  test('should reuse the access-checked document for an image-size filename without a second lookup', async ({
    payload,
    restClient,
  }) => {
    const file = await readFile(path.resolve(dirname, '../../uploads/image.png'))
    const sizeFilename = 'legacy-thumbnail.png'
    const prefix = 'legacy-thumbnails'

    await containerClient.getBlockBlobClient(`${prefix}/${sizeFilename}`).uploadData(file, {
      blobHTTPHeaders: { blobContentType: 'image/png' },
    })

    const doc = await payload.db.create({
      collection: mediaHeaderOnlyWithSizesSlug,
      data: {
        filename: 'legacy-original.png',
        mimeType: 'image/png',
        prefix,
        variants: { thumbnail: { filename: sizeFilename, mimeType: 'image/png' } },
      },
    })
    const collection = payload.collections[mediaHeaderOnlyWithSizesSlug].config
    const originalRead = collection.access.read
    const findOneSpy = vi.spyOn(payload, 'findOne')

    collection.access.read = () => ({ id: { equals: doc.id } })

    try {
      const response = await restClient.GET(`/${mediaHeaderOnlyWithSizesSlug}/file/${sizeFilename}`)

      expect(response.status).toBe(200)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(file)
      expect(
        findOneSpy.mock.calls.filter(([args]) => args.collection === mediaHeaderOnlyWithSizesSlug),
      ).toHaveLength(0)
    } finally {
      collection.access.read = originalRead
      findOneSpy.mockRestore()
    }
  })

  test('should serve and transform only the access-checked document when another prefix has the same filename', async ({
    payload,
    restClient,
  }) => {
    const sharedFilename = 'shared.png'
    const seeded = await Promise.all(
      [
        { fixture: 'image.png', prefix: 'tenant-a', resizedHeight: 32 },
        { fixture: 'small.png', prefix: 'tenant-b', resizedHeight: 8 },
      ].map(async ({ fixture, prefix, resizedHeight }) => {
        const file = await readFile(path.resolve(dirname, `../../uploads/${fixture}`))

        await containerClient.getBlockBlobClient(`${prefix}/${sharedFilename}`).uploadData(file, {
          blobHTTPHeaders: { blobContentType: 'image/png' },
        })

        const doc = await payload.db.create({
          collection: mediaWithDocPrefixSlug,
          data: { filename: sharedFilename, filesize: file.length, mimeType: 'image/png', prefix },
        })

        return { doc, file, resizedHeight }
      }),
    )
    const collection = payload.collections[mediaWithDocPrefixSlug].config
    const originalRead = collection.access.read

    try {
      // The unfiltered filename lookup can only match one of the two documents, so allowing
      // each in turn makes one iteration hit a lookup that matched the unreadable document.
      for (const { doc, file, resizedHeight } of seeded) {
        collection.access.read = () => ({ id: { equals: doc.id } })

        const original = await restClient.GET(`/${mediaWithDocPrefixSlug}/file/${sharedFilename}`)

        expect(Buffer.from(await original.arrayBuffer())).toEqual(file)

        const resized = await restClient.GET(
          `/${mediaWithDocPrefixSlug}/file/${sharedFilename}?width=32`,
        )
        const metadata = await sharp(Buffer.from(await resized.arrayBuffer())).metadata()

        expect(metadata.height).toBe(resizedHeight)
      }
    } finally {
      collection.access.read = originalRead
    }
  })

  /**
   * `prefix` is an ordinary writable field, so this locks in that a metadata-only request
   * cannot repoint an existing document at an object outside the collection prefix.
   * `sanitizeUploadData` drops an incoming `prefix` on update, and the containment hooks
   * are the second line of defence if that ever changes.
   */
  test('should ignore a foreign document prefix supplied without a file', async ({
    payload,
    restClient,
  }) => {
    const { doc, file } = await seedLegacyUpload({ payload })
    const foreignKey = `tenant-b/private/${doc.filename}`

    await containerClient
      .getBlockBlobClient(foreignKey)
      .uploadData(Buffer.from('another tenant object'), {
        blobHTTPHeaders: { blobContentType: 'image/png' },
      })

    const response = await restClient.PATCH(`/${mediaWithDocPrefixSlug}/${doc.id}`, {
      body: JSON.stringify({ prefix: 'tenant-b/private' }),
    })

    expect(response.status).toBe(200)

    const updated = await payload.findByID({
      id: doc.id,
      collection: mediaWithDocPrefixSlug,
      overrideAccess: true,
    })

    expect(updated.prefix).toBe(doc.prefix)

    const fileResponse = await restClient.GET(`/${mediaWithDocPrefixSlug}/file/${doc.filename}`)

    expect(Buffer.from(await fileResponse.arrayBuffer())).toEqual(file)
    expect(await containerClient.getBlockBlobClient(foreignKey).exists()).toBe(true)
  })

  test('should prefer the exact legacy object when both old and contained keys exist', async ({
    payload,
    restClient,
  }) => {
    const { doc, file, key } = await seedLegacyUpload({ payload })
    await containerClient
      .getBlockBlobClient(`docprefix-collection/${key}`)
      .uploadData(Buffer.from('different object'))

    const response = await restClient.GET(
      `/${mediaWithDocPrefixSlug}/file/${doc.filename}?prefix=${doc.prefix}`,
    )

    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(file)
  })

  test('should delete an existing upload at its pre-upgrade object key', async ({ payload }) => {
    const { doc, key } = await seedLegacyUpload({ payload })

    await payload.delete({ id: doc.id, collection: mediaWithDocPrefixSlug, overrideAccess: true })

    expect(await containerClient.getBlockBlobClient(key).exists()).toBe(false)
  })

  test('should replace a legacy upload inside the collection prefix and clean up its old object', async ({
    payload,
  }) => {
    const { doc, key } = await seedLegacyUpload({ payload })
    const updated = await payload.update({
      id: doc.id,
      collection: mediaWithDocPrefixSlug,
      data: {},
      filePath: path.resolve(dirname, '../../uploads/image.png'),
      overrideAccess: true,
    })

    expect(updated.prefix).toBe('docprefix-collection/legacy-invoices')
    const stored = await payload.db.findOne({
      collection: mediaWithDocPrefixSlug,
      where: { id: { equals: doc.id } },
    })
    const currentKey = getStoredUploadKeys({
      collectionSlug: mediaWithDocPrefixSlug,
      doc: stored,
      payload,
    }).find((key) => key.endsWith(`/${updated.filename}`))

    expect(currentKey?.startsWith(`${updated.prefix}/`)).toBe(true)
    expect(await containerClient.getBlockBlobClient(currentKey!).exists()).toBe(true)
    expect(await containerClient.getBlockBlobClient(key).exists()).toBe(false)
  })

  /** A second upload must keep both its document name and provider object distinct. */
  test('should issue a unique filename when a duplicate already exists', async ({
    payload,
    restClient,
  }) => {
    const dupFilename = 'duplicate-target.png'
    const fileBuffer = await readFile(`${dirname}/../../uploads/image.png`)

    const seedForm = new FormData()
    seedForm.append('file', new Blob([fileBuffer], { type: 'image/png' }), dupFilename)
    const seedRes = await restClient.POST(`/${mediaSlug}`, { body: seedForm })

    expect(seedRes.status).toBe(201)
    const { doc: seedDoc }: { doc: { filename: string; id: number | string } } =
      await seedRes.json()

    expect(seedDoc.filename).toBe('duplicate-target.png')

    const signedURLRes = await restClient.POST('/upload-instructions', {
      body: JSON.stringify({
        collectionSlug: mediaSlug,
        filename: dupFilename,
        filesize: fileBuffer.length,
        mimeType: 'image/png',
      }),
    })

    expect(signedURLRes.status).toBe(200)
    const instructions = (await signedURLRes.json()) as UploadInstructions
    expect(instructions.type).toBe('dispatch')

    expect(instructions.file).toEqual({
      filename: 'duplicate-target-1.png',
      mimeType: 'image/png',
      size: fileBuffer.length,
      uploadReference: {
        _objectKey: expect.stringMatching(/^[0-9a-f-]+$/),
        prefix: '',
        signedReceipt: expect.any(String),
      },
    })

    if (instructions.type !== 'dispatch') {
      throw new Error('Expected dispatch upload instructions')
    }

    expect(instructions.name).toBe('uploadToAzure')
    const { url: signedURL } = instructions.data as { url: string }

    const blobKey = decodeURIComponent(
      new URL(signedURL).pathname.replace(`/devstoreaccount1/${TEST_CONTAINER}/`, ''),
    )

    expect(blobKey).toMatch(/^[0-9a-f-]+\/duplicate-target-1\.png$/)

    await new BlockBlobClient(signedURL).uploadData(fileBuffer, {
      blobHTTPHeaders: { blobContentType: 'image/png' },
    })
    const secondForm = new FormData()
    secondForm.append('file', JSON.stringify(instructions.file))
    const secondResponse = await restClient.POST(`/${mediaSlug}`, { body: secondForm })
    const { doc: secondDoc }: { doc: { filename: string; id: number | string } } =
      await secondResponse.json()

    expect(secondResponse.status).toBe(201)
    expect(secondDoc.filename).toBe('duplicate-target-1.png')
    expect(await containerClient.getBlobClient(blobKey).exists()).toBe(true)

    await payload.delete({ id: seedDoc.id, collection: mediaSlug, overrideAccess: true })
    await payload.delete({ id: secondDoc.id, collection: mediaSlug, overrideAccess: true })
  })

  test('should preserve prefix.defaultValue while storing the file beneath the collection prefix', async ({
    payload,
  }) => {
    const upload = await payload.create({
      collection: mediaWithDocPrefixSlug,
      data: {},
      filePath: path.resolve(dirname, '../../uploads/image.png'),
      overrideAccess: true,
    })

    expect(upload.prefix).toMatch(/^docprefix-collection\/doc-[a-z0-9]{1,8}$/)
    const stored = await payload.db.findOne({
      collection: mediaWithDocPrefixSlug,
      where: { id: { equals: upload.id } },
    })
    const currentKey = getStoredUploadKeys({
      collectionSlug: mediaWithDocPrefixSlug,
      doc: stored,
      payload,
    }).find((key) => key.endsWith(`/${upload.filename}`))

    expect(currentKey?.startsWith(`${upload.prefix}/`)).toBe(true)
    const props = await containerClient.getBlobClient(currentKey!).getProperties()
    expect(props.contentLength).toBeGreaterThan(0)
  })

  /**
   * `media-header-only` has no resizeOptions/mimeTypes configured, so a plain image upload
   * takes the `'header'` content-requirement path: the server only fetches a byte-range probe
   * from the real Azure handler instead of the whole file. This is a regression test for a bug
   * where that path crashed against the real adapter (it reads `req.signal`, which threw when
   * the server cloned the request via `Object.create` to add the range header) - completing the
   * full round trip end to end is the only way to exercise the real handler for this path, since
   * unit tests mock the handler and never see that crash.
   *
   * The same collection also covers the `'none'` content requirement: content requirement
   * depends on the uploaded MIME type as well as collection configuration, so `audio/mpeg`
   * selects `'none'` (its only transformer declines it) while `image/jpeg` selects `'header'`
   * and `text/plain`, which a transformer handles, needs the whole file.
   */
  test.describe('header-only and no-content requirements (real Azure handler)', () => {
    const createdIds: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      for (const id of createdIds) {
        await payload.delete({ id, collection: mediaHeaderOnlySlug, overrideAccess: true })
      }
      createdIds.length = 0
    })

    test('verifies a client-uploaded non-image with a bounded read', async ({ restClient }) => {
      const file = readFileSync(path.resolve(dirname, '../../uploads/audio.mp3'))
      expect(file.length).toBe(23_334)

      const form = await stageAzureClientUpload({
        collectionSlug: mediaHeaderOnlySlug,
        file,
        filename: 'no-content-tripwire.mp3',
        mimeType: 'audio/mpeg',
        restClient,
      })

      const getPropertiesSpy = vi.spyOn(BlockBlobClient.prototype, 'getProperties')
      const downloadSpy = vi.spyOn(BlockBlobClient.prototype, 'download')

      try {
        const createRes = await restClient.POST(`/${mediaHeaderOnlySlug}`, { body: form })
        expect(createRes.status).toBe(201)

        const { doc } = await createRes.json()
        createdIds.push(doc.id)

        expect(doc.filesize).toBe(23_334)
        expect(doc.mimeType).toBe('audio/mpeg')
        expect(getPropertiesSpy).toHaveBeenCalledOnce()
        expect(downloadSpy).toHaveBeenCalledWith(0, 1, expect.any(Object))
      } finally {
        getPropertiesSpy.mockRestore()
        downloadSpy.mockRestore()
      }
    })

    test('fetches the whole client-uploaded file for a transformer that handles its type', async ({
      restClient,
    }) => {
      const form = await stageAzureClientUpload({
        collectionSlug: mediaHeaderOnlySlug,
        file: Buffer.from('client text'),
        filename: 'note.txt',
        mimeType: 'text/plain',
        restClient,
      })

      const downloadSpy = vi.spyOn(BlockBlobClient.prototype, 'download')

      try {
        const createRes = await restClient.POST(`/${mediaHeaderOnlySlug}`, { body: form })
        expect(createRes.status).toBe(201)

        const { doc } = await createRes.json()
        createdIds.push(doc.id)

        // A one-byte read verifies the upload before the document exists. The whole file is
        // downloaded only after `canTransform` accepts it with that document.
        expect(downloadSpy).toHaveBeenCalledTimes(2)
        expect(downloadSpy.mock.calls[0]!.slice(0, 2)).toEqual([0, 1])
        expect(downloadSpy.mock.calls[1]![1]).toBeUndefined()
      } finally {
        downloadSpy.mockRestore()
      }

      const stored = await restClient.GET(`/${mediaHeaderOnlySlug}/file/note.txt`)

      expect(await stored.text()).toBe('CLIENT TEXT')
    })

    test('keeps req.file in sync with the checked file after the full download', async ({
      restClient,
    }) => {
      // Claims text/plain but holds a PNG, so its type is found only after the full download, and
      // the `replace-png` transformer is planned only then.
      const form = await stageAzureClientUpload({
        collectionSlug: mediaHeaderOnlySlug,
        file: readFileSync(path.resolve(dirname, '../../uploads/image.png')),
        filename: 'disguised.txt',
        mimeType: 'text/plain',
        restClient,
      })

      const createRes = await restClient.POST(`/${mediaHeaderOnlySlug}`, { body: form })
      const { doc } = await createRes.json()

      expect(createRes.status).toBe(201)
      createdIds.push(doc.id)
      expect(doc.mimeType).toBe('image/png')
      expect(doc.filesize).toBe(
        readFileSync(path.resolve(dirname, '../../uploads/small.png')).length,
      )
    })

    test('downloads a client upload once for a bulk update and removes its temp files', async ({
      payload,
      restClient,
    }) => {
      const listClientUploadTempFiles = async () =>
        (await readdir(tmpdir())).filter((name) => name.startsWith('payload-client-upload-'))
      const ids = await Promise.all(
        ['first.txt', 'second.txt'].map(async (name) => {
          const { id } = await payload.create({
            collection: mediaHeaderOnlySlug,
            data: {},
            file: { name, data: Buffer.from('old'), mimetype: 'text/plain', size: 3 },
            overrideAccess: true,
          })

          return id
        }),
      )
      createdIds.push(...ids)

      const form = await stageAzureClientUpload({
        collectionSlug: mediaHeaderOnlySlug,
        file: Buffer.from('replacement'),
        filename: 'replacement.txt',
        mimeType: 'text/plain',
        restClient,
      })
      const before = await listClientUploadTempFiles()
      const downloadSpy = vi.spyOn(BlockBlobClient.prototype, 'download')
      const where = qs.stringify({ where: { id: { in: ids } } }, { addQueryPrefix: true })

      try {
        const updateRes = await restClient.PATCH(`/${mediaHeaderOnlySlug}${where}`, { body: form })

        expect((await updateRes.json()).docs).toHaveLength(2)
        // A whole-file download has no byte count. Both documents accept the upload but share it.
        expect(downloadSpy.mock.calls.filter((call) => call[1] === undefined)).toHaveLength(1)
      } finally {
        downloadSpy.mockRestore()
      }

      expect(await listClientUploadTempFiles()).toEqual(before)
    })

    // Sharp has nothing to do for a saved focal point alone, so it declines, and the whole file is
    // not downloaded.
    test.for([
      { name: 'no saved transforms', transforms: undefined },
      { name: 'only a saved focal point', transforms: { focalPoint: { x: 20, y: 80 } } },
    ])(
      'creates a document from a client-uploaded image with $name via the real Azure handler, reading only its header',
      async ({ transforms }, { restClient }) => {
        const file = readFileSync(path.resolve(dirname, '../../uploads/2mb.jpg'))
        expect(file.length).toBe(2_215_474)

        const form = await stageAzureClientUpload({
          collectionSlug: mediaHeaderOnlySlug,
          file,
          filename: 'header-only-tripwire.jpg',
          mimeType: 'image/jpeg',
          restClient,
        })

        if (transforms) {
          form.append('_payload', JSON.stringify({ _transforms: transforms }))
        }

        const getPropertiesSpy = vi.spyOn(BlockBlobClient.prototype, 'getProperties')
        const downloadSpy = vi.spyOn(BlockBlobClient.prototype, 'download')

        try {
          const createRes = await restClient.POST(`/${mediaHeaderOnlySlug}`, { body: form })
          expect(createRes.status).toBe(201)

          const { doc } = await createRes.json()
          createdIds.push(doc.id)

          expect(doc.width).toBe(9000)
          expect(doc.height).toBe(9000)
          expect(doc.filesize).toBe(2_215_474)
          expect(doc.mimeType).toBe('image/jpeg')

          expect(doc).toMatchObject(transforms ? { _transforms: transforms } : {})
          expect(getPropertiesSpy).toHaveBeenCalledTimes(1)
          expect(downloadSpy).toHaveBeenCalledTimes(1)

          const [offset, count] = downloadSpy.mock.calls[0]!
          expect(offset).toBe(0)
          expect(count).toBe(1024 * 1024)
        } finally {
          getPropertiesSpy.mockRestore()
          downloadSpy.mockRestore()
        }
      },
    )

    test('should fetch the whole client-uploaded image when Sharp applies a saved crop', async ({
      restClient,
    }) => {
      const crop = { height: 100, width: 100, x: 0, y: 0 }
      const file = readFileSync(path.resolve(dirname, '../../uploads/2mb.jpg'))

      const form = await stageAzureClientUpload({
        collectionSlug: mediaHeaderOnlySlug,
        file,
        filename: 'cropped.jpg',
        mimeType: 'image/jpeg',
        restClient,
      })
      form.append('_payload', JSON.stringify({ _transforms: { crop } }))

      const { doc } = await (
        await restClient.POST(`/${mediaHeaderOnlySlug}`, { body: form })
      ).json()
      createdIds.push(doc.id)

      expect(doc).toMatchObject({ _transforms: { crop }, height: 100, width: 100 })
    })
  })

  test.describe('ranged reads for variant hooks (real Azure handler)', () => {
    const createdDocs: { collection: string; id: number | string }[] = []
    const videoPath = path.resolve(dirname, '../../uploads/christmas-mariachi-in-guadalajara.mp4')
    // The test video's `moov` box, which holds the frame index, is at the end of the file.
    const MOOV_START = 9_009_519

    test.afterEach(async ({ payload }) => {
      for (const { collection, id } of createdDocs) {
        await payload.delete({ id, collection, overrideAccess: true })
      }
      createdDocs.length = 0
      resetPosterRecords()
    })

    test.for([
      { name: 'without MIME types', collectionSlug: mediaHeaderOnlyVideoSlug },
      { name: 'with MIME types', collectionSlug: mediaVideoAllowListSlug },
    ])(
      'should read only byte ranges of a client-uploaded video for its variant hook, $name',
      async ({ collectionSlug }, { restClient }) => {
        const video = readFileSync(videoPath)
        const form = await stageAzureClientUpload({
          collectionSlug,
          file: video,
          filename: 'ranged-poster.mp4',
          mimeType: 'video/mp4',
          restClient,
        })
        const downloadSpy = vi.spyOn(BlockBlobClient.prototype, 'download')
        let doc: {
          filesize: number
          id: number | string
          variants: { thumbnail: { filename: string; mimeType: string } }
        }

        try {
          const createRes = await restClient.POST(`/${collectionSlug}`, { body: form })
          expect(createRes.status).toBe(201)

          doc = (await createRes.json()).doc
          createdDocs.push({ collection: collectionSlug, id: doc.id })

          const byteCounts = downloadSpy.mock.calls.map((call) => call[1])

          // A whole-file download has no byte count.
          expect(byteCounts).not.toContain(undefined)
          // The size check, the type check, the `moov` header for the box check (the other box
          // headers are inside the type check's bytes), then the hook's 4 box headers and `moov`.
          expect(byteCounts).toEqual([1, 4100, 16, 16, 16, 16, 16, 8201])
          expect(byteCounts.reduce<number>((total, count) => total + (count ?? 0), 0)).toBeLessThan(
            64 * 1024,
          )
        } finally {
          downloadSpy.mockRestore()
        }

        expect(posterRecords.boxTypes).toEqual(['ftyp', 'free', 'mdat', 'moov'])
        expect(posterRecords.moov).toEqual(video.subarray(MOOV_START))
        expect(doc.filesize).toBe(video.length)
        expect(doc.variants.thumbnail.mimeType).toBe('image/png')

        const thumbnail = await restClient.GET(
          `/${collectionSlug}/file/${doc.variants.thumbnail.filename}`,
        )

        expect(Buffer.from(await thumbnail.arrayBuffer())).toEqual(await readFile(posterPNGPath))
      },
    )

    test.for([
      { name: 'without MIME types', collectionSlug: mediaHeaderOnlyVideoSlug },
      { name: 'with MIME types', collectionSlug: mediaVideoAllowListSlug },
    ])(
      'should reject a client-uploaded video whose boxes do not fill the file, $name',
      async ({ collectionSlug }, { restClient }) => {
        // A valid `ftyp` box, then 64 bytes that are not a box.
        const fileTypeBox = Buffer.concat([
          Buffer.from([0, 0, 0, 24]),
          Buffer.from('ftypisom'),
          Buffer.alloc(4),
          Buffer.from('isomiso2'),
        ])
        const form = await stageAzureClientUpload({
          collectionSlug,
          file: Buffer.concat([fileTypeBox, Buffer.alloc(64, 0xff)]),
          filename: 'broken.mp4',
          mimeType: 'video/mp4',
          restClient,
        })

        const createRes = await restClient.POST(`/${collectionSlug}`, { body: form })

        expect(createRes.status).toBe(400)
        expect(posterRecords.boxTypes).toEqual([])
      },
    )
  })

  /**
   * `media-header-only-with-sizes` has `variants` configured but no `resizeOptions`, so a
   * client upload larger than `HEADER_PROBE_BYTE_LENGTH` (1MB) is a regression test for a bug
   * where `getFileContentRequirement` ignored `variants` and chose the `'header'` content
   * requirement anyway - handing `createImageSizes` a truncated buffer and crashing instead of
   * fetching the full file through the real Azure handler.
   */
  test.describe('variants with a large upload (real Azure handler)', () => {
    const createdIds: (number | string)[] = []

    test.afterEach(async ({ payload }) => {
      for (const id of createdIds) {
        await payload.delete({ id, collection: mediaHeaderOnlyWithSizesSlug, overrideAccess: true })
      }
      createdIds.length = 0
    })

    test('creates a document and generates image sizes from a large client-uploaded image via the real Azure handler', async ({
      restClient,
    }) => {
      const file = readFileSync(path.resolve(dirname, '../../uploads/2mb.jpg'))
      expect(file.length).toBe(2_215_474)

      const form = await stageAzureClientUpload({
        collectionSlug: mediaHeaderOnlyWithSizesSlug,
        file,
        filename: 'large-with-sizes.jpg',
        mimeType: 'image/jpeg',
        restClient,
      })

      const downloadSpy = vi.spyOn(BlockBlobClient.prototype, 'download')

      try {
        const createRes = await restClient.POST(`/${mediaHeaderOnlyWithSizesSlug}`, {
          body: form,
        })

        expect(createRes.status).toBe(201)
        const { doc } = await createRes.json()
        createdIds.push(doc.id)

        expect(doc.filesize).toBe(file.length)
        expect(doc.mimeType).toBe('image/jpeg')
        expect(doc.variants.thumbnail.width).toBe(400)
        expect(doc.variants.thumbnail.height).toBe(300)
        expect(doc.variants.thumbnail.filename).toBeTruthy()

        expect(downloadSpy).toHaveBeenCalledTimes(1)

        const [offset, count] = downloadSpy.mock.calls[0]!
        expect(offset).toBe(0)
        expect(count).toBeUndefined()
      } finally {
        downloadSpy.mockRestore()
      }
    }, 60000)
  })
})
