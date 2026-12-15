import type { CollectionConfig } from 'payload'

import { mediaUploadConfig } from '../../../__helpers/shared/mediaUploadConfig.js'

export const mediaSlug = 'media'

export const MediaCollection: CollectionConfig = {
  slug: mediaSlug,
  access: {
    create: () => true,
    read: () => true,
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      defaultValue: 'Accessibility test image',
      required: true,
    },
  ],
  upload: {
    ...mediaUploadConfig,
    mimeTypes: ['image/*'],
  },
  versions: false,
}
