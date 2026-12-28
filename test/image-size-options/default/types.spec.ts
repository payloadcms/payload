import type { CollectionConfig, ImageSize, SanitizedUploadConfig } from 'payload'

import { describe, expect, test } from 'tstyche'

type CollectionUploadConfig = Exclude<NonNullable<CollectionConfig['upload']>, boolean>
type SanitizedImageSize = NonNullable<SanitizedUploadConfig['variants']>[number]

describe('default image size options', () => {
  test('should carry no processor-specific options when no provider is registered', () => {
    expect<'kernel' extends keyof ImageSize ? true : false>().type.toBe<false>()
    expect<'withoutEnlargement' extends keyof ImageSize ? true : false>().type.toBe<false>()
    expect<{
      admin?: never
      generateImageName?: never
      height: number
      name: string
      width: number
    }>().type.toBeAssignableTo<ImageSize>()
  })

  test('supports frame sizing and metadata without a provider type', () => {
    expect<keyof ImageSize>().type.toBe<
      'admin' | 'fit' | 'generateImageName' | 'height' | 'name' | 'width'
    >()
    expect<ImageSize['fit']>().type.toBe<'contain' | 'cover' | undefined>()
  })

  test('should project the common metadata into registered variants', () => {
    expect<SanitizedImageSize>().type.toBe<
      Pick<ImageSize, 'admin' | 'generateImageName' | 'name'>
    >()
  })

  test('should allow imageSizes to be authored on a collection upload configuration', () => {
    expect<CollectionUploadConfig['imageSizes']>().type.toBe<ImageSize[] | undefined>()
  })

  test('should not allow variants to be authored on a collection upload configuration', () => {
    expect<'variants' extends keyof CollectionUploadConfig ? true : false>().type.toBe<false>()
  })
})
