/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.for"] }] -- Tests use the shared fixture wrapper. */
import type { CollectionSlug, Payload, File as PayloadFile } from 'payload'

import { initI18n } from '@payloadcms/translations'
import { zhTw } from '@payloadcms/translations/languages/zhTw'
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { getFileByPath } from 'payload'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { test } from '../__helpers/int/vitest.js'
import { recordedWatermarkRuns } from './hookVariantFixtures.js'
import {
  convertedVariantMediaSlug,
  hookVariantMediaSlug,
  outsideFitMediaSlug,
  requestVariantsMediaSlug,
  resizePreviewMediaSlug,
  severalOwnersMediaSlug,
  transformerMediaSlug,
  unstoredRequestVariantsMediaSlug,
  usersSlug,
  variantMediaSlug,
} from './shared.js'
import {
  fileRequestEvents,
  pdfOwnerRequestCalls,
  resetTransformerCallCounts,
  resetTransformerMediaHookCallCounts,
  transformerCallCounts,
  transformerMediaHookCallCounts,
} from './transformerFixtures.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const originalPdfText = fs.readFileSync(path.resolve(dirname, '../uploads/test-pdf.pdf'), 'utf-8')

let restClient: RESTClient
let payload: Payload

const uploadFixture = async ({
  collection = transformerMediaSlug,
  context,
  file,
  fixture = 'test-pdf.pdf',
}: {
  collection?: string
  context?: Record<string, unknown>
  file?: PayloadFile
  fixture?: string
} = {}) =>
  (await payload.create({
    collection: collection as CollectionSlug,
    context,
    data: {},
    file: file ?? (await getFileByPath(path.resolve(dirname, `../uploads/${fixture}`))),
    overrideAccess: true,
  })) as unknown as {
    filename: string
    filesize: number
    id: number | string
    mimeType: string
    original?: { url?: string }
    url: string
  }

// D1 allows 100 bound parameters per query, and an update of a several-owners document binds every
// column twice
const severalOwnersUpdateOptions: Parameters<typeof test.options>[1] = {
  db: (adapter) => adapter !== 'd1',
}

test.suite('Upload transformers', { config: './config.ts' }, () => {
  test.beforeEach(async ({ payload: payloadInstance, restClient: restClientInstance }) => {
    payload = payloadInstance
    restClient = restClientInstance
    resetTransformerCallCounts()

    await restClient.login({ slug: usersSlug })
  })

  test('applies native fit and Sharp position, padding, and small-image options to variants', async () => {
    const data = await sharp({
      create: { background: '#ff0000', channels: 3, height: 32, width: 64 },
    })
      .composite([
        {
          input: { create: { background: '#0000ff', channels: 3, height: 32, width: 32 } },
          left: 32,
          top: 0,
        },
      ])
      .png()
      .toBuffer()
    const collection = 'sharp-image-sizes'
    const doc = await payload.create({
      collection,
      data: { _transforms: { focalPoint: { x: 100, y: 50 } } },
      file: { name: 'sharp-sizes.png', data, mimetype: 'image/png', size: data.length },
      overrideAccess: true,
    })

    expect(doc.variants).toMatchObject({
      preview: { width: 24, height: 12 },
      padded: { width: 24, height: 24 },
      stretched: { width: 24, height: 24 },
      leftCrop: { width: 24, height: 24 },
      focalCrop: { width: 24, height: 24 },
    })

    const smallImageDoc = await payload.create({
      collection: 'sharp-small-images',
      data: { _transforms: { focalPoint: { x: 100, y: 50 } } },
      file: { name: 'sharp-small-sizes.png', data, mimetype: 'image/png', size: data.length },
      overrideAccess: true,
    })

    expect(smallImageDoc.variants).toMatchObject({
      skipped: { filename: null },
      retained: {
        width: 64,
        height: 32,
        mimeType: 'image/webp',
        filename: expect.stringMatching(/\.webp$/),
      },
      retainedCover: { width: 48, height: 24 },
      enlarged: { width: 96, height: 48 },
    })

    const pixel = async ({
      filename,
      left,
      top,
    }: {
      filename?: null | string
      left: number
      top: number
    }) => {
      expect(filename).toBeTruthy()
      const response = await restClient.GET(`/${collection}/file/${filename}`)
      expect(response.status).toBe(200)
      const result = await sharp(Buffer.from(await response.arrayBuffer()))
        .extract({ left, top, height: 1, width: 1 })
        .removeAlpha()
        .raw()
        .toBuffer()
      return [...result]
    }

    expect(await pixel({ filename: doc.variants?.padded?.filename, left: 2, top: 2 })).toEqual([
      255, 255, 255,
    ])
    expect(await pixel({ filename: doc.variants?.padded?.filename, left: 2, top: 20 })).toEqual([
      255, 0, 0,
    ])
    expect(await pixel({ filename: doc.variants?.stretched?.filename, left: 2, top: 10 })).toEqual([
      255, 0, 0,
    ])
    expect(await pixel({ filename: doc.variants?.leftCrop?.filename, left: 20, top: 2 })).toEqual([
      255, 0, 0,
    ])
    expect(await pixel({ filename: doc.variants?.focalCrop?.filename, left: 2, top: 2 })).toEqual([
      0, 0, 255,
    ])
  })

  test('fits a Sharp variant outside the frame with a saved focal point', async () => {
    const doc = await payload.create({
      collection: outsideFitMediaSlug,
      data: { _transforms: { focalPoint: { x: 100, y: 50 } } },
      file: await getFileByPath(path.resolve(dirname, '../uploads/small.png')),
      overrideAccess: true,
    })

    expect(doc._transforms).toMatchObject({ focalPoint: { x: 100, y: 50 } })
    expect(doc.variants).toMatchObject({
      cover: { width: 40, height: 40 },
      outside: { width: 160, height: 40 },
    })
  })

  test('uses oriented dimensions to decide whether to retain a smaller image', async () => {
    const data = await sharp({
      create: { background: '#ac3751', channels: 3, height: 32, width: 64 },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const doc = await payload.create({
      collection: 'sharp-small-images',
      data: {},
      file: { name: 'oriented.jpg', data, mimetype: 'image/jpeg', size: data.length },
      overrideAccess: true,
    })

    expect(doc.variants?.retainedCover).toMatchObject({ width: 32, height: 64 })
  })

  test('uses displayed dimensions for default and explicit small-image skip', async () => {
    const data = await sharp({
      create: { background: '#ac3751', channels: 3, height: 32, width: 64 },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const doc = await payload.create({
      collection: 'sharp-image-quality',
      data: {},
      file: { name: 'oriented-skip.jpg', data, mimetype: 'image/jpeg', size: data.length },
      overrideAccess: true,
    })

    expect(doc.variants).toMatchObject({
      defaultSize: { filename: null },
      skipSmaller: { filename: null },
      qualitySize: { filename: null },
    })
  })

  test('applies Sharp quality to the source format or a requested format', async () => {
    const data = await sharp({
      create: { background: '#ac3751', channels: 3, height: 32, width: 64 },
    })
      .jpeg({ quality: 96 })
      .toBuffer()
    const collection = 'sharp-image-quality'
    const doc = await payload.create({
      collection,
      data: {},
      file: { name: 'sharp-quality.jpg', data, mimetype: 'image/jpeg', size: data.length },
      overrideAccess: true,
    })
    const jpeg = doc.variants?.qualityOnly
    const webp = doc.variants?.providerFormat
    const legacy = doc.variants?.legacyJpegFormat
    const avif = doc.variants?.avifFormat

    expect(jpeg).toMatchObject({
      mimeType: 'image/jpeg',
      filename: expect.stringMatching(/\.jpe?g$/),
    })
    expect(webp).toMatchObject({
      mimeType: 'image/webp',
      filename: expect.stringMatching(/\.webp$/),
    })
    expect(avif).toMatchObject({
      mimeType: 'image/avif',
      filename: expect.stringMatching(/\.avif$/),
    })

    const read = async ({ filename }: { filename?: null | string }) => {
      const response = await restClient.GET(`/${collection}/file/${filename}`)
      expect(response.status).toBe(200)
      return Buffer.from(await response.arrayBuffer())
    }

    expect(await read({ filename: jpeg?.filename })).toEqual(
      await sharp(data).jpeg({ quality: 20 }).toBuffer(),
    )
    expect(await read({ filename: webp?.filename })).toEqual(
      await sharp(data).webp({ quality: 37 }).toBuffer(),
    )
    expect(await read({ filename: legacy?.filename })).toEqual(
      await sharp(data).jpeg({ quality: 28 }).toBuffer(),
    )
    expect(await read({ filename: avif?.filename })).toEqual(
      await sharp(data).avif({ quality: 55 }).toBuffer(),
    )
  })

  test.describe('File transformers', () => {
    test.for(['webp', 'avif'] as const)(
      'should keep $0 files unchanged on a collection without transformers',
      async (format) => {
        const collection = 'plain-attachments'
        const data = await sharp({
          create: { background: '#860a17', channels: 3, height: 32, width: 48 },
        })
          .toFormat(format, { quality: 95 })
          .toBuffer()

        const doc = await uploadFixture({
          collection,
          file: {
            name: `attachment.${format}`,
            data,
            mimetype: `image/${format}`,
            size: data.length,
          },
        })
        const response = await restClient.GET(`/${collection}/file/${doc.filename}?width=12`)

        expect(response.status).toBe(200)
        expect(Buffer.from(await response.arrayBuffer())).toEqual(data)
        expect(transformerCallCounts.dynamicOnlySharp).toBe(0)
      },
    )

    test.for([
      {
        name: 'the original file without a recognized query',
        expected: originalPdfText,
        query: '',
      },
      {
        name: 'a single-stage transform',
        expected: `${originalPdfText}-suffix`,
        query: 'suffix=1',
      },
      {
        name: 'every eligible stage in declaration order',
        expected: `${originalPdfText}-suffix`.toUpperCase(),
        query: 'suffix=1&uppercase=1',
      },
      {
        name: 'a transform from the full source despite a Range header',
        expected: `${originalPdfText}-suffix`,
        headers: { Range: 'bytes=0-9' },
        query: 'suffix=1',
      },
    ])('should serve $name', async ({ expected, headers, query }) => {
      const doc = await uploadFixture()

      const response = await restClient.GET(
        `/${transformerMediaSlug}/file/${doc.filename}?${query}`,
        { headers },
      )

      expect(response.status).toBe(200)
      expect(await response.text()).toBe(expected)
    })

    test('should return a redirect from a transformer that never touches the source', async () => {
      const doc = await uploadFixture()

      const response = await restClient.GET(
        `/${transformerMediaSlug}/file/${doc.filename}?redirect=1`,
        { redirect: 'manual' },
      )

      expect(response.status).toBe(302)
      expect(response.headers.get('Location')).toBe('https://example.com/redirected')
      expect(transformerCallCounts.redirect).toBe(1)
    })

    test('should preserve the accumulator when a stage returns continue without a replacement', async () => {
      const doc = await uploadFixture()

      const response = await restClient.GET(
        `/${transformerMediaSlug}/file/${doc.filename}?suffix=1&noop=1`,
      )

      expect(response.status).toBe(200)
      expect(await response.text()).toBe(`${originalPdfText}-suffix`)
      expect(transformerCallCounts.noop).toBe(1)
    })

    test.for([
      { name: 'throws', counter: 'throwing', query: 'throwerror=1' },
      {
        name: 'consumes its source and then throws',
        counter: 'sourceConsumingError',
        query: 'sourceerror=1',
      },
      {
        name: 'consumes its source but returns no response',
        counter: 'consumeWithoutResponse',
        query: 'consumenoresponse=1',
      },
    ] as const)(
      'should abort the pipeline with 500 when a transformer $name',
      async ({ counter, query }) => {
        const doc = await uploadFixture()

        const response = await restClient.GET(
          `/${transformerMediaSlug}/file/${doc.filename}?${query}`,
        )

        expect(response.status).toBe(500)
        expect(transformerCallCounts[counter]).toBe(1)
      },
    )

    test('should return 404 for a filename with no matching upload document', async () => {
      const response = await restClient.GET(
        `/${transformerMediaSlug}/file/does-not-exist.html?suffix=1`,
      )

      expect(response.status).toBe(404)
    })

    test('should allow an anonymous ordinary read but deny an anonymous dynamic-transform request', async () => {
      const doc = await uploadFixture()

      const ordinaryRead = await restClient.GET(`/${transformerMediaSlug}/file/${doc.filename}`, {
        auth: false,
      })
      expect(ordinaryRead.status).toBe(200)

      const transformRead = await restClient.GET(
        `/${transformerMediaSlug}/file/${doc.filename}?suffix=1`,
        { auth: false },
      )
      expect(transformRead.status).toBe(403)
      // A denied request never reaches the transformer pipeline at all.
      expect(transformerCallCounts.appendSuffix).toBe(0)
    })

    test('should return 403, not 404, for an anonymous dynamic-transform request against a non-existent filename', async () => {
      const response = await restClient.GET(
        `/${transformerMediaSlug}/file/does-not-exist.html?suffix=1`,
        { auth: false },
      )

      expect(response.status).toBe(403)
    })

    test('should return 403 for a dynamic-transform request with a non-matching prefix, matching the existing checkFileAccess-only path', async () => {
      const doc = await uploadFixture()

      const response = await restClient.GET(
        `/${transformerMediaSlug}/file/${doc.filename}?suffix=1&prefix=nonexistent`,
      )

      expect(response.status).toBe(403)
    })

    test('should never persist dynamic output: no document-mutation hook fires for a transform request', async () => {
      const doc = await uploadFixture()
      resetTransformerMediaHookCallCounts()

      await restClient.GET(`/${transformerMediaSlug}/file/${doc.filename}?suffix=1&uppercase=1`)

      expect(transformerMediaHookCallCounts).toEqual({
        afterChange: 0,
        beforeChange: 0,
        beforeDelete: 0,
      })
    })

    test.describe('read access modes', () => {
      const note: PayloadFile = {
        name: 'note.txt',
        data: Buffer.from('note'),
        mimetype: 'text/plain',
        size: 4,
      }

      test.for([
        {
          name: 'should not run canTransform when read access is denied in both modes',
          denied: ['plain', 'transform'],
          events: ['access:transform', 'access:plain'],
          query: 'suffix=1',
          status: 403,
        },
        {
          name: 'should check transform access before canTransform and transform when only it is allowed',
          denied: ['plain'],
          events: ['access:transform', 'canTransform'],
          expected: `${originalPdfText}-suffix`,
          query: 'suffix=1',
          status: 200,
        },
        {
          name: 'should serve the retained original through ordinary read access',
          denied: ['transform'],
          events: ['access:plain'],
          expected: originalPdfText,
          query: '',
          status: 200,
        },
        {
          name: 'should deny the retained original when ordinary read access is denied',
          denied: ['plain'],
          events: ['access:plain'],
          query: '',
          status: 403,
        },
        {
          name: 'should check only ordinary read access when no transformer matches the MIME type',
          denied: ['transform'],
          events: ['access:plain'],
          expected: 'note',
          file: note,
          query: 'suffix=1',
          status: 200,
        },
      ])('$name', async ({ denied, events, expected, file, query, status }) => {
        const doc = await uploadFixture({ file })
        const headers = Object.fromEntries(
          denied.map((accessMode) => [`x-deny-${accessMode}-read`, 'true']),
        )

        const response = await restClient.GET(
          `/${transformerMediaSlug}/file/${doc.filename}?${query}`,
          { headers },
        )

        const body = status === 200 ? await response.text() : undefined

        expect(response.status).toBe(status)
        expect(body).toBe(expected)
        expect(fileRequestEvents).toEqual(events)
      })

      test('should return 403, not 404, for a missing file when ordinary read access is denied', async () => {
        const response = await restClient.GET(
          `/${transformerMediaSlug}/file/does-not-exist.html?suffix=1`,
          { headers: { 'x-deny-plain-read': 'true' } },
        )

        expect(response.status).toBe(403)
      })
    })

    test.for([
      {
        name: 'the returned file name and type when the output bytes have no detectable type',
        expected: { filename: 'report.csv', filesize: 4, mimeType: 'text/csv' },
        output: () => new File(['a\n1\n'], 'report.csv', { type: 'text/csv' }),
      },
      {
        name: 'the detected type over a stale name and type on the returned file',
        expected: { filename: 'data.png', mimeType: 'image/png' },
        output: () =>
          new File([fs.readFileSync(path.resolve(dirname, '../uploads/small.png'))], 'data.json', {
            type: 'application/json',
          }),
      },
      {
        name: 'the upload name and type when the returned file declares neither',
        expected: { filename: 'data.json', mimeType: 'application/json' },
        output: () => new File(['{"a":2}'], ''),
      },
    ])('should store $name', async ({ expected, output }) => {
      const doc = await uploadFixture({
        context: { transformedFile: output() },
        file: {
          name: 'data.json',
          data: Buffer.from('{"a":1}'),
          mimetype: 'application/json',
          size: 7,
        },
      })

      expect(doc).toMatchObject(expected)
    })
  })

  test.describe('Sharp dynamic resizing', () => {
    test.for([
      // image.png is 1600x1600, small.png is 320x80.
      { name: 'by width only', expected: { height: 200, width: 200 }, query: 'width=200' },
      { name: 'by height only', expected: { height: 100, width: 100 }, query: 'height=100' },
      {
        name: 'by width and height together',
        expected: { height: 150, width: 300 },
        query: 'width=300&height=150',
      },
      {
        name: 'up a smaller image by default',
        expected: { width: 640 },
        fixture: 'small.png',
        query: 'width=640',
      },
      {
        name: 'without upscaling when withoutEnlargement=true is requested',
        expected: { width: 320 },
        fixture: 'small.png',
        query: 'width=640&withoutEnlargement=true',
      },
      {
        // Scale is max(100 / 320, 100 / 80) = 1.25.
        name: 'to cover the requested box when fit is outside',
        collection: outsideFitMediaSlug,
        expected: { height: 100, width: 400 },
        fixture: 'small.png',
        query: 'width=100&height=100',
      },
      {
        name: 'nothing when only unrelated query keys are present',
        expected: { height: 1600, width: 1600 },
        query: 'draft=true',
      },
    ])(
      'should resize $name',
      async ({ collection = resizePreviewMediaSlug, expected, fixture = 'image.png', query }) => {
        const doc = await uploadFixture({ collection, fixture })

        const response = await restClient.GET(`/${collection}/file/${doc.filename}?${query}`)

        expect(response.status).toBe(200)
        expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject(
          expected,
        )
      },
    )

    test('should replace the source representation headers on a resized response', async () => {
      const doc = await uploadFixture({ collection: resizePreviewMediaSlug, fixture: 'image.png' })

      const response = await restClient.GET(
        `/${resizePreviewMediaSlug}/file/${doc.filename}?width=200`,
      )
      const body = await response.arrayBuffer()

      expect(response.headers.get('content-type')).toBe('image/png')
      expect(response.headers.get('content-length')).toBe(String(body.byteLength))
      expect(response.headers.get('etag')).toBeNull()
      expect(response.headers.get('last-modified')).toBeNull()
      expect(response.headers.get('accept-ranges')).toBeNull()
    })

    // A repeated `?width=` query parameter is covered at the unit level
    // (parseDynamicResize.spec.ts) — RESTClient's
    // qs-based query parsing collapses duplicate keys to the last value before
    // the request is ever sent, so it cannot be exercised through this client.
    test.for([
      {
        name: '400 for an invalid resize parameter',
        collection: resizePreviewMediaSlug,
        query: 'width=not-a-number',
        status: 400,
      },
      {
        // The requested box is within every limit, but scale max(100 / 320, 4096 / 80) = 51.2
        // renders 16384x4096 — 4x the default maxWidth and maxPixels.
        name: '400 when fit outside would overflow the configured maximum along one axis',
        collection: outsideFitMediaSlug,
        fixture: 'small.png',
        query: 'width=100&height=4096',
        status: 400,
      },
      {
        name: '416 for a Range header on a recognized dynamic resize request',
        collection: resizePreviewMediaSlug,
        headers: { Range: 'bytes=0-99' },
        query: 'width=200',
        status: 416,
      },
    ])(
      'should return $name',
      async ({ collection, fixture = 'image.png', headers, query, status }) => {
        const doc = await uploadFixture({ collection, fixture })

        const response = await restClient.GET(`/${collection}/file/${doc.filename}?${query}`, {
          headers,
        })

        expect(response.status).toBe(status)
      },
    )

    test('should never persist dynamic output: the stored file is byte-identical before and after a resize request', async () => {
      const doc = await uploadFixture({ collection: resizePreviewMediaSlug, fixture: 'image.png' })
      const storedFilePath = path.resolve(dirname, './media', doc.filename)
      const beforeHash = createHash('sha256').update(fs.readFileSync(storedFilePath)).digest('hex')

      const response = await restClient.GET(
        `/${resizePreviewMediaSlug}/file/${doc.filename}?width=200`,
      )
      expect(response.status).toBe(200)

      const afterHash = createHash('sha256').update(fs.readFileSync(storedFilePath)).digest('hex')
      expect(afterHash).toBe(beforeHash)
    })
  })

  test.describe('Collection-level Sharp transformers', () => {
    test('should generate variants configured on a Sharp instance registered after dynamic-only ones', async () => {
      const doc = (await uploadFixture({
        collection: variantMediaSlug,
        fixture: 'image.png',
      })) as unknown as {
        variants: { thumbnail: { filename: null | string; width: null | number } }
      }

      expect(doc.variants.thumbnail.filename).toBe('image-100x100.png')
      expect(doc.variants.thumbnail.width).toBe(100)
    })

    test('should not run an upload through Sharp instances that do not own its collection', async () => {
      await uploadFixture({ collection: variantMediaSlug, fixture: 'image.png' })

      expect(transformerCallCounts.dynamicOnlySharp).toBe(0)
    })

    test('should store only the original when another transformer registered the collection variants', async () => {
      const crop = { height: 20, width: 30, x: 0, y: 0 }

      const doc = (await payload.create({
        collection: requestVariantsMediaSlug,
        data: { _transforms: { crop } },
        file: await getFileByPath(path.resolve(dirname, 'image.png')),
        overrideAccess: true,
      })) as unknown as {
        filename: string
        height: number
        original?: { filename?: string }
        width: number
      }

      expect(transformerCallCounts.dynamicOnlySharp).toBe(0)
      expect(doc.filename).toBe(doc.original?.filename)
      expect(doc).toMatchObject({ height: crop.height, width: crop.width })
    })

    test.for([
      { name: 'it does not handle the MIME type', context: {}, fixture: '../uploads/image.jpg' },
      {
        name: 'it declines this file at request time',
        context: { declineRequestVariants: true },
        fixture: 'image.png',
      },
    ])(
      'should apply the crop with Sharp when the variants owner cannot build the file at request because $name',
      async ({ context, fixture }, { payload }) => {
        const crop = { height: 20, width: 30, x: 0, y: 0 }

        const doc = (await payload.create({
          collection: requestVariantsMediaSlug,
          context,
          data: { _transforms: { crop } },
          file: await getFileByPath(path.resolve(dirname, fixture)),
          overrideAccess: true,
        })) as unknown as { _stored?: boolean | null; height: number; width: number }

        expect(transformerCallCounts.dynamicOnlySharp).toBeGreaterThan(0)
        expect(doc._stored).not.toBe(false)
        expect(doc).toMatchObject({ height: crop.height, width: crop.width })
      },
    )

    test('should apply the crop when the configured Sharp transformer is copied', async () => {
      const crop = { height: 20, width: 30, x: 0, y: 0 }

      const doc = await payload.create({
        collection: transformerMediaSlug,
        data: { _transforms: { crop } },
        file: await getFileByPath(path.resolve(dirname, 'image.png')),
        overrideAccess: true,
      })

      expect(transformerCallCounts.dynamicOnlySharp).toBeGreaterThan(0)
      expect(doc).toMatchObject({ height: crop.height, width: crop.width })
    })

    test('should save a stored variant whose format is not in the upload MIME types', async () => {
      const doc = (await uploadFixture({
        collection: convertedVariantMediaSlug,
        context: { isWatermarkStageEnabled: true },
        fixture: 'image.png',
      })) as unknown as { variants: { webp: { filename: null | string; mimeType: null | string } } }

      expect(doc.variants.webp).toMatchObject({
        filename: 'image-50x50.webp',
        mimeType: 'image/webp',
      })
      // The later stages get the size as a WebP file: the main file, then the size.
      expect(recordedWatermarkRuns.map(({ type }) => type)).toEqual(['image/png', 'image/webp'])
    })

    // These collections use distinct instances with the same slug.
    test.for([
      {
        name: 'the instance configured for variant media',
        collection: variantMediaSlug,
        variants: { thumbnail: { height: 100, width: 100 } },
      },
      {
        name: 'the instance configured for hook media',
        collection: hookVariantMediaSlug,
        variants: { card: { height: 300, width: 300 }, thumbnail: { height: 100, width: 100 } },
      },
    ])(
      'should apply a saved crop with only $name',
      async ({ collection, variants }, { payload }) => {
        const doc = await payload.create({
          collection: collection as CollectionSlug,
          data: { _transforms: { crop: { height: 800, width: 800, x: 0, y: 0 } } },
          file: await getFileByPath(path.resolve(dirname, 'image.png')),
          overrideAccess: true,
        })

        expect(doc).toMatchObject({ height: 800, variants, width: 800 })
      },
    )

    // No upload stage applies the saved key, and the request-time owners cannot apply it either.
    test.for([
      {
        name: 'no original can be stored',
        collection: unstoredRequestVariantsMediaSlug,
        fixture: 'image.png',
        key: 'crop',
        message:
          'No configured transformer applies this key at upload. "request-variants" builds the image/png variants of "unstored-request-variants-media" on request, and the original file is not stored.',
        transforms: { crop: { height: 20, width: 30, x: 0, y: 0 } },
      },
      {
        name: 'they do not apply it at request time',
        collection: severalOwnersMediaSlug,
        fixture: '../uploads/test-pdf.pdf',
        key: 'pageRange',
        message:
          'No configured transformer applies this key at upload. "pdf-preview" and "pdf-cover" build the application/pdf variants of "several-owners-media" on request, but do not apply this key at request time.',
        transforms: { pageRange: { endPage: 1, startPage: 1 } },
      },
      // `zhTw` is not a BCP 47 tag, so the owners must be joined with the language's own tag.
      {
        name: 'they do not apply it at request time, in a language whose key is not a BCP 47 tag',
        collection: severalOwnersMediaSlug,
        fixture: '../uploads/test-pdf.pdf',
        key: 'pageRange',
        language: 'zhTw' as const,
        message:
          '沒有已設定的轉換器會在上傳時套用此鍵。"pdf-preview"和"pdf-cover" 會在請求時產生 "several-owners-media" 的 application/pdf 變體，但不會在請求時套用此鍵。',
        transforms: { pageRange: { endPage: 1, startPage: 1 } },
      },
    ])(
      'should name the request-time owners when a key is saved and $name',
      async ({ collection, fixture, key, language = 'en', message, transforms }, { payload }) => {
        const i18n = await initI18n({
          config: {
            ...payload.config.i18n,
            supportedLanguages: { ...payload.config.i18n.supportedLanguages, zhTw },
          },
          context: 'api',
          language,
        })

        await expect(
          payload.create({
            collection: collection as CollectionSlug,
            data: { _transforms: transforms },
            file: await getFileByPath(path.resolve(dirname, fixture)),
            overrideAccess: true,
            req: { i18n },
          }),
        ).rejects.toMatchObject({
          data: { errors: [expect.objectContaining({ message, path: `_transforms.${key}` })] },
          status: 400,
        })
      },
    )
  })

  test.describe('Several variants owners', () => {
    type SeveralOwnersDoc = {
      variants: Record<
        'badge' | 'cover' | 'preview' | 'square' | 'thumbnail',
        { _stored?: boolean | null; filename?: null | string; width?: null | number } | null
      >
    }

    test("should store Sharp's image variants when a request-time owner makes variants for PDFs", async () => {
      const doc = (await uploadFixture({
        collection: severalOwnersMediaSlug,
        fixture: 'image.png',
      })) as unknown as SeveralOwnersDoc

      expect(doc.variants.thumbnail).toMatchObject({ filename: 'image-100x100.png', width: 100 })
      expect(doc.variants.thumbnail?._stored).not.toBe(false)
      // No owner makes `preview` for PNGs, so it has no file and is not built at request time.
      expect(doc.variants.preview).toMatchObject({ url: null })
      expect(doc.variants.preview?.filename ?? null).toBeNull()
      expect(doc.variants.preview?._stored ?? null).toBeNull()
    })

    test('should not give a request-time variant the name of a variant that the same upload stored', async () => {
      const doc = (await uploadFixture({
        collection: severalOwnersMediaSlug,
        fixture: 'image.png',
      })) as unknown as SeveralOwnersDoc

      expect(doc.variants.square).toMatchObject({ filename: 'image-badge.png', width: 50 })
      expect(doc.variants.badge).toMatchObject({ _stored: false })
      expect(doc.variants.badge?.filename).toMatch(/^image-badge-\d+\.png$/)
    })

    test("should save request-time entries for a PDF only for the request-time owner's variants", async () => {
      const doc = (await uploadFixture({
        collection: severalOwnersMediaSlug,
        fixture: 'test-pdf.pdf',
      })) as unknown as SeveralOwnersDoc

      expect(doc.variants.preview).toMatchObject({
        _stored: false,
        filename: expect.stringMatching(/-preview\.pdf$/),
      })
      expect(doc.variants.thumbnail?._stored).not.toBe(false)
      expect(doc.variants.thumbnail?.filename ?? null).toBeNull()
    })

    test.for([
      { slug: 'pdf-preview', variantName: 'preview' },
      { slug: 'pdf-cover', variantName: 'cover' },
    ] as const)(
      'should run only the owner of the requested $variantName variant when two request-time owners make variants for PDFs',
      async ({ slug, variantName }) => {
        const doc = (await uploadFixture({
          collection: severalOwnersMediaSlug,
          fixture: 'test-pdf.pdf',
        })) as unknown as SeveralOwnersDoc
        const variantFilename = doc.variants[variantName]?.filename

        expect(variantFilename).toBeTruthy()

        const response = await restClient.GET(`/${severalOwnersMediaSlug}/file/${variantFilename}`)

        expect(response.status).toBe(200)
        expect(await response.text()).toBe(originalPdfText)
        expect(pdfOwnerRequestCalls).toEqual([{ slug, variantName }])
      },
    )

    test("should still run another owner that applies a saved key when a PDF's variant is requested", async () => {
      const doc = (await uploadFixture({
        collection: severalOwnersMediaSlug,
        fixture: 'test-pdf.pdf',
      })) as unknown as SeveralOwnersDoc
      const coverOwner = (
        payload.collections[severalOwnersMediaSlug].config.upload.transformers ?? []
      ).find(({ slug }) => slug === 'pdf-cover')!
      const canTransform = vi
        .spyOn(coverOwner, 'canTransform')
        .mockImplementation(({ purpose }) =>
          purpose === 'persisted-default'
            ? { canTransform: true, handledTransformKeys: ['focalPoint'] }
            : false,
        )

      try {
        const response = await restClient.GET(
          `/${severalOwnersMediaSlug}/file/${doc.variants.preview?.filename}`,
        )

        expect(response.status).toBe(200)
        expect(pdfOwnerRequestCalls).toEqual([
          { slug: 'pdf-preview', variantName: 'preview' },
          { slug: 'pdf-cover', variantName: 'preview' },
        ])
      } finally {
        canTransform.mockRestore()
      }
    })

    test.options(
      "should restore a PDF version when Sharp's variants have no owner for PDFs",
      severalOwnersUpdateOptions,
      async () => {
        const created = await uploadFixture({
          collection: severalOwnersMediaSlug,
          fixture: 'test-pdf.pdf',
        })

        await payload.update({
          id: created.id,
          collection: severalOwnersMediaSlug,
          data: {},
          overrideAccess: true,
        })

        const { docs: versions } = await payload.findVersions({
          collection: severalOwnersMediaSlug,
          overrideAccess: true,
          sort: 'createdAt',
          where: { parent: { equals: created.id } },
        })

        const restored = (await payload.restoreVersion({
          id: versions[0]!.id,
          collection: severalOwnersMediaSlug,
          overrideAccess: true,
        })) as unknown as SeveralOwnersDoc

        expect(restored.variants.preview).toMatchObject({
          _stored: false,
          filename: expect.stringMatching(/-preview\.pdf$/),
        })
        expect(restored.variants.thumbnail?.filename ?? null).toBeNull()
      },
    )

    test.options(
      'should clear the request-time marker of a variant that a new image saves as null',
      severalOwnersUpdateOptions,
      async () => {
        const pdf = await uploadFixture({
          collection: severalOwnersMediaSlug,
          fixture: 'test-pdf.pdf',
        })

        const image = (await payload.update({
          id: pdf.id,
          collection: severalOwnersMediaSlug,
          data: {},
          file: await getFileByPath(path.resolve(dirname, 'image.png')),
          overrideAccess: true,
        })) as unknown as SeveralOwnersDoc

        expect(image.variants.thumbnail).toMatchObject({ filename: 'image-100x100.png' })
        expect(image.variants.preview).toMatchObject({ filename: null, url: null })
        expect(image.variants.preview?._stored ?? null).toBeNull()
      },
    )
  })
})
