import type { UploadConfig } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'
import sharp from 'sharp'

export const mediaUploadConfig: UploadConfig = {
  crop: true,
  focalPoint: true,
  imageSizes: [
    { name: 'thumbnail', height: 200, width: 200 },
    { name: 'medium', height: 800, width: 800 },
    { name: 'large', height: 1200, width: 1200 },
  ],
  transformers: [sharpTransformer({ sharp })],
}
