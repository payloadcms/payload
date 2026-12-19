import type { Document, ImageSize, PayloadRequest, TransformVariantResult } from 'payload'

import { readFileSync } from 'fs'
import path from 'path'
import { createFileSource } from 'payload/internal'
import sharp from 'sharp'
import type { SharpOptions } from 'sharp'
import { fileURLToPath } from 'url'
import { describe, expect, it } from 'vitest'

import type { SharpCollectionConfig, SharpDependency } from './types.js'

import { createTransformVariant } from './transformVariant.js'
import { DEFAULT_MAX_INPUT_PIXELS } from './types.js'

// Renders the English `upload:imageExceedsMaxInputPixels*` templates, which is
// all the refusal assertions below read from the request.
const translate = (key: string, vars: Record<string, number>): string =>
  key.endsWith('Frames')
    ? `Uploaded image is ${vars.width}x${vars.height} across ${vars.frameCount} frames (${vars.sourcePixels} pixels), which exceeds the maximum input size of ${vars.maxInputPixels} pixels.`
    : `Uploaded image is ${vars.width}x${vars.height} (${vars.sourcePixels} pixels), which exceeds the maximum input size of ${vars.maxInputPixels} pixels.`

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
// Two 100x200 pages, each split red over blue along y.
const focalTwoPageTiff = readFileSync(
  path.resolve(dirname, '../../../test/uploads/focal-two-page.tiff'),
)

/**
 * A two-colour image split along `splitAxis` (red/blue halves). It shows that the focal-point
 * cut lands where the math says, not just that the output size is right.
 */
const makeTwoColorImage = async ({
  height,
  splitAxis,
  width,
}: {
  height: number
  splitAxis: 'x' | 'y'
  width: number
}): Promise<Buffer> => {
  const raw = Buffer.alloc(width * height * 3)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3
      const isFirstHalf = splitAxis === 'x' ? x < width / 2 : y < height / 2

      if (isFirstHalf) {
        raw[idx] = 255
      } else {
        raw[idx + 2] = 255
      }
    }
  }

  return sharp(raw, { raw: { channels: 3, height, width } })
    .png()
    .toBuffer()
}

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

const red = { b: 0, g: 0, r: 255 }
const blue = { b: 255, g: 0, r: 0 }

const makeVariant = ({
  collectionFocalPoint,
  doc = {},
  image,
  maxInputPixels,
  mimeType = 'image/png',
  sharpConfig,
  sharpDependency = sharp,
}: {
  collectionFocalPoint?: boolean
  doc?: Document
  image: Buffer
  maxInputPixels?: number
  mimeType?: string
  sharpConfig: SharpCollectionConfig
  sharpDependency?: SharpDependency
}): Promise<TransformVariantResult> => {
  const transformVariant = createTransformVariant({
    collections: { media: sharpConfig },
    maxInputPixels,
    sharpDependency,
  })
  const source = createFileSource({ file: new File([image], 'photo.png', { type: mimeType }) })

  return transformVariant({
    collectionSlug: 'media',
    doc,
    options: undefined,
    originalSource: source,
    // Only the collection's `focalPoint` setting, which is all that Sharp reads from the request.
    // The cast is needed because a full `PayloadRequest` needs a running Payload instance.
    req: {
      t: translate,
      payload: {
        collections: { media: { config: { upload: { focalPoint: collectionFocalPoint } } } },
      },
    } as unknown as PayloadRequest,
    signal: new AbortController().signal,
    source,
    variantName: 'thumb',
  })
}

const readRaw = async ({ result }: { result: TransformVariantResult }) => {
  if (result.status !== 'complete') {
    throw new Error('Expected a variant file.')
  }

  return sharp(Buffer.from(await result.file.arrayBuffer()))
    .raw()
    .toBuffer({ resolveWithObject: true })
}

describe('createTransformVariant', () => {
  // Each original forces one resize-priority branch, and a focal point near 80% pushes the 50px
  // cut against the far edge, so a correct cut is all blue.
  it.each<{
    doc: Document
    original: { height: number; splitAxis: 'x' | 'y'; width: number }
    samples: { x: number; y: number }[]
  }>([
    {
      doc: { _transforms: { focalPoint: { x: 79.6, y: 50 } } },
      original: { height: 100, splitAxis: 'x', width: 200 },
      samples: [
        { x: 10, y: 25 },
        { x: 40, y: 25 },
      ],
    },
    // A document saved before `_transforms` existed has only `focalX`/`focalY`.
    {
      doc: { focalX: 50, focalY: 80 },
      original: { height: 200, splitAxis: 'y', width: 100 },
      samples: [
        { x: 25, y: 10 },
        { x: 25, y: 40 },
      ],
    },
  ])(
    'should extract the saved focal-point region along the $original.splitAxis axis',
    async ({ doc, original, samples }) => {
      const result = await makeVariant({
        doc,
        image: await makeTwoColorImage(original),
        sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
      })

      const { data, info } = await readRaw({ result })
      expect(info).toMatchObject({ height: 50, width: 50 })
      for (const { x, y } of samples) {
        expect(sampleRawPixel({ data, info, x, y })).toEqual(blue)
      }
    },
  )

  // A focal point at the center is not saved, so it means "no focal point". The size then uses
  // its own `position`: a left-aligned 50px cut of the 100px resize is red. A cut around the
  // center would end on blue.
  it.each<{ doc: Document; name: string }>([
    { name: 'no saved focal point', doc: {} },
    { name: 'a legacy focal point at the center', doc: { focalX: 50, focalY: 50 } },
  ])('should resize with the size config when there is $name', async ({ doc }) => {
    const result = await makeVariant({
      doc,
      image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
      sharpConfig: { variants: [{ name: 'thumb', height: 50, position: 'left', width: 50 }] },
    })

    expect(sampleRawPixel({ ...(await readRaw({ result })), x: 40, y: 25 })).toEqual(red)
  })

  // A focal point at x = 80: a cut around it is blue at x = 10, a cut from the center is red.
  it.each([
    { collectionFocalPoint: false, sharpFocalPoint: undefined, usesFocalPoint: false },
    { collectionFocalPoint: false, sharpFocalPoint: true, usesFocalPoint: true },
    { collectionFocalPoint: undefined, sharpFocalPoint: undefined, usesFocalPoint: true },
  ])(
    'should let sizes use a saved focal point when Sharp ($sharpFocalPoint) or else the collection ($collectionFocalPoint) enables it',
    async ({ collectionFocalPoint, sharpFocalPoint, usesFocalPoint }) => {
      const result = await makeVariant({
        collectionFocalPoint,
        doc: { _transforms: { focalPoint: { x: 80, y: 50 } } },
        image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
        sharpConfig: {
          focalPoint: sharpFocalPoint,
          variants: [{ name: 'thumb', height: 50, width: 50 }],
        },
      })

      expect(sampleRawPixel({ ...(await readRaw({ result })), x: 10, y: 25 })).toEqual(
        usesFocalPoint ? blue : red,
      )
    },
  )

  // `pages: 1` decodes one frame of a two-page source, so the resized height
  // is the single frame's height, not the frame height divided by the
  // source's page count. Each page is split red over blue, and a focal point
  // at y 80% cuts blue only when the full frame height is used.
  it('should cut the focal-point region from one decoded frame when constructorOptions set pages to 1', async () => {
    const result = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 50, y: 80 } } },
      image: focalTwoPageTiff,
      mimeType: 'image/tiff',
      sharpConfig: {
        constructorOptions: { pages: 1 },
        variants: [{ name: 'thumb', height: 50, width: 50 }],
      },
    })

    const { data, info } = await readRaw({ result })
    expect(info).toMatchObject({ height: 50, width: 50 })
    for (const sample of [
      { x: 25, y: 10 },
      { x: 25, y: 40 },
    ]) {
      // Blue, allowing a point of decode/resize rounding: red would be r 255.
      const pixel = sampleRawPixel({ data, info, ...sample })
      expect(pixel.r).toBe(0)
      expect(pixel.g).toBe(0)
      expect(pixel.b).toBeGreaterThan(200)
    }
  })

  // With `force: false`, Sharp keeps the PNG as a PNG. Sharp writes AVIF with its HEIF encoder, so
  // it reports the format as `heif`.
  it.each<{
    expected: string
    formatOptions: NonNullable<ImageSize['formatOptions']>
    name: string
  }>([
    {
      name: 'WebP with force: false',
      expected: 'image/png',
      formatOptions: { format: 'webp', options: { force: false } },
    },
    { name: 'AVIF', expected: 'image/avif', formatOptions: { format: 'avif' } },
  ])(
    'should give a size with $name the type of the format that Sharp wrote',
    async ({ expected, formatOptions }) => {
      const result = await makeVariant({
        image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
        sharpConfig: { variants: [{ name: 'thumb', formatOptions, height: 50, width: 50 }] },
      })

      expect(result).toMatchObject({ file: { type: expected }, status: 'complete' })
    },
  )

  // An upload of an image that Sharp cannot read still succeeds, with the size saved as null.
  it('should skip an original that Sharp cannot read', async () => {
    const result = await makeVariant({
      image: Buffer.from([1, 2, 3]),
      sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
    })

    expect(result).toEqual({ status: 'skip' })
  })

  describe('maxInputPixels', () => {
    const expectRefusal = async (promise: Promise<TransformVariantResult>, messagePart: string) => {
      await expect(promise).rejects.toMatchObject({ name: 'ValidationError', status: 400 })
      const error = await promise.then(
        () => {
          throw new Error('expected the variant to be refused')
        },
        (err) => err as { data: { errors: { message: string }[] } },
      )
      expect(error.data.errors[0]?.message).toContain(messagePart)
    }

    it('should refuse a variant whose source exceeds the cap', async () => {
      // 400x400 is 160,000 pixels — over a 10,000 cap, so the variant is refused
      // before any pixel is decoded.
      const image = await sharp({
        create: { background: '#336699', channels: 3, height: 400, width: 400 },
      })
        .png()
        .toBuffer()

      await expectRefusal(
        makeVariant({
          image,
          sharpConfig: {
            maxInputPixels: 10_000,
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
        '160000 pixels), which exceeds the maximum input size of 10000 pixels',
      )
    })

    it('should count every frame of an animated source against the cap', async () => {
      // 200x200 across 44 frames is 1,760,000 pixels — over a 1,000,000 cap,
      // even though one frame alone (40,000) is far under it.
      await expectRefusal(
        makeVariant({
          image: animatedWebp,
          mimeType: 'image/webp',
          sharpConfig: {
            maxInputPixels: 1_000_000,
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
        'across 44 frames (1760000 pixels)',
      )
    })

    it('should apply the global cap when the collection sets none', async () => {
      const image = await sharp({
        create: { background: '#336699', channels: 3, height: 400, width: 400 },
      })
        .png()
        .toBuffer()

      await expectRefusal(
        makeVariant({
          image,
          maxInputPixels: 10_000,
          sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
        }),
        '160000 pixels), which exceeds the maximum input size of 10000 pixels',
      )
    })

    it('should let a collection cap higher than the global cap win', async () => {
      const image = await sharp({
        create: { background: '#336699', channels: 3, height: 400, width: 400 },
      })
        .png()
        .toBuffer()

      const result = await makeVariant({
        image,
        maxInputPixels: 10_000,
        sharpConfig: {
          maxInputPixels: DEFAULT_MAX_INPUT_PIXELS,
          variants: [{ name: 'thumb', height: 50, width: 50 }],
        },
      })

      expect(result.status).toBe('complete')
    })

    it('should apply constructorOptions to a variant, so a limit set there caps it too', async () => {
      // Before the fix, `constructorOptions` reached only the main file and a variant decoded
      // the source uncapped; now the decode constructor carries it.
      const image = await sharp({
        create: { background: '#336699', channels: 3, height: 400, width: 400 },
      })
        .png()
        .toBuffer()

      await expect(
        makeVariant({
          image,
          sharpConfig: {
            constructorOptions: { limitInputPixels: 10_000 },
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
      ).rejects.toThrow('Input image exceeds pixel limit')
    })

    it('should probe uncapped and decode capped', async () => {
      const seenOptions: (SharpOptions | undefined)[] = []
      const recordingSharp: SharpDependency = (input, options) => {
        seenOptions.push(options)
        return sharp(input, options)
      }
      const image = await sharp({
        create: { background: '#336699', channels: 3, height: 200, width: 200 },
      })
        .png()
        .toBuffer()

      const result = await makeVariant({
        image,
        maxInputPixels: 50_000,
        sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
        sharpDependency: recordingSharp,
      })

      expect(result.status).toBe('complete')
      expect(seenOptions).toContainEqual({ limitInputPixels: false })
      expect(seenOptions).toContainEqual({ limitInputPixels: 50_000 })
    })

    it('should count only the page Sharp decodes for a multi-page TIFF', async () => {
      // Two 100x100 pages is 20,000 pixels on paper, but Sharp reads one page
      // by default, so a 15,000 cap must not refuse the variant.
      const result = await makeVariant({
        image: twoPageTiff,
        mimeType: 'image/tiff',
        sharpConfig: {
          maxInputPixels: 15_000,
          variants: [{ name: 'thumb', height: 50, width: 50 }],
        },
      })

      expect(result.status).toBe('complete')
    })

    it('should count every page of a TIFF when constructorOptions ask Sharp for all of them', async () => {
      await expectRefusal(
        makeVariant({
          image: twoPageTiff,
          mimeType: 'image/tiff',
          sharpConfig: {
            constructorOptions: { animated: true },
            maxInputPixels: 15_000,
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
        'across 2 frames (20000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should count one frame of an animated source when constructorOptions set pages to 1', async () => {
      // 44 frames at 200x200 is 1,760,000 pixels, but `pages: 1` makes Sharp
      // decode a single frame, so a 1,000,000 cap must not refuse the variant.
      const result = await makeVariant({
        image: animatedWebp,
        mimeType: 'image/webp',
        sharpConfig: {
          constructorOptions: { pages: 1 },
          maxInputPixels: 1_000_000,
          variants: [{ name: 'thumb', height: 50, width: 50 }],
        },
      })

      expect(result.status).toBe('complete')
    })

    it('should charge the selected page, not the first page, against the cap', async () => {
      // The first page is 100x100 (10,000 pixels, under the cap) but the
      // selected second page is 1000x1000, so a 15,000 cap must refuse it.
      await expectRefusal(
        makeVariant({
          image: mixedSizeTwoPageTiff,
          mimeType: 'image/tiff',
          sharpConfig: {
            constructorOptions: { page: 1 },
            maxInputPixels: 15_000,
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
        '(1000000 pixels), which exceeds the maximum input size of 15000 pixels',
      )
    })

    it('should charge the selected pages, not the first page, against the cap when the selection spans frames', async () => {
      // Pages two and three are 1000x500 each (1,000,000 pixels over two
      // frames), so a 500,000 cap must refuse the selection even though the
      // 100x100 first page is far under it. `limitInputPixels: false` leaves
      // the probe check as the only guard: without it Sharp's own
      // constructor limit would refuse first.
      await expectRefusal(
        makeVariant({
          image: mixedSizeThreePageTiff,
          mimeType: 'image/tiff',
          sharpConfig: {
            constructorOptions: { limitInputPixels: false, page: 1, pages: 2 },
            maxInputPixels: 500_000,
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
        'across 2 frames (1000000 pixels), which exceeds the maximum input size of 500000 pixels',
      )
    })

    it('should count the frames from the selected page onward for an animated source', async () => {
      // 44 frames at 200x200, starting at page 1, is 43 frames Sharp decodes:
      // 1,720,000 pixels, over a 1,000,000 cap.
      await expectRefusal(
        makeVariant({
          image: animatedWebp,
          mimeType: 'image/webp',
          sharpConfig: {
            constructorOptions: { page: 1 },
            maxInputPixels: 1_000_000,
            variants: [{ name: 'thumb', height: 50, width: 50 }],
          },
        }),
        'across 43 frames (1720000 pixels)',
      )
    })

    it('should cut the focal-point region from the selected page dimensions', async () => {
      // The first page is 100x100 but `page: 1` decodes the 1000x500 second
      // page. A width-only 50 variant is 50x25 from the selected page's
      // aspect ratio; geometry from the first page would cut 50x50 and
      // extraction would fall outside the resized frame.
      const result = await makeVariant({
        doc: { _transforms: { focalPoint: { x: 50, y: 80 } } },
        image: mixedSizeThreePageTiff,
        mimeType: 'image/tiff',
        sharpConfig: {
          constructorOptions: { page: 1 },
          variants: [{ name: 'thumb', width: 50 }],
        },
      })

      expect(result.status).toBe('complete')
      if (result.status === 'complete') {
        expect(result.width).toBe(50)
        expect(result.height).toBe(25)
      }
    })

    it('should make a variant within the cap', async () => {
      const result = await makeVariant({
        image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
        sharpConfig: {
          maxInputPixels: 50_000_000,
          variants: [{ name: 'thumb', height: 50, width: 50 }],
        },
      })

      expect(result.status).toBe('complete')
    })
  })
})
