import type { UploadTransformer } from 'payload'

import { describe, expect, it } from 'vitest'

import type { SharpTransformerOptions } from './types.js'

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

  it('should reject an override whose name is not declared on the collection', () => {
    const transformer = sharpTransformer({ variants: { unknown: { fit: 'contain' } } })
    const collection = { slug: 'media', fields: [], upload: { imageSizes: [{ name: 'known' }] } }

    expect(() => transformer.init?.({ collection })).toThrow(/media.*unknown.*upload.imageSizes/)
  })

  it.each(['height', 'name', 'variants', 'width'])(
    'should reject %s in an override passed from JavaScript',
    (property) => {
      const options = {
        variants: { thumbnail: { [property]: 100 } },
      } as SharpTransformerOptions
      const transformer = sharpTransformer(options)
      const collection = {
        slug: 'media',
        fields: [],
        upload: { imageSizes: [{ name: 'thumbnail' }] },
      }

      expect(() => transformer.init?.({ collection })).toThrow(/thumbnail.*cannot set/)
    },
  )

  it.each([
    { field: 'fit', native: { fit: 'contain' }, override: { fit: 'contain' } },
    {
      field: 'onSmallerImage',
      native: {},
      override: { onSmallerImage: 'enlarge', withoutEnlargement: false },
    },
    {
      field: 'format',
      native: {},
      override: { format: 'png', formatOptions: { format: 'png' } },
    },
    {
      field: 'quality',
      native: {},
      override: { formatOptions: { format: 'webp', options: { quality: 40 } }, quality: 40 },
    },
  ] as const)('rejects a duplicate $field in a Sharp override', ({ field, native, override }) => {
    const collection = {
      slug: 'media',
      fields: [],
      upload: { imageSizes: [{ name: 'thumbnail', ...native }] },
    }
    const transformer = sharpTransformer({ variants: { thumbnail: override } })

    expect(() => transformer.init?.({ collection })).toThrow(
      new RegExp(`media.*thumbnail.*${field}.*[Ss]et`),
    )
  })

  it.each([
    { override: { format: 'tiff' }, message: /thumbnail.*format.*avif.*jpeg.*png.*webp/ },
    { override: { quality: 0 }, message: /thumbnail.*quality.*1.*100/ },
    { override: { quality: 101 }, message: /thumbnail.*quality.*1.*100/ },
    { override: { quality: 99.5 }, message: /thumbnail.*quality.*1.*100/ },
    {
      override: { onSmallerImage: 'scale' },
      message: /thumbnail.*onSmallerImage.*skip.*retain.*enlarge/,
    },
  ])('validates Sharp shorthand options passed from JavaScript', ({ override, message }) => {
    const collection = {
      slug: 'media',
      fields: [],
      upload: { imageSizes: [{ name: 'thumbnail' }] },
    }
    const options = { variants: { thumbnail: override } } as SharpTransformerOptions

    expect(() => sharpTransformer(options).init?.({ collection })).toThrow(message)
  })

  it('registers each image size with focalPoint as its dependency', async () => {
    const transformer: UploadTransformer = sharpTransformer()
    const collection = {
      slug: 'media',
      fields: [],
      upload: { imageSizes: [{ name: 'thumbnail', height: 100 }] },
    }

    expect(await transformer.init?.({ collection })).toEqual({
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
