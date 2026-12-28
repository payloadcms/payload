import { customTransformer } from './customTransformer.js'
import { buildConfig } from 'payload'

export default buildConfig({
  collections: [
    {
      slug: 'media',
      fields: [],
      upload: {
        imageSizes: [{ name: 'square', height: 400, width: 400, fit: 'contain' }],
      },
    },
  ],
  upload: {
    abortOnLimit: true,
    transformers: [customTransformer()],
  },
})
