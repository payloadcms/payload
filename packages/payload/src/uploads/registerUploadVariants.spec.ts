import type { UploadTransformer } from './transformers/types.js'
import type { SanitizedUploadConfig, UploadVariantRegistration } from './types.js'

import { describe, expect, it } from 'vitest'

import { registerUploadVariants } from './registerUploadVariants.js'

const transformers = [
  { slug: 'cdn', mimeTypes: ['image/png', 'image/webp'] },
  { slug: 'sharp', mimeTypes: ['image/jpeg', 'image/png'] },
  { slug: 'video', mimeTypes: ['video/*'] },
  { slug: 'poster', mimeTypes: ['video/mp4'] },
  { slug: 'blur', mimeTypes: ['video/*', 'image/png'] },
  { slug: 'everything', mimeTypes: ['*/*'] },
] satisfies UploadTransformer[]

const makeConfig = (): Partial<SanitizedUploadConfig> => ({ staticDir: 'media' })

const register = ({
  collections,
  config,
  transformerSlug,
}: {
  collections: { media: { variants: UploadVariantRegistration[] } }
  config: Partial<SanitizedUploadConfig>
  transformerSlug: string
}) =>
  registerUploadVariants({
    collectionSlug: 'media',
    transformer: transformers.find(({ slug }) => slug === transformerSlug)!,
    upload: config,
    variants: collections.media.variants,
  })

/** Registers each `[transformerSlug, variantNames]` in order. */
const registerAll = (registrations: [string, string[]][]): Partial<SanitizedUploadConfig> =>
  registrations.reduce(
    (config, [transformerSlug, names]) =>
      register({
        collections: { media: { variants: names.map((name) => ({ name })) } },
        config,
        transformerSlug,
      }),
    makeConfig(),
  )

describe('registerUploadVariants', () => {
  it('should register names and admin options only, with the transformer as the owner', () => {
    const result = register({
      collections: { media: { variants: [{ name: 'card', width: 800 } as { name: string }] } },
      config: makeConfig(),
      transformerSlug: 'cdn',
    })

    expect(result).toEqual({
      staticDir: 'media',
      variantOwners: [
        { slug: 'cdn', mimeTypes: ['image/png', 'image/webp'], variantNames: ['card'] },
      ],
      variants: [{ admin: undefined, generateImageName: undefined, name: 'card' }],
    })
  })

  it('should save the keys a variant uses with its owner, and not on the variants', () => {
    const result = register({
      collections: {
        media: {
          variants: [{ name: 'square', usesTransformKeys: ['focalPoint'] }, { name: 'card' }],
        },
      },
      config: makeConfig(),
      transformerSlug: 'poster',
    })

    expect(result).toEqual({
      staticDir: 'media',
      variantOwners: [
        {
          slug: 'poster',
          mimeTypes: ['video/mp4'],
          variantNames: ['square', 'card'],
          variantTransformKeys: { square: ['focalPoint'] },
        },
      ],
      variants: [
        { admin: undefined, generateImageName: undefined, name: 'square' },
        { admin: undefined, generateImageName: undefined, name: 'card' },
      ],
    })
  })

  it('should throw when the keys a variant uses are not non-empty strings', () => {
    expect(() =>
      register({
        collections: { media: { variants: [{ name: 'square', usesTransformKeys: [''] }] } },
        config: makeConfig(),
        transformerSlug: 'poster',
      }),
    ).toThrow(
      'collections."media".variants."square".usesTransformKeys must be an array of non-empty strings.',
    )
  })

  it('should preserve registered sizes and their owner when another transformer has no sizes', () => {
    const config = register({
      collections: { media: { variants: [{ name: 'card' }] } },
      config: makeConfig(),
      transformerSlug: 'cdn',
    })

    const result = register({
      collections: { media: { variants: [] } },
      config,
      transformerSlug: 'sharp',
    })

    expect(result).toMatchObject({
      variantOwners: [{ slug: 'cdn', variantNames: ['card'] }],
      variants: [{ name: 'card' }],
    })
  })

  it('should merge a second owner whose MIME types do not overlap', () => {
    const result = registerAll([
      ['sharp', ['thumbnail', 'card']],
      ['video', ['thumbnail']],
    ])

    expect(result).toMatchObject({
      variantOwners: [
        { slug: 'sharp', variantNames: ['thumbnail', 'card'] },
        { slug: 'video', mimeTypes: ['video/*'], variantNames: ['thumbnail'] },
      ],
      variants: [{ name: 'thumbnail' }, { name: 'card' }],
    })
  })

  it('should allow two owners with different names on one MIME type', () => {
    const result = registerAll([
      ['poster', ['thumbnail']],
      ['video', ['blurhash']],
    ])

    expect(result.variantOwners?.map(({ slug }) => slug)).toEqual(['poster', 'video'])
  })

  it('should give the same variants whichever owner registers first', () => {
    const names = (config: Partial<SanitizedUploadConfig>) =>
      config.variants?.map(({ name }) => name).sort()

    expect(
      names(
        registerAll([
          ['sharp', ['thumbnail', 'card']],
          ['video', ['thumbnail']],
        ]),
      ),
    ).toEqual(
      names(
        registerAll([
          ['video', ['thumbnail']],
          ['sharp', ['thumbnail', 'card']],
        ]),
      ),
    )
  })

  it('should throw when two owners of one name have MIME types that overlap', () => {
    expect(() =>
      registerAll([
        ['video', ['thumbnail']],
        ['poster', ['thumbnail']],
      ]),
    ).toThrow(
      'Invalid upload variants from transformer "poster":\ncollections."media".variants."thumbnail": "poster" and "video" both make it for "video/mp4". A variant name can have only one owner for each MIME type.',
    )
  })

  it('should throw when an owner of every MIME type shares a name with another owner', () => {
    expect(() =>
      registerAll([
        ['video', ['thumbnail']],
        ['everything', ['thumbnail']],
      ]),
    ).toThrow('"everything" and "video" both make it for "*/*"')
  })

  it('should throw when two owners give one variant name different admin options', () => {
    const config = register({
      collections: {
        media: { variants: [{ name: 'thumbnail', admin: { disabled: { column: true } } }] },
      },
      config: makeConfig(),
      transformerSlug: 'sharp',
    })

    expect(() =>
      register({
        collections: { media: { variants: [{ name: 'thumbnail' }] } },
        config,
        transformerSlug: 'video',
      }),
    ).toThrow(
      'collections."media".variants."thumbnail" has different `admin` or `generateImageName` options in "sharp" and "video". Give the shared name the same options.',
    )
  })

  it.for([
    { name: 'no admin options and empty ones', first: undefined, second: {} },
    {
      name: 'the same admin options in another key order',
      first: { disabled: { column: true, filter: false } },
      second: { disabled: { filter: false, column: true } },
    },
  ])('should accept two owners of one name with $name', ({ first, second }) => {
    const config = register({
      collections: { media: { variants: [{ name: 'thumbnail', admin: first }] } },
      config: makeConfig(),
      transformerSlug: 'sharp',
    })

    expect(() =>
      register({
        collections: { media: { variants: [{ name: 'thumbnail', admin: second }] } },
        config,
        transformerSlug: 'video',
      }),
    ).not.toThrow()
  })

  it('should throw when one transformer registers the same collection twice', () => {
    expect(() =>
      registerAll([
        ['video', ['thumbnail']],
        ['video', ['poster']],
      ]),
    ).toThrow('collections."media": "video" already registered variants on "media".')
  })

  it.each(['../card', 'a/card', 'a\\card'])(
    'should reject the size name %j, which is not a safe file name part',
    (name) => {
      expect(() =>
        register({
          collections: { media: { variants: [{ name }] } },
          config: makeConfig(),
          transformerSlug: 'cdn',
        }),
      ).toThrow(
        `collections."media".variants uses name "${name}", which contains a path separator or "..". Size names are part of file names.`,
      )
    },
  )
})
