import type { I18nClient } from '@payloadcms/translations'

import type { SanitizedCollectionConfig } from './types.js'

import { describe, expect, it } from 'vitest'

import { createClientCollectionConfig } from './client.js'

describe('createClientCollectionConfig', () => {
  it('should omit variantOwners from the client upload config', () => {
    const clientCollection = createClientCollectionConfig({
      collection: {
        slug: 'media',
        upload: {
          variantOwners: [{ slug: 'cdn', mimeTypes: ['image/*'], variantNames: ['card'] }],
          variants: [{ name: 'card' }],
        },
      } as unknown as SanitizedCollectionConfig,
      defaultIDType: 'text',
      i18n: {} as I18nClient,
      importMap: {},
    })

    expect(clientCollection.upload.variants).toEqual([{ name: 'card' }])
    expect(clientCollection.upload).not.toHaveProperty('variantOwners')
  })
})
