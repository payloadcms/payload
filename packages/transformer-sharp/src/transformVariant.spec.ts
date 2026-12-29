import type { Document, ImageSize, PayloadRequest, TransformVariantResult } from 'payload'

import { createFileSource } from 'payload/internal'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import type { SharpCollectionConfig, SharpDependency } from './types.js'

import { createTransformVariant } from './transformVariant.js'

/**
 * A two-colour image split along `splitAxis` (red/blue halves). It shows that the focal-point
 * cut lands where the math says, not just that the output size is right.
 */
const makeTwoColorImage = async ({
  format = 'png',
  height,
  orientation,
  splitAxis,
  width,
}: {
  format?: 'jpeg' | 'png'
  height: number
  orientation?: number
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

  let pipeline = sharp(raw, { raw: { channels: 3, height, width } })
  pipeline = format === 'jpeg' ? pipeline.jpeg({ quality: 100 }) : pipeline.png()

  if (orientation !== undefined) {
    pipeline = pipeline.withMetadata({ orientation })
  }

  return pipeline.toBuffer()
}

const makeAnimatedTwoColorWebp = async ({
  height,
  splitAxis,
  width,
}: {
  height: number
  splitAxis: 'x' | 'y'
  width: number
}): Promise<Buffer> => {
  const frameColors: readonly [[number, number, number], [number, number, number]][] = [
    [
      [255, 0, 0],
      [0, 0, 255],
    ],
    [
      [0, 255, 0],
      [255, 255, 0],
    ],
    [
      [0, 255, 255],
      [255, 0, 255],
    ],
  ]
  const pages = frameColors.length
  const raw = Buffer.alloc(width * height * pages * 3)

  for (let page = 0; page < pages; page++) {
    const [firstHalfColor, secondHalfColor] = frameColors[page]!

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = ((page * height + y) * width + x) * 3
        const isFirstHalf = splitAxis === 'x' ? x < width / 2 : y < height / 2
        const color = isFirstHalf ? firstHalfColor : secondHalfColor

        raw[idx] = color[0]
        raw[idx + 1] = color[1]
        raw[idx + 2] = color[2]
      }
    }
  }

  return sharp(raw, {
    raw: {
      channels: 3,
      height: height * pages,
      pageHeight: height,
      width,
    },
  })
    .webp({ delay: [100, 100, 100], lossless: true })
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
  mimeType = 'image/png',
  sharpConfig,
  sharpDependency = sharp,
}: {
  collectionFocalPoint?: boolean
  doc?: Document
  image: Buffer
  mimeType?: string
  sharpConfig: SharpCollectionConfig
  sharpDependency?: SharpDependency
}): Promise<TransformVariantResult> => {
  const transformVariant = createTransformVariant({
    collections: { media: sharpConfig },
    sharpDependency,
  })
  const filename =
    mimeType === 'image/jpeg' ? 'photo.jpg' : mimeType === 'image/webp' ? 'photo.webp' : 'photo.png'
  const source = createFileSource({ file: new File([image], filename, { type: mimeType }) })

  return transformVariant({
    collectionSlug: 'media',
    doc,
    options: undefined,
    originalSource: source,
    // Only the collection's `focalPoint` setting, which is all that Sharp reads from the request.
    // The cast is needed because a full `PayloadRequest` needs a running Payload instance.
    req: {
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

  it('should encode a focal-point variant once without an intermediate uncropped toBuffer call', async () => {
    let toBufferCalls = 0
    const wrapInstance = (instance: ReturnType<SharpDependency>): ReturnType<SharpDependency> => {
      const origClone = instance.clone.bind(instance)
      const origToBuffer = instance.toBuffer.bind(instance)

      instance.clone = () => wrapInstance(origClone())
      instance.toBuffer = ((...args: Parameters<typeof origToBuffer>) => {
        toBufferCalls += 1
        return origToBuffer(...args)
      }) as typeof instance.toBuffer

      return instance
    }
    const countingSharp: SharpDependency = (input, options) => wrapInstance(sharp(input, options))
    const withMetadata = vi.fn().mockResolvedValue(true)

    const result = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 80, y: 50 } } },
      image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
      sharpConfig: {
        variants: [{ name: 'thumb', height: 50, width: 50 }],
        withMetadata,
      },
      sharpDependency: countingSharp,
    })

    const { data, info } = await readRaw({ result })
    expect(info).toMatchObject({ height: 50, width: 50 })
    expect(sampleRawPixel({ data, info, x: 25, y: 25 })).toEqual(blue)
    expect(toBufferCalls).toBe(1)
    expect(withMetadata).toHaveBeenCalledTimes(1)
  })

  // Uncropped intermediate height is 1700 * (4000 / 100) = 68000 (> 65535 JPEG limit). Encoding
  // the uncropped intermediate fails; a single resize+extract pipeline only encodes 4000x200.
  it('should crop tall JPEGs whose uncropped scaled height exceeds JPEG limits', async () => {
    const result = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 50, y: 80 } } },
      image: await makeTwoColorImage({
        format: 'jpeg',
        height: 1700,
        splitAxis: 'y',
        width: 100,
      }),
      mimeType: 'image/jpeg',
      sharpConfig: { variants: [{ name: 'thumb', height: 200, width: 4000 }] },
    })

    expect(result).toMatchObject({ height: 200, status: 'complete', width: 4000 })
    const { data, info } = await readRaw({ result })
    const center = sampleRawPixel({ data, info, x: 2000, y: 100 })
    expect(center.b).toBeGreaterThan(200)
    expect(center.r).toBeLessThan(50)
  })

  // Regression for 600x1503 JPEG resized to width 100 with fastShrinkOnLoad: false where Sharp's
  // implicit height is 250 while naive aspect rounding yields 251 (causing extract_area overflow).
  it('should not overflow extract_area on a 600x1503 JPEG bottom-aligned 100x100 crop', async () => {
    const image = await makeTwoColorImage({
      format: 'jpeg',
      height: 1503,
      splitAxis: 'y',
      width: 600,
    })

    const cropped = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 50, y: 100 } } },
      image,
      mimeType: 'image/jpeg',
      sharpConfig: { variants: [{ name: 'thumb', height: 100, width: 100 }] },
    })

    expect(cropped).toMatchObject({ height: 100, status: 'complete', width: 100 })
    const { data, info } = await readRaw({ result: cropped })
    const bottom = sampleRawPixel({ data, info, x: 50, y: 90 })
    expect(bottom.b).toBeGreaterThan(200)
    expect(bottom.r).toBeLessThan(50)

    const widthOnly = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 50, y: 100 } } },
      image,
      mimeType: 'image/jpeg',
      sharpConfig: { variants: [{ name: 'thumb', width: 100 }] },
    })

    expect(widthOnly).toMatchObject({ status: 'complete', width: 100 })
  })

  // Stored 200x100 (left red, right blue): orientation 6 displays 100x200 (top red, bottom blue);
  // orientation 8 displays 100x200 (top blue, bottom red). Focal y=80 selects the displayed bottom.
  it.each<{ dominant: 'b' | 'r'; orientation: number }>([
    { dominant: 'b', orientation: 6 },
    { dominant: 'r', orientation: 8 },
  ])(
    'should preserve EXIF orientation $orientation when cropping around a focal point',
    async ({ dominant, orientation }) => {
      const result = await makeVariant({
        doc: { _transforms: { focalPoint: { x: 50, y: 80 } } },
        image: await makeTwoColorImage({
          format: 'jpeg',
          height: 100,
          orientation,
          splitAxis: 'x',
          width: 200,
        }),
        mimeType: 'image/jpeg',
        sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
      })

      expect(result).toMatchObject({ height: 50, status: 'complete', width: 50 })
      const pixel = sampleRawPixel({ ...(await readRaw({ result })), x: 25, y: 25 })
      expect(pixel[dominant]).toBeGreaterThan(200)
      expect(pixel[dominant === 'b' ? 'r' : 'b']).toBeLessThan(50)
    },
  )

  it('should respect withoutEnlargement when a focal point is saved', async () => {
    const smaller = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 50, y: 80 } } },
      image: await makeTwoColorImage({ height: 200, splitAxis: 'y', width: 100 }),
      sharpConfig: {
        variants: [{ name: 'thumb', height: 150, width: 150, withoutEnlargement: true }],
      },
    })

    if (smaller.status !== 'complete') {
      throw new Error('Expected a variant file.')
    }

    expect(smaller.width).toBeLessThanOrEqual(100)

    const larger = await makeVariant({
      doc: { _transforms: { focalPoint: { x: 50, y: 80 } } },
      image: await makeTwoColorImage({ height: 400, splitAxis: 'y', width: 200 }),
      sharpConfig: {
        variants: [{ name: 'thumb', height: 100, width: 100, withoutEnlargement: true }],
      },
    })

    expect(larger).toMatchObject({ height: 100, status: 'complete', width: 100 })
    expect(sampleRawPixel({ ...(await readRaw({ result: larger })), x: 50, y: 50 })).toEqual(blue)
  })

  it.each<{ expected: typeof blue | typeof red; focalPoint: { x: number; y: number } }>([
    { expected: red, focalPoint: { x: 0, y: 0 } },
    { expected: blue, focalPoint: { x: 100, y: 100 } },
    { expected: red, focalPoint: { x: -25, y: 150 } },
    { expected: blue, focalPoint: { x: 150, y: -25 } },
  ])(
    'should clamp focal point ($focalPoint.x, $focalPoint.y) safely within extract bounds',
    async ({ expected, focalPoint }) => {
      const result = await makeVariant({
        doc: { _transforms: { focalPoint } },
        image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
        sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
      })

      expect(result).toMatchObject({ height: 50, status: 'complete', width: 50 })
      expect(sampleRawPixel({ ...(await readRaw({ result })), x: 25, y: 25 })).toEqual(expected)
    },
  )

  // Multi-frame animated WebP inputs carry per-frame dimensions from probeSource; Sharp's
  // animated pipeline resizes and extracts each page using those per-frame coordinates.
  it.each<{
    focalPoint: { x: number; y: number }
    height: number
    splitAxis: 'x' | 'y'
    width: number
  }>([
    { focalPoint: { x: 80, y: 50 }, height: 100, splitAxis: 'x', width: 200 },
    { focalPoint: { x: 50, y: 80 }, height: 200, splitAxis: 'y', width: 100 },
  ])(
    'should preserve all frames and per-frame focal crops on animated WebP along the $splitAxis axis',
    async ({ focalPoint, height, splitAxis, width }) => {
      const result = await makeVariant({
        doc: { _transforms: { focalPoint } },
        image: await makeAnimatedTwoColorWebp({ height, splitAxis, width }),
        mimeType: 'image/webp',
        sharpConfig: { variants: [{ name: 'thumb', height: 50, width: 50 }] },
      })

      if (result.status !== 'complete') {
        throw new Error('Expected a variant file.')
      }

      expect(result).toMatchObject({ height: 50, status: 'complete', width: 50 })

      const outputBuffer = Buffer.from(await result.file.arrayBuffer())
      const outputMeta = await sharp(outputBuffer, { animated: true }).metadata()

      expect(outputMeta).toMatchObject({
        height: 150,
        pageHeight: 50,
        pages: 3,
        width: 50,
      })

      const { data, info } = await sharp(outputBuffer, { animated: true })
        .raw()
        .toBuffer({ resolveWithObject: true })

      // Sample near the top-left of each 50x50 frame (5px in to avoid edge bleed): a centered crop
      // at offset 25 would land in each frame's first half (red/green/cyan), whereas the focal crop
      // lands in each frame's second half (blue, yellow, magenta).
      const frame0 = sampleRawPixel({ data, info, x: 5, y: 5 })
      const frame1 = sampleRawPixel({ data, info, x: 5, y: 55 })
      const frame2 = sampleRawPixel({ data, info, x: 5, y: 105 })

      expect(frame0.b).toBeGreaterThan(240)
      expect(frame0.r).toBeLessThan(15)
      expect(frame1.r).toBeGreaterThan(240)
      expect(frame1.g).toBeGreaterThan(240)
      expect(frame1.b).toBeLessThan(15)
      expect(frame2.r).toBeGreaterThan(240)
      expect(frame2.b).toBeGreaterThan(240)
      expect(frame2.g).toBeLessThan(15)
    },
  )
})
