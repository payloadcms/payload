import type { ImageSize, UploadConfig } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'

const imageSizes: ImageSize[] = [
  { name: 'square', height: 400, width: 400 },
  { name: 'sixteenByNineMedium', height: 450, width: 900 },
]

export function storageMediaUploadConfig({ resizeMain = true }: { resizeMain?: boolean } = {}): {
  transformers: NonNullable<UploadConfig['transformers']>
} & UploadConfig {
  return {
    imageSizes,
    transformers: [
      sharpTransformer({
        ...(resizeMain && { resizeOptions: { height: 200, position: 'center', width: 200 } }),
        variants: { square: { crop: 'center' }, sixteenByNineMedium: { crop: 'center' } },
      }),
    ],
  }
}
