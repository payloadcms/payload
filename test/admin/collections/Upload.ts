import type { CollectionConfig } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'
import sharp from 'sharp'

import { uploadCollectionSlug } from '../slugs.js'

export const UploadCollection: CollectionConfig = {
  slug: uploadCollectionSlug,
  fields: [
    {
      name: 'title',
      type: 'text',
    },
  ],
  upload: {
    adminThumbnail: () =>
      'https://raw.githubusercontent.com/payloadcms/website/refs/heads/main/public/images/universal-truth.jpg',
    imageSizes: [{ name: 'thumbnail', height: 100, width: 100 }],
    transformers: [sharpTransformer({ sharp })],
  },
  versions: false,
}
