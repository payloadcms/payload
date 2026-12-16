import { describe, expect, it, vi } from 'vitest'

vi.mock('./sanitize.js', () => ({
  sanitizeConfig: vi.fn((config: unknown) => config),
}))

import type { UploadTransformer } from '../uploads/transformers/types.js'
import type { ImageSize, UploadConfig } from '../uploads/types.js'
import type { Config, StorageAdapter } from './types.js'

import { buildConfig } from './build.js'

const makeConfig = (overrides: Partial<Config> = {}): Config => ({
  collections: [],
  db: { defaultIDType: 'text', init: vi.fn() },
  secret: 'test',
  ...overrides,
})

describe('buildConfig', () => {
  const card: ImageSize = {
    name: 'card',
    admin: { disabled: { column: true } },
    generateImageName: () => 'card.png',
  }
  const imageTransformer: UploadTransformer = {
    slug: 'image',
    handleRequest: async () => ({ status: 'continue' }),
    init: () => ({ variants: [{ name: 'card', usesTransformKeys: ['focalPoint'] }] }),
    mimeTypes: ['image/*'],
  }
  const videoTransformer: UploadTransformer = {
    ...imageTransformer,
    slug: 'video',
    init: () => ({ variants: [{ ...card, usesTransformKeys: ['posterFrame'] }] }),
    mimeTypes: ['video/*'],
  }
  const buildMediaConfig = ({
    imageSizes = [card],
    mimeTypes,
    transformers,
  }: Pick<UploadConfig, 'imageSizes' | 'mimeTypes' | 'transformers'>) =>
    buildConfig(
      makeConfig({
        collections: [
          { slug: 'media', fields: [], upload: { imageSizes, mimeTypes, transformers } },
        ],
      }),
    )

  it.each([
    { mimeType: 'image/*', videoFirst: false },
    { mimeType: 'image/png', videoFirst: true },
  ])(
    'shares a size between $mimeType and video/* with collection metadata',
    async ({ mimeType, videoFirst }) => {
      const canTransform = vi.fn()
      const image = { ...imageTransformer, canTransform, mimeTypes: [mimeType] }
      const transformers = videoFirst ? [videoTransformer, image] : [image, videoTransformer]
      const config = await buildMediaConfig({ transformers })

      expect(config.collections[0]?.upload).toMatchObject({
        variantOwners: expect.arrayContaining([
          {
            slug: 'image',
            mimeTypes: [mimeType],
            variantNames: ['card'],
            variantTransformKeys: { card: ['focalPoint'] },
          },
          {
            slug: 'video',
            mimeTypes: ['video/*'],
            variantNames: ['card'],
            variantTransformKeys: { card: ['posterFrame'] },
          },
        ]),
        variants: [card],
      })
      expect(canTransform).not.toHaveBeenCalled()
    },
  )

  it('accepts a size from a transformer that declares */*', async () => {
    const transformer = { ...imageTransformer, mimeTypes: ['*/*'] }

    const config = await buildMediaConfig({ transformers: [transformer] })

    expect(config.collections[0]?.upload.variants).toMatchObject([card])
  })

  it.each([
    { label: 'no transformer', transformers: [] },
    { label: 'only a video transformer', transformers: [videoTransformer] },
    {
      label: 'an image transformer that registers a different name',
      transformers: [
        { ...imageTransformer, init: () => ({ variants: [{ name: 'other' }] }) },
        videoTransformer,
      ],
    },
  ])('rejects an image size with $label', async ({ transformers }) => {
    await expect(buildMediaConfig({ transformers })).rejects.toThrow(
      /media.*imageSizes.*card.*transformer/,
    )
  })

  it.each([
    { mimeTypes: ['image/png'], transformerMimeType: 'image/jpeg' },
    { mimeTypes: ['video/*'], transformerMimeType: '*/*' },
  ])(
    'rejects an image size without an owner for allowed image MIME types (%#)',
    async ({ mimeTypes, transformerMimeType }) => {
      const transformer = { ...imageTransformer, mimeTypes: [transformerMimeType] }

      await expect(buildMediaConfig({ mimeTypes, transformers: [transformer] })).rejects.toThrow(
        /media.*imageSizes.*card.*transformer/,
      )
    },
  )

  it.each([
    { mimeTypes: [] },
    { mimeTypes: ['image/*'] },
    { mimeTypes: ['image/jpeg'] },
    { mimeTypes: ['*/*'] },
  ])(
    'accepts an image size with an owner for allowed image MIME types (%#)',
    async ({ mimeTypes }) => {
      const transformer = { ...imageTransformer, mimeTypes: ['image/jpeg'] }

      const config = await buildMediaConfig({ mimeTypes, transformers: [transformer] })

      expect(config.collections[0]?.upload.variants).toMatchObject([card])
    },
  )

  it('rejects metadata that conflicts with the collection size', async () => {
    const transformer: UploadTransformer = {
      ...imageTransformer,
      init: () => ({
        variants: [
          {
            name: 'card',
            admin: { disabled: { column: false } },
            generateImageName: () => 'other.png',
          },
        ],
      }),
    }

    const build = buildMediaConfig({ transformers: [transformer] })

    await expect(build).rejects.toThrow(/card.*conflicting `admin`.*imageSizes/)
    await expect(build).rejects.toThrow(/card.*conflicting `generateImageName`.*imageSizes/)
  })

  it.each([
    { imageSizes: [{ name: 'card', fit: 'inside' }], message: /fit.*cover.*contain/ },
    {
      imageSizes: [{ name: 'card', formatOptions: { format: 'webp' } }],
      message: /formatOptions.*override/,
    },
    { imageSizes: [{ name: 'card', width: 0 }], message: /width.*positive integer/ },
    { imageSizes: [null], message: /imageSizes.*object/ },
    { imageSizes: [{ name: 'card' }, { name: 'card' }], message: /duplicate.*card/ },
  ])(
    'rejects invalid imageSizes before transformer init ($message)',
    async ({ imageSizes, message }) => {
      const init = vi.fn()

      // JavaScript configs can pass values the ImageSize type rejects.
      await expect(
        buildMediaConfig({
          imageSizes: imageSizes as ImageSize[],
          transformers: [{ ...imageTransformer, init }],
        }),
      ).rejects.toThrow(message)
      expect(init).not.toHaveBeenCalled()
    },
  )

  it('runs transformer init after plugins and before storage init', async () => {
    const calls: string[] = []
    const transformer: UploadTransformer = {
      ...imageTransformer,
      init: async () => {
        await Promise.resolve()
        calls.push('transformer')
        return { variants: [{ name: 'card' }] }
      },
    }
    const plugin = (config: Config): Config => {
      calls.push('plugin')
      const upload = { imageSizes: [card], transformers: [transformer] }

      return { ...config, collections: [{ slug: 'media', fields: [], upload }] }
    }
    const storageAdapter: StorageAdapter = {
      collections: ['media'],
      init: (config) => {
        calls.push('storage')
        return config
      },
      name: 'test',
    }

    await buildConfig(makeConfig({ plugins: [plugin], storage: [storageAdapter] }))

    expect(calls).toEqual(['plugin', 'transformer', 'storage'])
  })

  it('registers sizes separately when collections share a transformer', async () => {
    const transformer: UploadTransformer = {
      ...imageTransformer,
      init: ({ collection }) => ({ variants: collection.upload.imageSizes }),
    }
    const config = makeConfig({
      collections: ['media', 'photos'].map((slug) => ({
        slug,
        fields: [],
        upload: { imageSizes: [{ name: slug }], transformers: [transformer] },
      })),
    })

    for (const built of [await buildConfig(config), await buildConfig(config)]) {
      expect(built.collections.map(({ upload }) => upload.variants)).toMatchObject([
        [{ name: 'media' }],
        [{ name: 'photos' }],
      ])
    }
  })

  it('rejects a duplicate transformer slug on the same collection', async () => {
    await expect(
      buildMediaConfig({ transformers: [imageTransformer, imageTransformer] }),
    ).rejects.toThrow(/duplicate/i)
  })

  it('directs beta users to move global transformers manually', async () => {
    const upload = { transformers: [imageTransformer] }
    const config = buildConfig(makeConfig({ upload: upload as Config['upload'] }))

    await expect(config).rejects.toThrow(/move.*collection.*upload\.transformers/i)
    await expect(config).rejects.not.toThrow(/codemod/)
  })

  it('rejects the removed top-level sharp option', async () => {
    const config = { ...makeConfig(), sharp: {} }

    await expect(buildConfig(config)).rejects.toThrow(/sharp.*migrate-sharp-to-transformer/i)
  })

  it('rejects removed Sharp settings added by a plugin before transformer init', async () => {
    const init = vi.fn()
    const upload = { resizeOptions: { width: 100 }, transformers: [{ ...imageTransformer, init }] }
    const plugin = (config: Config): Config => ({
      ...config,
      collections: [{ slug: 'media', fields: [], upload }],
    })

    await expect(buildConfig(makeConfig({ plugins: [plugin] }))).rejects.toThrow(/resizeOptions/)
    expect(init).not.toHaveBeenCalled()
  })
})
