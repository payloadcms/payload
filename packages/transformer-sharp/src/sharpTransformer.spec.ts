import { describe, expect, it } from 'vitest'

import type { SharpTransformerOptions } from './types.js'

import { resolveSharpDynamicDefaults, sharpTransformer } from './sharpTransformer.js'

describe('sharpTransformer', () => {
  const collection = {
    slug: 'media',
    fields: [],
    upload: { imageSizes: [{ name: 'thumbnail', width: 100, fit: 'cover' as const }] },
  }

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

  it('rejects a Sharp override for an undeclared size', () => {
    const transformer = sharpTransformer({ variants: { unknown: { fit: 'contain' } } })

    expect(() => transformer.init?.({ collection })).toThrow(/media.*unknown.*upload.imageSizes/)
  })

  it('rejects a width in a Sharp override from JavaScript', () => {
    const transformer = sharpTransformer({
      // @ts-expect-error JavaScript can pass collection-owned options here.
      variants: { thumbnail: { width: 200 } },
    })

    expect(() => transformer.init?.({ collection })).toThrow(/thumbnail.*cannot set width/)
  })

  it.each([
    { override: { fit: 'cover' }, conflict: 'fit in upload.imageSizes' },
    {
      override: { onSmallerImage: 'enlarge', withoutEnlargement: false },
      conflict: 'onSmallerImage and withoutEnlargement',
    },
    {
      override: { format: 'webp', formatOptions: { format: 'webp' } },
      conflict: 'format and formatOptions.format',
    },
    {
      override: { quality: 40, formatOptions: { format: 'webp', options: { quality: 40 } } },
      conflict: 'quality and formatOptions.options.quality',
    },
  ] as const)('rejects conflicting $conflict', ({ conflict, override }) => {
    const transformer = sharpTransformer({ variants: { thumbnail: override } })

    expect(() => transformer.init?.({ collection })).toThrow(conflict)
  })

  it.each([
    { override: { format: 'tiff' }, message: /format.*avif.*jpeg.*png.*webp/ },
    { override: { quality: 99.5 }, message: /quality.*1.*100/ },
    { override: { onSmallerImage: 'scale' }, message: /onSmallerImage.*skip.*retain.*enlarge/ },
  ])('rejects invalid shorthand from JavaScript ($message)', ({ override, message }) => {
    // JavaScript can pass values the Sharp override type rejects.
    const options = { variants: { thumbnail: override } } as SharpTransformerOptions

    expect(() => sharpTransformer(options).init?.({ collection })).toThrow(message)
  })

  it('registers an image size with focalPoint as its dependency', async () => {
    expect(await sharpTransformer().init?.({ collection })).toEqual({
      hasImageAdjustments: false,
      variants: [{ name: 'thumbnail', usesTransformKeys: ['focalPoint'] }],
    })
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
