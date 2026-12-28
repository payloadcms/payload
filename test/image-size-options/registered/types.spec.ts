import type { CollectionConfig, Config, ImageSize } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { describe, expect, test } from 'tstyche'

type CollectionUpload = Exclude<NonNullable<CollectionConfig['upload']>, boolean>

describe('image sizes when Sharp is installed', () => {
  test('keeps the same processor-independent collection shape', () => {
    expect<CollectionUpload['imageSizes']>().type.toBe<ImageSize[] | undefined>()
    expect<'kernel' extends keyof ImageSize ? true : false>().type.toBe<false>()
    expect<'withoutEnlargement' extends keyof ImageSize ? true : false>().type.toBe<false>()
    expect<keyof ImageSize>().type.toBe<
      'admin' | 'fit' | 'generateImageName' | 'height' | 'name' | 'width'
    >()
    expect<
      'transformers' extends keyof NonNullable<Config['upload']> ? true : false
    >().type.toBe<false>()
  })

  test('allows processing options in a named override', () => {
    sharpTransformer({
      variants: {
        thumbnail: { format: 'avif', kernel: 'lanczos3', onSmallerImage: 'retain', quality: 75 },
      },
    })
    sharpTransformer()
  })

  test('rejects dimensions and nested variants in a named override', () => {
    type Overrides = NonNullable<Parameters<typeof sharpTransformer>[0]>['variants']

    expect<{ thumbnail: { width: number } }>().type.not.toBeAssignableTo<Overrides>()
    expect<{ thumbnail: { variants: [] } }>().type.not.toBeAssignableTo<Overrides>()
  })
})
