import { s3Storage } from '@payloadcms/storage-s3'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { posterVariantName, videoTransformer } from '@payloadcms/transformer-video'
import { ffmpegEngine } from '@payloadcms/transformer-video/ffmpeg'
import dotenv from 'dotenv'
import path from 'path'
import sharp from 'sharp'
import { fileURLToPath } from 'url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { mediaSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

dotenv.config({
  path: path.resolve(dirname, '../plugin-cloud-storage/.env.emulated'),
})

/**
 * Dev demo only: `pnpm dev transformer-video#demo.config.ts`, with LocalStack from
 * `pnpm docker:start`. Client uploads go to S3, files can be large, and the dashboard shows the
 * upload dropzone. The tests use `config.ts`.
 */
export default buildConfigWithDefaults({
  config: {
    admin: {
      dashboard: {
        // `upload-dropzone` is a built-in widget: Payload adds it when a config has an upload
        // collection. This puts it at the top of the dashboard for the demo.
        defaultLayout: [
          { data: {}, widgetSlug: 'upload-dropzone', width: 'full' },
          { widgetSlug: 'collections', width: 'full' },
        ],
        widgets: [],
      },
    },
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
    storage: [
      // Client uploads: the browser sends the file straight to S3 (LocalStack on port 4566), and
      // the server gets only a receipt. The poster hook then reads the video from S3.
      s3Storage({
        bucket: process.env.S3_BUCKET!,
        clientUploads: true,
        // No `prefix`: the `adminThumbnail` function above builds the URL from the file name only,
        // so a prefix (`?prefix=...`) would break the thumbnail.
        collections: { [mediaSlug]: true },
        config: {
          credentials: {
            accessKeyId: process.env.S3_ACCESS_KEY_ID!,
            secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
          },
          endpoint: process.env.S3_ENDPOINT,
          forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
          region: process.env.S3_REGION,
        },
      }),
    ],
    upload: {
      // Large enough to try real videos in the dev server. The defaults are 20 MB per file and
      // 50 MB per request.
      limits: { fileSize: 200 * 1024 * 1024 },
      requestSizeLimit: 200 * 1024 * 1024,
      transformers: [
        sharpTransformer({
          collections: {
            [mediaSlug]: { variants: [{ name: 'thumbnail', height: 300, width: 400 }] },
          },
          sharp,
        }),
        videoTransformer({
          collections: { [mediaSlug]: {} },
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
