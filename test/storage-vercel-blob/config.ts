import { vercelBlobStorage } from '@payloadcms/storage-vercel-blob'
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
import { Users } from './collections/Users.js'
import {
  mediaSlug,
  mediaWithAlwaysInsertFieldsSlug,
  mediaWithDirectAccessSlug,
  mediaWithDynamicPrefixSlug,
  mediaWithPrefixSlug,
  prefix,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const mediaUpload = storageMediaUploadConfig()

dotenv.config({
  path: path.resolve(dirname, '../plugin-cloud-storage/.env.emulated'),
})

// TODO: Load this into CI or have shared creds
dotenv.config({
  path: path.resolve(dirname, '.env'),
})

export default buildConfigWithDefaults({
  suite: 'storage-vercel-blob',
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
      Users,
    ],
    storage: [
      vercelBlobStorage({
        collections: {
          [mediaSlug]: true,
          [mediaWithDirectAccessSlug]: {
            disablePayloadAccessControl: true,
          },
          [mediaWithDynamicPrefixSlug]: true,
          [mediaWithPrefixSlug]: {
            prefix,
          },
        },
        token: process.env.BLOB_READ_WRITE_TOKEN,
      }),
      // Plugin disabled: the prefix field should still be inserted by default
      vercelBlobStorage({
        collections: {
          [mediaWithAlwaysInsertFieldsSlug]: {
            prefix: '',
          },
        },
        enabled: false,
        token: process.env.BLOB_READ_WRITE_TOKEN,
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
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
