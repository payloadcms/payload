import { s3Storage } from '@payloadcms/storage-s3'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import path from 'path'

import { proveSourceHashTransformer } from '../__helpers/shared/proveSourceHashTransformer.js'
import { storageMediaUploadConfig } from '../__helpers/shared/storageMediaUploadConfig.js'
import { withUploadConfig } from '../__helpers/shared/withUploadConfig.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { Media } from './collections/Media.js'
import { MediaWithAlwaysInsertFields } from './collections/MediaWithAlwaysInsertFields.js'
import { MediaWithDirectAccess } from './collections/MediaWithDirectAccess.js'
import { MediaWithDynamicPrefix } from './collections/MediaWithDynamicPrefix.js'
import { MediaWithPrefix } from './collections/MediaWithPrefix.js'
import { MediaWithSignedDownloads } from './collections/MediaWithSignedDownloads.js'
import { Users } from './collections/Users.js'
import {
  mediaSlug,
  mediaWithAlwaysInsertFieldsSlug,
  mediaWithDirectAccessSlug,
  mediaWithDynamicPrefixSlug,
  mediaWithPrefixSlug,
  mediaWithSignedDownloadsSlug,
  prefix,
} from './shared.js'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const mediaUpload = storageMediaUploadConfig()

// Load config to work with emulated services
dotenv.config({
  path: path.resolve(dirname, '../plugin-cloud-storage/.env.emulated'),
})

export default buildConfigWithDefaults({
  suite: 'storage-s3',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      withUploadConfig({
        collection: Media,
        upload: {
          ...mediaUpload,
          transformers: [proveSourceHashTransformer, ...mediaUpload.transformers],
        },
      }),
      MediaWithAlwaysInsertFields,
      withUploadConfig({
        collection: MediaWithDirectAccess,
        upload: {
          imageSizes: [{ name: 'thumbnail', width: 400, height: 300 }],
          transformers: [sharpTransformer({ variants: { thumbnail: { crop: 'center' } } })],
        },
      }),
      MediaWithDynamicPrefix,
      MediaWithPrefix,
      MediaWithSignedDownloads,
      Users,
    ],
    storage: [
      s3Storage({
        bucket: process.env.S3_BUCKET!,
        collections: {
          [mediaSlug]: true,
          [mediaWithDirectAccessSlug]: {
            disablePayloadAccessControl: true,
          },
          [mediaWithDynamicPrefixSlug]: true,
          [mediaWithPrefixSlug]: {
            prefix,
          },
          [mediaWithSignedDownloadsSlug]: {
            signedDownloads: {
              shouldUseSignedURL: (args) => {
                return args.req.headers.get('X-Disable-Signed-URL') !== 'true'
              },
            },
          },
        },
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
      // Plugin disabled: the prefix field should still be inserted by default
      s3Storage({
        bucket: process.env.S3_BUCKET!,
        collections: {
          [mediaWithAlwaysInsertFieldsSlug]: {
            prefix: '',
          },
        },
        config: {
          credentials: {
            accessKeyId: process.env.S3_ACCESS_KEY_ID!,
            secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
          },
          endpoint: process.env.S3_ENDPOINT,
          forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
          region: process.env.S3_REGION,
        },
        enabled: false,
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
    upload: {
      limits: {
        fileSize: 1_000_000, // 1MB
      },
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
      overrideAccess: true,
    })
  },
})
