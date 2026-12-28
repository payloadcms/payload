/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.for"] }] -- Tests use the shared fixture wrapper. */
import type { Payload, RequestContext } from 'payload'

import { readdir, readFile, rm, writeFile } from 'fs/promises'
import path from 'path'
import { createPayloadRequest } from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports -- Rename is a core operation tested before API wrappers.
import { renameFileOperation } from '../../packages/payload/src/collections/operations/renameFile.js'
import { test } from '../__helpers/int/vitest.js'
import { versionedCloudFiles } from '../plugin-cloud-storage/versionedCloudStorage.js'
import { sourceReadCalls } from './collections/DynamicMedia.js'
import {
  dynamicMediaDir,
  dynamicMediaSlug,
  publicCloudMediaSlug,
  restrictedDynamicMediaDir,
  restrictedDynamicMediaSlug,
} from './shared.js'
import { requestCropCalls, signedImagePlans } from './transformers.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
// 1600 x 1600 PNG
const imageFixture = path.resolve(dirname, '../uploads/image.png')
const savedCrop = { height: 600, width: 800, x: 100, y: 200 }

test.suite('Dynamic default file', { config: './config.ts' }, () => {
  test.afterEach(async () => {
    requestCropCalls.length = 0
    signedImagePlans.length = 0
    sourceReadCalls.length = 0
    // The cloud collection keeps its files in this shared in-memory store.
    versionedCloudFiles.clear()
    await rm(dynamicMediaDir, { force: true, recursive: true })
    await rm(restrictedDynamicMediaDir, { force: true, recursive: true })
  })

  type MediaSlug =
    | typeof dynamicMediaSlug
    | typeof publicCloudMediaSlug
    | typeof restrictedDynamicMediaSlug

  const createImage = async ({
    _transforms = { crop: savedCrop },
    collection = dynamicMediaSlug,
    context,
    name = 'photo.png',
    payload,
    prefix,
  }: {
    _transforms?: null | Record<string, unknown>
    collection?: MediaSlug
    context?: RequestContext
    name?: string
    payload: Payload
    prefix?: string
  }) => {
    const bytes = await readFile(imageFixture)

    return payload.create({
      collection,
      context,
      data: { _transforms, ...(prefix ? { prefix } : {}) },
      file: { name, data: bytes, mimetype: 'image/png', size: bytes.length },
    })
  }

  const getCard = ({ doc }: { doc: Awaited<ReturnType<typeof createImage>> }) => {
    if (!('variants' in doc) || !doc.variants?.card) {
      throw new Error('Expected a card variant')
    }
    return doc.variants.card
  }

  // Reads the saved row, so the check does not depend on how the API shows a missing value.
  const readStoredFlag = async ({ id, payload }: { id: number | string; payload: Payload }) =>
    (
      (await payload.db.findOne({
        collection: dynamicMediaSlug,
        where: { id: { equals: id } },
      })) as {
        _stored?: boolean | null
      }
    )._stored

  test('should save a crop that only a request-time transformer applies, storing only the original', async ({
    payload,
  }) => {
    const created = await createImage({ payload })

    expect(await readStoredFlag({ id: created.id, payload })).toBe(false)
    expect(created.filename).toBe(created.original?.filename)
    expect(await readdir(dynamicMediaDir)).toEqual([created.original?.filename])
    // The default file has the crop size, the original's MIME type and no file size.
    expect(created).toMatchObject({
      filesize: null,
      height: 600,
      mimeType: 'image/png',
      width: 800,
    })
    expect(created.original).toMatchObject({ height: 1600, mimeType: 'image/png', width: 1600 })
  })

  test('should save a request-time variant when the collection restricts MIME types', async ({
    payload,
  }) => {
    const created = await createImage({ collection: restrictedDynamicMediaSlug, payload })

    expect(getCard({ doc: created })).toMatchObject({ _stored: false, mimeType: null })
  })

  test('should reject an upload outside the MIME types the collection allows', async ({
    payload,
  }) => {
    const bytes = Buffer.from('not an image')

    await expect(
      payload.create({
        collection: restrictedDynamicMediaSlug,
        data: {},
        file: { name: 'note.txt', data: bytes, mimetype: 'text/plain', size: bytes.length },
      }),
    ).rejects.toThrow('The following field is invalid: file')
  })

  test('should apply the saved crop on the plain URL and serve the original with ?original=true', async ({
    payload,
    restClient,
  }) => {
    const created = await createImage({ payload })
    const filePath = `/${dynamicMediaSlug}/file/${created.filename}` as const

    const plain = await restClient.GET(filePath)
    const original = await restClient.GET(`${filePath}?original=true`)

    expect(await sharp(Buffer.from(await plain.arrayBuffer())).metadata()).toMatchObject({
      format: 'png',
      height: 600,
      width: 800,
    })
    expect(requestCropCalls).toEqual([{ crop: savedCrop, purpose: 'persisted-default' }])
    expect(Buffer.from(await original.arrayBuffer()).equals(await readFile(imageFixture))).toBe(
      true,
    )
    expect(created.original?.url).toMatch(/\?original=true$/)
  })

  test.for([true, false])(
    'should keep explicit original and stored reads available after removing the last request-time transformer with versions=$0',
    async (hasVersions, { payload, restClient }) => {
      const virtual = await createImage({ payload })
      const stored = await createImage({ _transforms: null, name: 'stored.png', payload })
      expect(await readStoredFlag({ id: virtual.id, payload })).toBe(false)
      expect(virtual.filename).toBe(virtual.original?.filename)
      const collection = payload.collections[dynamicMediaSlug].config
      const { transformers, variants } = collection.upload
      const read = collection.access.read
      const versions = collection.versions
      collection.upload.transformers = []
      collection.upload.variants = undefined
      if (!hasVersions) {
        collection.versions = undefined
      }
      const virtualPath = `/${dynamicMediaSlug}/file/${virtual.filename}` as const

      try {
        const bytes = await readFile(imageFixture)
        const response = await restClient.GET(virtualPath)
        expect.soft(response.status).toBe(404)
        expect.soft(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(false)
        expect.soft(sourceReadCalls).not.toContain(virtual.filename)

        const original = await restClient.GET(`${virtualPath}?original=true`)
        expect(original.status).toBe(200)
        expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes)

        const storedResponse = await restClient.GET(`/${dynamicMediaSlug}/file/${stored.filename}`)
        expect(storedResponse.status).toBe(200)
        expect(Buffer.from(await storedResponse.arrayBuffer())).toEqual(bytes)

        await writeFile(path.join(dynamicMediaDir, 'external.png'), bytes)
        const external = await restClient.GET(`/${dynamicMediaSlug}/file/external.png`)
        expect(external.status).toBe(hasVersions ? 404 : 200)
        expect(Buffer.from(await external.arrayBuffer()).equals(bytes)).toBe(!hasVersions)

        collection.access.read = () => ({ id: { equals: virtual.id } })
        expect((await restClient.GET(virtualPath)).status).toBe(404)
        expect((await restClient.GET(`${virtualPath}?original=true`)).status).toBe(200)

        collection.access.read = () => false
        expect((await restClient.GET(virtualPath)).status).toBe(403)
        expect((await restClient.GET(`${virtualPath}?original=true`)).status).toBe(403)
      } finally {
        collection.access.read = read
        collection.upload.transformers = transformers
        collection.upload.variants = variants
        collection.versions = versions
      }
    },
  )

  test.for([true, false])(
    'should keep request-time size URLs out of storage after removing the transformer with registration=$0',
    async (registered, { payload, restClient }) => {
      const virtual = await createImage({ payload })
      const card = getCard({ doc: virtual })
      expect(card).toMatchObject({ _stored: false, filename: 'photo-card.png' })
      const url = new URL(card.url!, 'http://localhost')
      const collection = payload.collections[dynamicMediaSlug].config
      const { upload, versions } = collection
      collection.versions = undefined
      const { transformers, variants, variantOwners, imageSizes } = upload
      upload.transformers = []
      if (!registered) {
        upload.variants = undefined
        upload.variantOwners = undefined
        upload.imageSizes = undefined
      }

      try {
        // Keep testing plain filenames as long as the schema still identifies the size.
        const filePath = `/${dynamicMediaSlug}/file/${card.filename}` as const
        const params = registered ? new URLSearchParams() : url.searchParams
        expect.soft((await restClient.GET(`${filePath}?${params}`)).status).toBe(404)
        params.set('original', 'true')
        expect.soft((await restClient.GET(`${filePath}?${params}`)).status).toBe(404)
        expect.soft(sourceReadCalls).not.toContain(card.filename)
      } finally {
        collection.versions = versions
        Object.assign(upload, { transformers, variants, variantOwners, imageSizes })
      }
    },
  )

  test('should reuse the file lookup for storage handlers and skip it for explicit local originals', async ({
    payload,
    restClient,
  }) => {
    const virtual = await createImage({ payload })
    const stored = await createImage({ _transforms: null, name: 'stored.png', payload })
    const collection = payload.collections[dynamicMediaSlug].config
    const { upload, versions } = collection
    const { handlers, transformers, variants } = upload
    const found = vi.spyOn(payload.db, 'findOne')
    const path = `/${dynamicMediaSlug}/file/${stored.filename}` as const
    collection.versions = undefined
    upload.transformers = []
    upload.variants = undefined
    let handlerID: number | string | undefined
    upload.handlers = [
      (_req, { doc }) => {
        handlerID = doc?.id
      },
    ]
    try {
      expect((await restClient.GET(path)).status).toBe(200)
      expect.soft(handlerID).toBe(stored.id)
      upload.handlers = []
      expect((await restClient.GET(path)).status).toBe(200)
      expect((await restClient.GET(`/${dynamicMediaSlug}/file/${virtual.filename}`)).status).toBe(
        404,
      )
      found.mockClear()
      expect((await restClient.GET(`${path}?original=true`)).status).toBe(200)
      expect(
        found.mock.calls.filter(([query]) => query.collection === dynamicMediaSlug),
      ).toHaveLength(0)
    } finally {
      found.mockRestore()
      collection.versions = versions
      Object.assign(upload, { handlers, transformers, variants })
    }
  })

  test('should store the file when an upload-time and a request-time transformer both apply the crop', async ({
    payload,
  }) => {
    const created = await createImage({ context: { isUploadCropEnabled: true }, payload })

    expect(await readStoredFlag({ id: created.id, payload })).not.toBe(false)
    expect(created.filesize).toBeGreaterThan(0)
    expect(await sharp(path.join(dynamicMediaDir, created.filename!)).metadata()).toMatchObject({
      height: 600,
      width: 800,
    })
  })

  test('should treat a plain read of a dynamic file as an ordinary read, and query parameters as a transform', async ({
    payload,
    restClient,
  }) => {
    const created = await createImage({ payload })
    const filePath = `/${dynamicMediaSlug}/file/${created.filename}` as const

    expect((await restClient.GET(filePath, { auth: false })).status).toBe(200)
    expect((await restClient.GET(`${filePath}?w=100`, { auth: false })).status).toBe(403)
  })

  test('should keep a duplicate dynamic, with its own copy of the original', async ({
    payload,
  }) => {
    const created = await createImage({ payload })

    const copy = await payload.duplicate({ id: created.id, collection: dynamicMediaSlug })

    expect(await readStoredFlag({ id: copy.id, payload })).toBe(false)
    expect(copy.original?.filename).not.toBe(created.original?.filename)
    expect((await readdir(dynamicMediaDir)).sort()).toEqual(
      [created.original?.filename, copy.original?.filename].sort(),
    )
  })

  test('should rename the main file and the stored original of a dynamic document together', async ({
    payload,
  }) => {
    const created = await createImage({ payload })

    const renamed = await payload.renameFile({
      id: created.id,
      collection: dynamicMediaSlug,
      filename: 'renamed.png',
      overrideAccess: true,
    })

    expect(renamed).toMatchObject({
      filename: 'renamed.png',
      original: { filename: 'renamed.png' },
      url: expect.stringMatching(/\/file\/renamed\.png$/),
    })
    expect(await readStoredFlag({ id: created.id, payload })).toBe(false)
    // The version saved before the rename still uses the old file.
    expect((await readdir(dynamicMediaDir)).sort()).toEqual(['photo.png', 'renamed.png'])
  })

  test('should update the default file metadata when the crop changes, without writing a file', async ({
    payload,
  }) => {
    const created = await createImage({ payload })

    const updated = await payload.update({
      id: created.id,
      collection: dynamicMediaSlug,
      data: { _transforms: { crop: { height: 100, width: 200, x: 0, y: 0 } } },
    })

    expect(await readStoredFlag({ id: created.id, payload })).toBe(false)
    expect(updated).toMatchObject({ filename: created.filename, height: 100, width: 200 })
    expect(await readdir(dynamicMediaDir)).toEqual([created.original?.filename])
  })

  test('should store the default file again when the saved crop is removed', async ({
    payload,
  }) => {
    const created = await createImage({ payload })

    const updated = await payload.update({
      id: created.id,
      collection: dynamicMediaSlug,
      data: { _transforms: null },
    })

    expect(await readStoredFlag({ id: created.id, payload })).not.toBe(false)
    expect(updated).toMatchObject({ height: 1600, width: 1600 })
    expect(updated.filesize).toBeGreaterThan(0)
  })

  test('should switch a stored cloud default to the Payload route and retain it on metadata updates', async ({
    payload,
    restClient,
  }) => {
    const created = await createImage({
      _transforms: {},
      collection: publicCloudMediaSlug,
      payload,
      prefix: 'tenant',
    })

    expect(created.url).toMatch(/^https:\/\/files\.example\.test\//)

    const updated = await payload.update({
      id: created.id,
      collection: publicCloudMediaSlug,
      data: { _transforms: { crop: savedCrop } },
    })

    expect(updated.original?.url).toBe(created.original?.url)
    expect(updated.url).toContain(`/api/${publicCloudMediaSlug}/file/photo.png?prefix=tenant`)

    const metadataUpdated = await payload.update({
      id: created.id,
      collection: publicCloudMediaSlug,
      data: {},
    })
    const read = await payload.findByID({ id: created.id, collection: publicCloudMediaSlug })

    expect(metadataUpdated.url).toBe(updated.url)
    expect(read.url).toBe(updated.url)

    const { pathname, search } = new URL(read.url!, 'http://payload.local')
    const response = await restClient.GET(
      `${pathname.replace(/^\/api/, '')}${search}` as `/${string}`,
    )

    expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject({
      height: 600,
      width: 800,
    })
  })

  test('should keep the folder in the URL of a file built at request time, so a file with the same name in another folder is not served', async ({
    payload,
    restClient,
  }) => {
    const otherCrop = { height: 100, width: 100, x: 0, y: 0 }

    await createImage({ collection: publicCloudMediaSlug, payload, prefix: 'a' })
    const second = await createImage({
      _transforms: { crop: otherCrop },
      collection: publicCloudMediaSlug,
      payload,
      prefix: 'b',
    })
    const { pathname, search } = new URL(second.url!, 'http://payload.local')

    await restClient.GET(`${pathname.replace(/^\/api/, '')}${search}` as `/${string}`)

    expect(requestCropCalls).toEqual([{ crop: otherCrop, purpose: 'persisted-default' }])
  })

  test('should keep the Payload route of a file built at request time when only its URL is selected', async ({
    payload,
  }) => {
    const created = await createImage({ collection: publicCloudMediaSlug, payload })

    const read = await payload.findByID({
      id: created.id,
      collection: publicCloudMediaSlug,
      select: { url: true },
    })

    expect(read.url).toBe(created.url)
  })

  test.for([
    ['a saved crop', { crop: savedCrop }],
    ['no saved transforms', null],
  ] as const)(
    'should write a size entry with no stored file for an upload with %s',
    async ([, _transforms], { payload }) => {
      const created = await createImage({ _transforms, payload })

      expect(getCard({ doc: created })).toMatchObject({
        _stored: false,
        filename: 'photo-card.png',
        filesize: null,
        height: null,
        mimeType: null,
        width: null,
      })
      expect(await readdir(dynamicMediaDir)).toEqual([created.original?.filename])
    },
  )

  test.for([
    ['a saved crop', { crop: savedCrop }, savedCrop, 300],
    ['no saved transforms', null, null, 400],
  ] as const)(
    'should build a size from the original, with the size name, for an upload with %s',
    async ([, _transforms, crop, height], { payload, restClient }) => {
      const created = await createImage({ _transforms, payload })

      const card = getCard({ doc: created })
      const { search } = new URL(card.url!, 'http://localhost')
      const response = await restClient.GET(`/${dynamicMediaSlug}/file/${card.filename}${search}`)

      expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject({
        height,
        width: 400,
      })
      expect(requestCropCalls).toEqual([
        { crop, purpose: 'persisted-default', variantName: 'card' },
      ])
    },
  )

  test('should sign a variant with saved edits and request overrides without reading or rewriting its original', async ({
    payload,
    restClient,
  }) => {
    const focalPoint = { x: 75, y: 25 }
    const created = await createImage({
      _transforms: { crop: savedCrop, focalPoint },
      payload,
    })
    const filePath =
      `/${dynamicMediaSlug}/file/${getCard({ doc: created }).filename}?w=200&q=70` as const
    const headers = { 'x-test-sign-image': 'true' }

    expect((await restClient.GET(filePath, { auth: false, headers })).status).toBe(403)
    expect(signedImagePlans).toHaveLength(0)
    expect(sourceReadCalls).toHaveLength(0)

    const response = await restClient.GET(filePath, { headers, redirect: 'manual' })

    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe(
      'https://images.example.test/signed/card?w=200&q=70&signature=fixture-signature',
    )
    expect(signedImagePlans).toHaveLength(1)
    expect(signedImagePlans[0]).toMatchObject({
      crop: savedCrop,
      focalPoint,
      original: {
        filename: created.original?.filename,
        height: 1600,
        width: 1600,
      },
      overrides: { quality: 70, width: 200 },
      preset: {
        name: 'card',
        fit: 'contain',
        height: 300,
        width: 400,
      },
      variantName: 'card',
    })
    expect(requestCropCalls).toEqual([
      { crop: savedCrop, purpose: 'persisted-default', variantName: 'card' },
    ])
    expect(sourceReadCalls).toHaveLength(0)

    const nextFocalPoint = { x: 25, y: 75 }
    const updated = await payload.update({
      id: created.id,
      collection: dynamicMediaSlug,
      data: { _transforms: { crop: savedCrop, focalPoint: nextFocalPoint } },
    })
    const nextResponse = await restClient.GET(filePath, { headers, redirect: 'manual' })

    expect(nextResponse.status).toBe(302)
    expect(signedImagePlans).toHaveLength(2)
    expect(signedImagePlans[1]).toMatchObject({
      crop: savedCrop,
      focalPoint: nextFocalPoint,
      original: signedImagePlans[0]!.original,
      overrides: { quality: 70, width: 200 },
      preset: {
        name: 'card',
        fit: 'contain',
        height: 300,
        width: 400,
      },
      variantName: 'card',
    })
    expect(sourceReadCalls).toHaveLength(0)
    expect(updated.original).toEqual(created.original)
    expect(await readdir(dynamicMediaDir)).toEqual([created.original?.filename])
    expect(await readFile(path.join(dynamicMediaDir, created.original!.filename!))).toEqual(
      await readFile(imageFixture),
    )
  })

  test('should write a size entry with no stored file when an upload stage is planned but does not run', async ({
    payload,
  }) => {
    const created = await createImage({ context: { isUploadStageEnabled: true }, payload })

    expect(await readStoredFlag({ id: created.id, payload })).toBe(false)
    expect(getCard({ doc: created })).toMatchObject({ _stored: false, filename: 'photo-card.png' })
  })

  test('should write a size entry with no stored file when an upload stage that does not own the size runs', async ({
    payload,
  }) => {
    const created = await createImage({
      _transforms: null,
      context: { isUploadStageEnabled: true },
      payload,
    })

    expect(getCard({ doc: created })).toMatchObject({ _stored: false, filename: 'photo-card.png' })
  })

  test('should give a size a free name when another file already uses it', async ({ payload }) => {
    await createImage({ name: 'photo-card.png', payload })

    const created = await createImage({ payload })

    expect(getCard({ doc: created }).filename).toBe('photo-card-1.png')
  })

  test('should name a size with no extension when the original has none', async ({ payload }) => {
    const created = await createImage({ name: 'photo', payload })

    expect(getCard({ doc: created }).filename).toBe('photo-card')
  })

  test('should rename a size with no stored file with the document', async ({ payload }) => {
    const created = await createImage({ payload })

    const renamed = await renameFileOperation({
      id: created.id,
      collection: payload.collections[dynamicMediaSlug],
      filename: 'hero.png',
      overrideAccess: true,
      req: await createPayloadRequest({ payload }),
    })

    expect(renamed.variants?.card).toMatchObject({ _stored: false, filename: 'hero-card.png' })
  })

  test('should replace the size entries when a new file is uploaded', async ({ payload }) => {
    const created = await createImage({ payload })
    const bytes = await readFile(imageFixture)

    const updated = await payload.update({
      id: created.id,
      collection: dynamicMediaSlug,
      data: {},
      file: { name: 'other.png', data: bytes, mimetype: 'image/png', size: bytes.length },
    })

    expect(updated.variants?.card?.filename).toBe('other-card.png')
  })
})
