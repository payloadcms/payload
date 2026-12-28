import type { Document, ImageSize, PayloadRequest, TransformVariantResult } from 'payload'

import { createFileSource } from 'payload/internal'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import type { SharpImageSizeOptions } from './types.js'

import { sharpTransformer } from './index.js'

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
  mimeType = 'image/png',
  override,
  size,
}: {
  collectionFocalPoint?: boolean
  doc?: Document
  image: Buffer
  mimeType?: 'image/jpeg' | 'image/png'
  override?: SharpImageSizeOptions
  size: Omit<ImageSize, 'name'>
}): Promise<TransformVariantResult> => {
  const { transformVariant } = sharpTransformer({
    variants: override ? { thumb: override } : undefined,
  })
  if (!transformVariant) {
    throw new Error('Expected Sharp to provide a variant hook.')
  }

  const filename = mimeType === 'image/jpeg' ? 'photo.jpg' : 'photo.png'
  const source = createFileSource({ file: new File([image], filename, { type: mimeType }) })

  return transformVariant({
    collectionSlug: 'media',
    doc,
    options: undefined,
    originalSource: source,
    // The hook only reads this collection's upload config. A full request needs running Payload.
    req: {
      payload: {
        collections: {
          media: {
            config: {
              upload: {
                focalPoint: collectionFocalPoint,
                imageSizes: [{ ...size, name: 'thumb' }],
              },
            },
          },
        },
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

describe('sharpTransformer().transformVariant', () => {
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
        size: { height: 50, width: 50 },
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
      override: { position: 'left' },
      size: { height: 50, width: 50 },
    })

    expect(sampleRawPixel({ ...(await readRaw({ result })), x: 40, y: 25 })).toEqual(red)
  })

  // A focal point at x = 80: a cut around it is blue at x = 10, a cut from the center is red.
  it.each([
    { collectionFocalPoint: false, usesFocalPoint: false },
    { collectionFocalPoint: undefined, usesFocalPoint: true },
  ])(
    'should use the saved focal point based on the collection setting ($collectionFocalPoint)',
    async ({ collectionFocalPoint, usesFocalPoint }) => {
      const result = await makeVariant({
        collectionFocalPoint,
        doc: { _transforms: { focalPoint: { x: 80, y: 50 } } },
        image: await makeTwoColorImage({ height: 100, splitAxis: 'x', width: 200 }),
        size: { height: 50, width: 50 },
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
    formatOptions: NonNullable<SharpImageSizeOptions['formatOptions']>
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
        override: { formatOptions },
        size: { height: 50, width: 50 },
      })

      expect(result).toMatchObject({ file: { type: expected }, status: 'complete' })
    },
  )

  it.each([
    ['source JPEG', 'jpeg', 20, {}],
    ['WebP format object', 'webp', 37, { formatOptions: { format: sharp.format.webp } }],
    // Sharp accepts the jpg alias at runtime, but its type only lists jpeg.
    ['jpg alias', 'jpeg', 28, { formatOptions: { format: 'jpg' as keyof typeof sharp.format } }],
    ['AVIF', 'avif', 55, { format: 'avif' }],
  ] as const)(
    'should encode %s at the configured quality',
    async (_name, format, quality, options) => {
      const image = await sharp({
        create: { background: '#ac3751', channels: 3, height: 32, width: 64 },
      })
        .jpeg({ quality: 96 })
        .toBuffer()
      const result = await makeVariant({
        image,
        mimeType: 'image/jpeg',
        override: { ...options, quality },
        size: {},
      })

      if (result.status !== 'complete') {
        throw new Error('Expected a variant file.')
      }

      expect(result.file.type).toBe(`image/${format}`)
      expect(Buffer.from(await result.file.arrayBuffer())).toEqual(
        await sharp(image).toFormat(format, { quality }).toBuffer(),
      )
    },
  )

  // EXIF orientation 6 makes the 64x32 JPEG display as 32x64.
  it.each([
    ['skip by default', undefined, 48, { status: 'skip' }],
    ['skip with quality set', { quality: 20 }, 48, { status: 'skip' }],
    ['skip explicitly', { onSmallerImage: 'skip' }, 48, { status: 'skip' }],
    [
      'retain the displayed dimensions',
      { onSmallerImage: 'retain' },
      48,
      { status: 'complete', height: 64, width: 32 },
    ],
    ['enlarge', { onSmallerImage: 'enlarge' }, 48, { status: 'complete', height: 96, width: 48 }],
    [
      'resize when the source is large enough',
      { onSmallerImage: 'retain' },
      24,
      { status: 'complete', height: 48, width: 24 },
    ],
  ] as const)('should %s for an oriented source', async (_name, override, width, expected) => {
    const image = await sharp({
      create: { background: '#ac3751', channels: 3, height: 32, width: 64 },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()

    expect(
      await makeVariant({ image, mimeType: 'image/jpeg', override, size: { width } }),
    ).toMatchObject(expected)
  })

  // An upload of an image that Sharp cannot read still succeeds, with the size saved as null.
  it('should skip an original that Sharp cannot read', async () => {
    const result = await makeVariant({
      image: Buffer.from([1, 2, 3]),
      size: { height: 50, width: 50 },
    })

    expect(result).toEqual({ status: 'skip' })
  })
})
