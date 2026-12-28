import type { CollectionConfig } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'
export const Media: CollectionConfig = {
  slug: 'media',
  access: {
    read: () => true,
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
    },
  ],
  upload: { transformers: [sharpTransformer()] },
}
