import type { PayloadRequest } from 'payload'

import type { SharpOptions } from 'sharp'

import { readFileSync } from 'fs'
import path from 'path'
import { createFileSource } from 'payload/internal'
import sharp from 'sharp'
import { fileURLToPath } from 'url'
import { describe, expect, it } from 'vitest'

import type { SharpCollectionConfig, SharpDependency } from './types.js'

import { createTransformFile } from './transformFile.js'
import { getDecodedFrameCount } from './getDecodedFrameCount.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
// 200x200, 44 frames.
const animatedWebp = readFileSync(path.resolve(dirname, '../../../test/uploads/animated.webp'))
// Two 100x100 pages: red first, blue second.
const twoPageTiff = readFileSync(path.resolve(dirname, '../../../test/uploads/two-page.tiff'))
// Two pages of different sizes: 100x100 first, 1000x1000 second.
const mixedSizeTwoPageTiff = readFileSync(
  path.resolve(dirname, '../../../test/uploads/mixed-size-two-page.tiff'),
)
// Three pages of different sizes: 100x100 first, 1000x500 second and third.
const mixedSizeThreePageTiff = readFileSync(
  path.resolve(dirname, '../../../test/uploads/mixed-size-three-page.tiff'),
)

// Renders the English `upload:imageExceedsMaxInputPixels*` templates, which is
// all the refusal assertions below read from the request.
const translate = (key: string, vars: Record<string, number>): string =>
  key.endsWith('Frames')
    ? `Uploaded image is ${vars.width}x${vars.height} across ${vars.frameCount} frames (${vars.sourcePixels} pixels), which exceeds the maximum input size of ${vars.maxInputPixels} pixels.`
    : `Uploaded image is ${vars.width}x${vars.height} (${vars.sourcePixels} pixels), which exceeds the maximum input size of ${vars.maxInputPixels} pixels.`

const makeReq = (): PayloadRequest => ({ t: translate }) as unknown as PayloadRequest

const toBuffer = async (file: File): Promise<Buffer> => Buffer.from(await file.arrayBuffer())

const runMain = ({
  doc = {},
  file,
  maxInputPixels,
  sharpConfig,
  sharpDependency = sharp,
}: {
  doc?: Record<string, unknown>
  file: File
  maxInputPixels?: number
  sharpConfig: SharpCollectionConfig
  sharpDependency?: SharpDependency
}) => {
  const source = createFileSource({ file })

  return createTransformFile({
    collections: { media: sharpConfig },
    maxInputPixels,
    sharpDependency,
  })({
    collectionSlug: 'media',
    doc,
    file,
    options: undefined,
    originalDoc: doc,
    originalSource: source,
    req: makeReq(),
    source,
  })
}

const makeImageBuffer = async ({
  background = { b: 0, g: 128, r: 255 },
  height,
  width,
}: {
  background?: { b: number; g: number; r: number }
  height: number
  width: number
}): Promise<Buffer> =>
  sharp({ create: { background, channels: 3, height, width } })
    .png()
    .toBuffer()

const sampleRawPixel = ({
  data,
  info,
  x,
  y,
}: {
  data: Buffer
  info: { channels: number; width: number }
  x: number
  y: number
}): { b: number; g: number; r: number } => {
  const idx = (y * info.width + x) * info.channels
  return { b: data[idx + 2]!, g: data[idx + 1]!, r: data[idx]! }
}

describe('createTransformFile', () => {
  describe('main (transformMain)', () => {
    it('should trim uniform-colour padding from the main file', async () => {
      const square = await makeImageBuffer({
        background: { b: 0, g: 0, r: 0 },
        height: 20,
        width: 20,
      })
      const framed = await sharp({
        create: { background: { b: 255, g: 255, r: 255 }, channels: 3, height: 60, width: 60 },
      })
        .composite([{ input: square, left: 20, top: 20 }])
        .png()
        .toBuffer()
      const file = new File([framed], 'photo.png', { type: 'image/png' })

      const result = await runMain({ file, sharpConfig: { trimOptions: {} } })

      const metadata = await sharp(await toBuffer(result.file!)).metadata()
      expect(metadata.width).toBe(20)
      expect(metadata.height).toBe(20)
    })

    it.each([
      // Re-applied by default, so the 40x40 crop is resized down to 20x20.
      { expectedSize: 20, resizeOptions: { fit: 'cover' as const, height: 20, width: 20 } },
      { expectedSize: 40, resizeOptions: { height: 20, width: 20, withoutEnlargement: true } },
    ])(
      'should re-apply resizeOptions to the crop output unless withoutEnlargement is set (%#)',
      async ({ expectedSize, resizeOptions }) => {
        const buffer = await makeImageBuffer({ height: 100, width: 100 })
        const file = new File([buffer], 'photo.png', { type: 'image/png' })

        const result = await runMain({
          doc: { _transforms: { crop: { height: 40, width: 40, x: 25, y: 25 } } },
          file,
          sharpConfig: { resizeOptions },
        })

        const metadata = await sharp(await toBuffer(result.file!)).metadata()
        expect(metadata.width).toBe(expectedSize)
        expect(metadata.height).toBe(expectedSize)
      },
    )
  })

  describe('main crop', () => {
    const cropMain = async ({
      crop,
      image,
    }: {
      crop?: { height: number; width: number; x: number; y: number }
      image: Buffer
    }) => {
      const result = await runMain({
        doc: crop ? { _transforms: { crop } } : {},
        file: new File([image], 'photo.png', { type: 'image/png' }),
        sharpConfig: {},
      })

      return sharp(await toBuffer(result.file!))
    }

    it('should start the crop at the saved pixel, not 1px before it', async () => {
      // Red columns 0-28, blue from column 29. The crop is read from `doc._transforms` in pixels,
      // so it starts on the first blue column.
      const blue = await makeImageBuffer({
        background: { b: 255, g: 0, r: 0 },
        height: 10,
        width: 71,
      })
      const image = await sharp({
        create: { background: { b: 0, g: 0, r: 255 }, channels: 3, height: 10, width: 100 },
      })
        .composite([{ input: blue, left: 29, top: 0 }])
        .png()
        .toBuffer()

      const cropped = await cropMain({ crop: { height: 10, width: 10, x: 29, y: 0 }, image })

      const raw = await cropped.raw().toBuffer({ resolveWithObject: true })
      expect(sampleRawPixel({ ...raw, x: 0, y: 0 })).toEqual({ b: 255, g: 0, r: 0 })
    })
  })

  describe('maxInputPixels', () => {
    // A refusal is a ValidationError, so core's upload error mapping keeps its 400 status;
    // the specific reason lives in `data.errors`, its top-level message is generic.
    const expectRefusal = async (promise: Promise<unknown>, messagePart: string) => {
      await expect(promise).rejects.toMatchObject({ name: 'ValidationError', status: 400 })
      const error = await promise.then(
        () => {
          throw new Error('expected the file to be refused')
        },
        (err) => err as { data: { errors: { message: string }[] } },
      )
      expect(error.data.errors[0]?.message).toContain(messagePart)
    }

    it('should refuse a main file with adjustments whose source exceeds the cap', async () => {
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      await expectRefusal(
        runMain({
          file: new File([buffer], 'photo.png', { type: 'image/png' }),
          sharpConfig: { maxInputPixels: 100, resizeOptions: { height: 10, width: 10 } },
        }),
        '10000 pixels), which exceeds the maximum input size of 100 pixels',
      )
    })

    it('should refuse a crop whose source exceeds the cap', async () => {
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      await expectRefusal(
        runMain({
          doc: { _transforms: { crop: { height: 40, width: 40, x: 25, y: 25 } } },
          file: new File([buffer], 'photo.png', { type: 'image/png' }),
          sharpConfig: { maxInputPixels: 100 },
        }),
        '10000 pixels), which exceeds the maximum input size of 100 pixels',
      )
    })

    it('should apply the global cap when the collection sets none', async () => {
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      await expectRefusal(
        runMain({
          file: new File([buffer], 'photo.png', { type: 'image/png' }),
          maxInputPixels: 100,
          sharpConfig: { resizeOptions: { height: 10, width: 10 } },
        }),
        '10000 pixels), which exceeds the maximum input size of 100 pixels',
      )
    })

    it('should let a collection cap higher than the global cap win', async () => {
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      const result = await runMain({
        file: new File([buffer], 'photo.png', { type: 'image/png' }),
        maxInputPixels: 100,
        sharpConfig: { maxInputPixels: 50_000_000, resizeOptions: { height: 10, width: 10 } },
      })

      const metadata = await sharp(await toBuffer(result.file!)).metadata()
      expect(metadata.width).toBe(10)
      expect(metadata.height).toBe(10)
    })

    it('should apply constructorOptions to the resize of a full-size crop, so a limit set there caps it too', async () => {
      // The crop equals the original dimensions, so no extraction runs and the resize reads the
      // original file — before the fix it decoded with no limit at all.
      const buffer = await makeImageBuffer({ height: 1000, width: 1000 })

      await expect(
        runMain({
          doc: { _transforms: { crop: { height: 1000, width: 1000, x: 0, y: 0 } } },
          file: new File([buffer], 'photo.png', { type: 'image/png' }),
          sharpConfig: {
            constructorOptions: { limitInputPixels: 500_000 },
            maxInputPixels: 50_000_000,
            resizeOptions: { height: 500, width: 500 },
          },
        }),
      ).rejects.toThrow('Input image exceeds pixel limit')
    })

    it('should still resize an actually-cropped file when constructorOptions are set', async () => {
      // The crop output is an encoded intermediate, not the original source: it keeps only the
      // pixel limit, never source options such as page selection, and the resize still runs.
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      const result = await runMain({
        doc: { _transforms: { crop: { height: 40, width: 40, x: 25, y: 25 } } },
        file: new File([buffer], 'photo.png', { type: 'image/png' }),
        sharpConfig: {
          constructorOptions: { limitInputPixels: 50_000_000 },
          resizeOptions: { height: 20, width: 20 },
        },
      })

      const metadata = await sharp(await toBuffer(result.file!)).metadata()
      expect(metadata.width).toBe(20)
      expect(metadata.height).toBe(20)
    })

    it('should probe uncapped and decode capped', async () => {
      const seenOptions: (SharpOptions | undefined)[] = []
      const recordingSharp: SharpDependency = (input, options) => {
        seenOptions.push(options)
        return sharp(input, options)
      }
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      const result = await runMain({
        file: new File([buffer], 'photo.png', { type: 'image/png' }),
        maxInputPixels: 50_000,
        sharpConfig: { resizeOptions: { height: 10, width: 10 } },
        sharpDependency: recordingSharp,
      })

      const metadata = await sharp(await toBuffer(result.file!)).metadata()
      expect(metadata.width).toBe(10)
      expect(seenOptions).toContainEqual({ limitInputPixels: false })
      expect(seenOptions).toContainEqual({ limitInputPixels: 50_000 })
    })

    it('should count only the page Sharp decodes for a multi-page TIFF', async () => {
      // Two 100x100 pages is 20,000 pixels on paper, but Sharp reads one page
      // by default, so a 15,000 cap must not refuse it.
      const result = await runMain({
        file: new File([twoPageTiff], 'photo.tiff', { type: 'image/tiff' }),
        sharpConfig: { maxInputPixels: 15_000, resizeOptions: { height: 10, width: 10 } },
      })

      const metadata = await sharp(await toBuffer(result.file!)).metadata()
      expect(metadata.width).toBe(10)
      expect(metadata.height).toBe(10)
    })

    it('should count every page when constructorOptions ask Sharp for all of them', async () => {
      await expectRefusal(
        runMain({
          file: new File([twoPageTiff], 'photo.tiff', { type: 'image/tiff' }),
          sharpConfig: {
            constructorOptions: { animated: true },
            maxInputPixels: 15_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        'across 2 frames (20000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should count every page when constructorOptions set pages to -1', async () => {
      await expectRefusal(
        runMain({
          file: new File([twoPageTiff], 'photo.tiff', { type: 'image/tiff' }),
          sharpConfig: {
            constructorOptions: { pages: -1 },
            maxInputPixels: 15_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        'across 2 frames (20000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should count one page when constructorOptions select a single page', async () => {
      // The second page is blue, so the output proves the selected page is the
      // one Sharp decoded, not just the one the cap counted.
      const result = await runMain({
        file: new File([twoPageTiff], 'photo.tiff', { type: 'image/tiff' }),
        sharpConfig: {
          constructorOptions: { page: 1 },
          maxInputPixels: 15_000,
          resizeOptions: { height: 10, width: 10 },
        },
      })

      const raw = await sharp(await toBuffer(result.file!))
        .raw()
        .toBuffer({ resolveWithObject: true })
      // Blue, allowing a point of decode/resize rounding: red would be r 255.
      const pixel = sampleRawPixel({ ...raw, x: 0, y: 0 })
      expect(pixel.r).toBe(0)
      expect(pixel.g).toBe(0)
      expect(pixel.b).toBeGreaterThan(200)
    })

    it('should charge the selected page, not the first page, against the cap', async () => {
      // The first page is 100x100 (10,000 pixels, under the cap) but the
      // selected second page is 1000x1000, so a 15,000 cap must refuse it.
      await expectRefusal(
        runMain({
          file: new File([mixedSizeTwoPageTiff], 'photo.tiff', { type: 'image/tiff' }),
          sharpConfig: {
            constructorOptions: { page: 1 },
            maxInputPixels: 15_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        '(1000000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should charge one frame when constructorOptions set pages to 0', async () => {
      // A single-frame PNG ignores the page option and decodes in full, so
      // `pages: 0` must not charge zero pixels and slip past the cap.
      const buffer = await makeImageBuffer({ height: 200, width: 200 })

      await expectRefusal(
        runMain({
          file: new File([buffer], 'photo.png', { type: 'image/png' }),
          sharpConfig: {
            constructorOptions: { pages: 0 },
            maxInputPixels: 15_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        '(40000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should charge one frame when the selected page is past the last page', async () => {
      // A PNG ignores the page selection and still decodes, so a start past
      // the last page must not charge zero pixels and slip past the cap.
      // `limitInputPixels: false` leaves the probe check as the only guard:
      // without it Sharp's own constructor limit would refuse first and the
      // test would not prove the check itself works.
      const buffer = await makeImageBuffer({ height: 200, width: 200 })

      await expectRefusal(
        runMain({
          file: new File([buffer], 'photo.png', { type: 'image/png' }),
          sharpConfig: {
            constructorOptions: { limitInputPixels: false, page: 5, pages: 1 },
            maxInputPixels: 15_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        '(40000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should charge the selected pages, not the first page, against the cap when the selection spans frames', async () => {
      // Pages two and three are 1000x500 each (1,000,000 pixels over two
      // frames), so a 500,000 cap must refuse the selection even though the
      // 100x100 first page is far under it. `limitInputPixels: false` leaves
      // the probe check as the only guard, as in the test above.
      await expectRefusal(
        runMain({
          file: new File([mixedSizeThreePageTiff], 'photo.tiff', { type: 'image/tiff' }),
          sharpConfig: {
            constructorOptions: { limitInputPixels: false, page: 1, pages: 2 },
            maxInputPixels: 500_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        'across 2 frames (1000000 pixels), which exceeds the maximum input size of 500000 pixels',
      )
    })

    it('should count the frames from the selected page onward for an animated source', async () => {
      // 44 frames at 200x200, starting at page 1, is 43 frames Sharp decodes:
      // 1,720,000 pixels, over a 1,000,000 cap.
      await expectRefusal(
        runMain({
          file: new File([animatedWebp], 'photo.webp', { type: 'image/webp' }),
          sharpConfig: {
            constructorOptions: { page: 1 },
            maxInputPixels: 1_000_000,
            resizeOptions: { height: 10, width: 10 },
          },
        }),
        'across 43 frames (1720000 pixels)',
      )
    })

    describe('getDecodedFrameCount', () => {
      it.each([
        { expected: 1, options: { pages: 0 }, totalPages: 1 },
        { expected: 1, options: { page: 0, pages: 0 }, totalPages: 4 },
        { expected: 1, options: { page: 5, pages: 0 }, totalPages: 2 },
        { expected: 1, options: { page: 5, pages: 2 }, totalPages: 2 },
        { expected: 1, options: { animated: true, page: 5 }, totalPages: 2 },
        { expected: 3, options: { page: 1, pages: -1 }, totalPages: 4 },
        { expected: 43, options: { animated: true, page: 1 }, totalPages: 44 },
        { expected: 44, options: { animated: true, page: 0 }, totalPages: 44 },
        { expected: 1, options: { animated: true, page: 1, pages: 1 }, totalPages: 44 },
        { expected: 44, options: { animated: true }, totalPages: 44 },
        { expected: 1, options: { page: 1 }, totalPages: 4 },
        { expected: 2, options: { page: 1, pages: 2 }, totalPages: 4 },
        { expected: 4, options: { pages: -1 }, totalPages: 4 },
        { expected: 1, options: undefined, totalPages: 3 },
      ])(
        'should return $expected for $options over $totalPages pages',
        ({ expected, options, totalPages }) => {
          expect(getDecodedFrameCount({ options, totalPages })).toBe(expected)
        },
      )
    })

    it('should process a source within the cap', async () => {
      const buffer = await makeImageBuffer({ height: 100, width: 100 })

      const result = await runMain({
        file: new File([buffer], 'photo.png', { type: 'image/png' }),
        sharpConfig: { maxInputPixels: 50_000_000, resizeOptions: { height: 10, width: 10 } },
      })

      const metadata = await sharp(await toBuffer(result.file!)).metadata()
      expect(metadata.width).toBe(10)
      expect(metadata.height).toBe(10)
    })
  })
})
