import { describe, expect, it, vi } from 'vitest'

vi.mock('./sanitize.js', () => ({
  sanitizeConfig: vi.fn((config: unknown) => config),
}))

import type { UploadTransformer } from '../uploads/transformers/types.js'
import type { ImageSize } from '../uploads/types.js'
import type { Config, StorageAdapter } from './types.js'

import { buildConfig } from './build.js'

type ConfigUpload = NonNullable<Config['collections']>[number]['upload']

const makeConfig = (overrides: Partial<Config> = {}): Config => ({
  collections: [],
  secret: 'test',
  ...overrides,
})

describe('buildConfig', () => {
  const nativeCard: ImageSize = {
    name: 'card',
    admin: { disabled: { column: true } },
    generateImageName: ({ extension, sizeName }) => `native-${sizeName}.${extension}`,
    width: 640,
  }
  const imageProvider: UploadTransformer = {
    slug: 'image',
    handleRequest: () => Promise.resolve({ status: 'continue' }),
    init: () => ({ variants: [{ name: 'card', usesTransformKeys: ['focalPoint'] }] }),
    mimeTypes: ['image/*'],
  }
  const videoProvider: UploadTransformer = {
    slug: 'video',
    handleRequest: () => Promise.resolve({ status: 'continue' }),
    init: () => ({
      variants: [
        {
          name: 'card',
          admin: { disabled: { column: true } },
          generateImageName: nativeCard.generateImageName,
          usesTransformKeys: ['posterFrame'],
        },
      ],
    }),
    mimeTypes: ['video/*'],
  }
  const buildMediaConfig = ({ transformers }: { transformers: UploadTransformer[] }) =>
    buildConfig(
      makeConfig({
        collections: [
          { slug: 'media', fields: [], upload: { imageSizes: [nativeCard], transformers } },
        ],
      }),
    )

  it.each([
    [imageProvider, videoProvider],
    [videoProvider, imageProvider],
  ])('applies collection metadata before comparing disjoint owners', async (first, second) => {
    const built = await buildMediaConfig({ transformers: [first, second] })

    expect(built.collections[0]?.upload).toMatchObject({
      variantOwners: expect.arrayContaining([
        {
          slug: 'image',
          mimeTypes: ['image/*'],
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
      variants: [
        { name: 'card', admin: nativeCard.admin, generateImageName: nativeCard.generateImageName },
      ],
    })
  })

  it.each([
    { admin: { disabled: { column: false } }, option: 'admin' },
    { generateImageName: () => 'different.png', option: 'generateImageName' },
  ])('rejects a provider that redefines native $option', async ({ option, ...metadata }) => {
    const transformer: UploadTransformer = {
      ...imageProvider,
      init: () => ({ variants: [{ name: 'card', ...metadata }] }),
    }

    await expect(buildMediaConfig({ transformers: [transformer] })).rejects.toThrow(
      new RegExp(`image[\\s\\S]*media[\\s\\S]*card[\\s\\S]*${option}[\\s\\S]*imageSizes`),
    )
  })

  it.each([
    { imageSizes: [{ name: 'thumb', fit: 'inside' }], message: /fit.*cover.*contain/ },
    { imageSizes: [{ name: 'thumb', fit: 'pad' }], message: /fit.*cover.*contain.*override/ },
    { imageSizes: [{ name: 'thumb', fit: 'fill' }], message: /fit.*cover.*contain.*override/ },
    { imageSizes: [{ name: 'thumb', position: 'top' }], message: /position.*override/ },
    { imageSizes: [{ name: 'thumb', background: '#fff' }], message: /background.*override/ },
    {
      imageSizes: [{ name: 'thumb', onSmallerImage: 'retain' }],
      message: /onSmallerImage.*override/,
    },
    { imageSizes: [{ name: 'thumb', format: 'webp' }], message: /format.*override/ },
    { imageSizes: [{ name: 'thumb', quality: 80 }], message: /quality.*override/ },
    { imageSizes: [{ name: 'thumb', width: 0 }], message: /width.*positive integer/ },
    { imageSizes: [null], message: /imageSizes.*object/ },
    { imageSizes: [{ name: 'thumb' }, { name: 'thumb' }], message: /duplicate.*thumb/ },
    {
      imageSizes: [{ name: 'thumb', formatOptions: { format: 'webp' } }],
      message: /formatOptions.*sharpTransformer/,
    },
  ])(
    'validates native image sizes before calling the provider',
    async ({ imageSizes, message }) => {
      const init = vi.fn()
      const upload = {
        imageSizes,
        transformers: [{ slug: 'test', init, mimeTypes: ['image/*'] }],
      }
      const collections = [{ slug: 'media', fields: [], upload: upload as ConfigUpload }]

      await expect(buildConfig(makeConfig({ collections }))).rejects.toThrow(message)
      expect(init).not.toHaveBeenCalled()
    },
  )

  it('should direct JavaScript configs with global transformers to collection upload config', async () => {
    const legacyUpload = { transformers: [{ mimeTypes: ['image/*'], slug: 'sharp' }] }

    await expect(
      buildConfig(makeConfig({ upload: legacyUpload as Config['upload'] })),
    ).rejects.toThrow(/move.*collection.*upload\.transformers/i)
  })

  it('should reject image sizes on a collection without an image size provider', async () => {
    const upload = { imageSizes: [{ name: 'thumbnail', width: 100 }] }

    await expect(
      buildConfig(makeConfig({ collections: [{ slug: 'attachments', fields: [], upload }] })),
    ).rejects.toThrow(/attachments.*imageSizes.*transformer/i)
  })

  it.each(['image/png', '*/*'])(
    'accepts an image size registered by a transformer that declares %s',
    async (mimeType) => {
      const canTransform = vi.fn()
      const transformer = { ...imageProvider, canTransform, mimeTypes: [mimeType] }

      const built = await buildMediaConfig({ transformers: [transformer] })

      expect(built.collections[0]?.upload).toMatchObject({ variants: [{ name: 'card' }] })
      expect(canTransform).not.toHaveBeenCalled()
    },
  )

  it('rejects an image size registered only by a video transformer', async () => {
    await expect(buildMediaConfig({ transformers: [videoProvider] })).rejects.toThrow(
      /media.*imageSizes.*card.*transformer/i,
    )
  })

  it('requires the image transformer to register the configured size by name', async () => {
    const transformer: UploadTransformer = {
      ...imageProvider,
      init: () => ({ variants: [{ name: 'thumbnail' }] }),
    }

    await expect(buildMediaConfig({ transformers: [transformer, videoProvider] })).rejects.toThrow(
      /media.*imageSizes.*card.*transformer/i,
    )
  })

  it('should initialize a plugin-provided transformer before storage adapters', async () => {
    const callOrder: string[] = []
    const transformer: UploadTransformer = {
      handleRequest: () => Promise.resolve({ status: 'continue' }),
      init: async ({ collection }) => {
        await Promise.resolve()
        callOrder.push(`transformer-init:${collection.slug}`)
        return { variants: collection.upload.imageSizes }
      },
      mimeTypes: ['image/*'],
      slug: 'test-transformer',
    }
    const plugin = (config: Config): Config => {
      callOrder.push('plugin')
      return {
        ...config,
        collections: [
          {
            slug: 'media',
            fields: [],
            upload: { imageSizes: [{ name: 'card', width: 400 }], transformers: [transformer] },
          },
        ],
      }
    }
    const storageAdapter: StorageAdapter = {
      init: (config) => {
        callOrder.push('storage-init')
        return config
      },
      name: 'test',
    } as StorageAdapter

    const config = await buildConfig(makeConfig({ plugins: [plugin], storage: [storageAdapter] }))

    expect(callOrder).toEqual(['plugin', 'transformer-init:media', 'storage-init'])
    expect(config.collections[0]?.upload).toMatchObject({
      imageSizes: [{ name: 'card', width: 400 }],
      variants: [{ name: 'card' }],
    })
  })

  it('keeps registrations independent when collections share a transformer', async () => {
    const transformer: UploadTransformer = {
      handleRequest: () => Promise.resolve({ status: 'continue' }),
      init: ({ collection }) => ({ variants: collection.upload.imageSizes }),
      mimeTypes: ['image/*'],
      slug: 'shared',
    }

    const config = makeConfig({
      collections: ['media', 'photos'].map((slug) => ({
        slug,
        fields: [],
        upload: { imageSizes: [{ name: slug }], transformers: [transformer] },
      })),
    })

    for (let run = 0; run < 2; run++) {
      const built = await buildConfig(config)
      expect(built.collections[0]?.upload).toMatchObject({ variants: [{ name: 'media' }] })
      expect(built.collections[1]?.upload).toMatchObject({ variants: [{ name: 'photos' }] })
    }
  })

  it('rejects a duplicate transformer slug on the same collection', async () => {
    const stage: UploadTransformer = { mimeTypes: ['image/*'], slug: 'stage' }

    await expect(
      buildConfig(
        makeConfig({
          collections: [
            { slug: 'media', fields: [], upload: { transformers: [stage, { ...stage }] } },
          ],
        }),
      ),
    ).rejects.toThrow(/duplicate/i)
  })

  it('should reject a config still using the removed top-level sharp option', async () => {
    await expect(buildConfig({ ...makeConfig(), sharp: {} } as unknown as Config)).rejects.toThrow(
      /sharp/i,
    )
  })

  it('should reject removed Sharp settings a plugin adds, before any transformer init runs', async () => {
    const transformer: UploadTransformer = {
      init: vi.fn(),
      mimeTypes: ['image/*'],
      slug: 'test-transformer',
    }

    const plugin = (config: Config): Config => ({
      ...config,
      collections: [
        {
          slug: 'media',
          fields: [],
          upload: { resizeOptions: { width: 100 }, transformers: [transformer] },
        },
      ] as unknown as Config['collections'],
    })

    await expect(buildConfig(makeConfig({ plugins: [plugin] }))).rejects.toThrow(/resizeOptions/)
    expect(transformer.init).not.toHaveBeenCalled()
  })
})
