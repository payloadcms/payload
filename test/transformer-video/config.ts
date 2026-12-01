import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { posterVariantName, videoTransformer } from '@payloadcms/transformer-video'
import { ffmpegEngine } from '@payloadcms/transformer-video/ffmpeg'
import path from 'path'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { mediaSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/** Tests only: local disk. The dev demo with S3 client uploads is `demo.config.ts`. */
export default buildConfigWithDefaults({
  config: {
    collections: [
      {
        slug: mediaSlug,
        fields: [],
        upload: {
          /**
           * A video shows its poster in the list and grid views. An image returns `null`, so the
           * admin panel keeps using its Sharp sizes.
           */
          adminThumbnail: ({ doc }) => {
            const variants = doc.variants as
              | Record<string, { filename?: null | string } | null>
              | undefined
            const posterFilename = variants?.[posterVariantName]?.filename

            return posterFilename
              ? `/api/${mediaSlug}/file/${encodeURIComponent(posterFilename)}`
              : null
          },
          mimeTypes: ['image/*', 'video/*'],
          staticDir: path.resolve(dirname, 'media'),
        },
      },
    ],
    upload: {
      transformers: [
        sharpTransformer({
          collections: {
            [mediaSlug]: { variants: [{ name: 'thumbnail', height: 300, width: 400 }] },
          },
          sharp,
        }),
        videoTransformer({
          collections: { [mediaSlug]: { width: 320 } },
          engine: ffmpegEngine(),
        }),
      ],
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
  },
  suite: 'transformer-video',
})
