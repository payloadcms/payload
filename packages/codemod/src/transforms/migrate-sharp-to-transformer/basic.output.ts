import sharp from 'sharp'
import { buildConfig } from 'payload'
import { sharpTransformer } from '@payloadcms/transformer-sharp'

export default buildConfig({
  collections: [
    {
      slug: 'media',
      fields: [],
      upload: {
        crop: false,
        imageSizes: [{ name: 'square', height: 400, width: 400 }],
        staticDir: 'media',
        transformers: [sharpTransformer({ resizeOptions: {
                    width: 200,
                    height: 200,
                  }, sharp })],
      },
    },
  ]
})
