import type { CollectionConfig } from 'payload'

import { getPayload } from 'payload'

import { mediaUploadConfig } from '../../../__helpers/shared/mediaUploadConfig.js'

export const mediaSlug = 'media'

export const MediaCollection: CollectionConfig = {
  slug: mediaSlug,
  access: {
    create: () => true,
    read: () => true,
  },
  fields: [],
  upload: mediaUploadConfig,
  versions: false,
}
