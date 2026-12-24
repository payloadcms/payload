import type { Document, ImageSize, PayloadRequest, TransformVariantResult } from 'payload'

import { createFileSource } from 'payload/internal'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import type { SharpCollectionConfig } from './types.js'

import { createTransformVariant } from './transformVariant.js'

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
  sharpConfig,
}: {
  collectionFocalPoint?: boolean
  doc?: Document
  image: Buffer
  sharpConfig: SharpCollectionConfig
}): Promise<TransformVariantResult> => {
  const transformVariant = createTransformVariant({
    collections: { media: sharpConfig },
    sharpDependency: sharp,
  })
  const source = createFileSource({ file: new File([image], 'photo.png', { type: 'image/png' }) })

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

  // Stored 300x200. With orientation 6 it is displayed as 200x300, which is narrower than the
  // size, so `withoutEnlargement` keeps it as it is. Without an orientation it is reduced.
  it.each([
    { expected: { height: 300, width: 200 }, orientation: 6 },
    { expected: { height: 160, width: 240 }, orientation: undefined },
  ])(
    'should decide withoutEnlargement on the displayed size for EXIF orientation $orientation',
    async ({ expected, orientation }) => {
      const image = await makeTwoColorImage({ height: 200, splitAxis: 'x', width: 300 })

      const result = await makeVariant({
        doc: { _transforms: { focalPoint: { x: 80, y: 50 } } },
        image: orientation ? await sharp(image).withMetadata({ orientation }).toBuffer() : image,
        sharpConfig: { variants: [{ name: 'thumb', width: 240, withoutEnlargement: true }] },
      })

      expect(result).toMatchObject({ ...expected, status: 'complete' })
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
})
