import type { Config, UploadCollectionSlug } from 'payload'

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { resolveSharpDynamicDefaults, sharpTransformer } from './sharpTransformer.js'

describe('sharpTransformer', () => {
  it("should default mimeTypes to canResizeImage's allow-list exactly, excluding jxl", () => {
    expect(sharpTransformer().mimeTypes).toEqual([
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      'image/tiff',
      'image/avif',
    ])
  })

  it('should claim only the crop at upload time, because its sizes declare the focal point', async () => {
    // A saved crop gives Sharp work to do, and no other transformer makes variants.
    const args = {
      collectionSlug: 'media',
      doc: { _transforms: { crop: { height: 5, width: 5, x: 0, y: 0 } } },
      mimeType: 'image/png',
      operation: 'upload',
      req: { payload: { collections: {}, config: {} } },
    } as const

    expect(await sharpTransformer().canTransform!(args as never)).toEqual({
      canTransform: true,
      handledTransformKeys: ['crop'],
    })
  })

  it('should not resize in the saved-state phase of a request', async () => {
    const result = await sharpTransformer({ dynamic: true }).canTransform!({
      collectionSlug: 'media',
      doc: {},
      mimeType: 'image/png',
      operation: 'request',
      originalDoc: {},
      purpose: 'persisted-default',
      req: { searchParams: new URLSearchParams('width=10') } as never,
    })

    expect(result).toBe(false)
  })

  it("should apply the collection's maxInputPixels to dynamic resizes", async () => {
    // 2000x2000 is 4,000,000 pixels — within the 50M global cap but over the
    // media collection's 1,000,000 cap.
    const sourceBuffer = await sharp({
      create: { background: { b: 0, g: 128, r: 255 }, channels: 3, height: 2000, width: 2000 },
    })
      .png()
      .toBuffer()
    const transformer = sharpTransformer({
      collections: { media: { maxInputPixels: 1_000_000 } },
      dynamic: true,
    })

    const result = await transformer.handleRequest!({
      collectionSlug: 'media',
      documentID: '1',
      filename: 'photo.png',
      getSourceFile: async () => new Response(sourceBuffer),
      mimeType: 'image/png',
      req: {
        headers: new Headers(),
        method: 'GET',
        searchParams: new URLSearchParams('width=100'),
      },
    } as never)

    expect(result.response?.status).toBe(400)
  })

  it('should apply the global maxInputPixels to dynamic resizes', async () => {
    const sourceBuffer = await sharp({
      create: { background: { b: 0, g: 128, r: 255 }, channels: 3, height: 2000, width: 2000 },
    })
      .png()
      .toBuffer()
    const transformer = sharpTransformer({ dynamic: true, maxInputPixels: 1_000_000 })

    const result = await transformer.handleRequest!({
      collectionSlug: 'media',
      documentID: '1',
      filename: 'photo.png',
      getSourceFile: async () => new Response(sourceBuffer),
      mimeType: 'image/png',
      req: {
        headers: new Headers(),
        method: 'GET',
        searchParams: new URLSearchParams('width=100'),
      },
    } as never)

    expect(result.response?.status).toBe(400)
  })

  it('should reject dynamic.collections that are unknown or not upload-enabled on init', () => {
    const config = {
      collections: [
        { slug: 'media', fields: [], upload: true },
        { slug: 'posts', fields: [] },
      ],
    } as unknown as Config
    const transformer = sharpTransformer({
      dynamic: { collections: ['posts', 'missing'] as unknown as UploadCollectionSlug[] },
    })

    expect(() => transformer.init!(config)).toThrow(
      /not an upload-enabled collection: "posts", "missing"/,
    )
  })

  it('should reject a collection whose upload settings are configured on more than one instance on init', () => {
    const first = sharpTransformer({ collections: { media: { variants: [] } } })
    const second = sharpTransformer({ slug: 'sharp-second', collections: { media: {} } })
    const config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: { transformers: [first, second] },
    } as unknown as Config

    expect(() => second.init!(config)).toThrow(
      /"media" has upload settings on more than one Sharp transformer: "sharp", "sharp-second"/,
    )
  })

  it('should run only the first of two instances that got the same collections object', async () => {
    const collections = {}
    const first = sharpTransformer({ collections })
    const second = sharpTransformer({ slug: 'sharp-second', collections })
    // Only the fields that `init` reads. The cast is needed because a full config needs a build.
    const config = {
      collections: [{ slug: 'media', fields: [], upload: true }],
      upload: { transformers: [first, second] },
    } as unknown as Config
    first.init!(config)
    second.init!(config)
    // A saved crop gives Sharp work to do on a collection that no instance lists.
    const args = {
      collectionSlug: 'media',
      doc: { _transforms: { crop: { height: 5, width: 5, x: 0, y: 0 } } },
      mimeType: 'image/png',
      operation: 'upload',
      req: { payload: { collections: {}, config: {} } },
    } as const

    expect(await first.canTransform!(args as never)).toMatchObject({ canTransform: true })
    expect(await second.canTransform!(args as never)).toBe(false)
  })

  it('should allow different collections configured on different instances', () => {
    const first = sharpTransformer({ collections: { media: {} } })
    const second = sharpTransformer({ slug: 'sharp-second', collections: { photos: {} } })
    const config = {
      collections: [
        { slug: 'media', fields: [], upload: true },
        { slug: 'photos', fields: [], upload: true },
      ],
      upload: { transformers: [first, second] },
    } as unknown as Config

    expect(() => second.init!(config)).not.toThrow()
  })
})

describe('resolveSharpDynamicDefaults', () => {
  it('should default to fit=cover, position=center, maxWidth=4096, maxHeight=4096, maxPixels=16_777_216, withoutEnlargement=false', () => {
    expect(resolveSharpDynamicDefaults()).toEqual({
      fit: 'cover',
      maxHeight: 4096,
      maxPixels: 16_777_216,
      maxWidth: 4096,
      position: 'center',
      withoutEnlargement: false,
    })
  })
})
