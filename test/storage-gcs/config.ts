import { gcsStorage } from '@payloadcms/storage-gcs'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import path from 'path'

import { proveSourceHashTransformer } from '../__helpers/shared/proveSourceHashTransformer.js'
import { storageMediaSharpOptions } from '../__helpers/shared/storageMediaSharpOptions.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { localizedMedia, localizedMediaSlug } from '../plugin-cloud-storage/localizedMedia.js'
import { Media } from './collections/Media.js'
import { MediaWithAlwaysInsertFields } from './collections/MediaWithAlwaysInsertFields.js'
import { MediaWithPrefix } from './collections/MediaWithPrefix.js'
import { Users } from './collections/Users.js'
import {
  mediaSlug,
  mediaWithAlwaysInsertFieldsSlug,
  mediaWithPrefixSlug,
  prefix,
} from './shared.js'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const uploadOptions = {
  transformers: [
    proveSourceHashTransformer,
    sharpTransformer({
      collections: {
        [mediaSlug]: storageMediaSharpOptions,
      },
    }),
  ],
}

// Load config to work with emulated services
dotenv.config({
  path: path.resolve(dirname, '../plugin-cloud-storage/.env.emulated'),
})

export default buildConfigWithDefaults({
  suite: 'storage-gcs',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [localizedMedia, Media, MediaWithAlwaysInsertFields, MediaWithPrefix, Users],
    localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
    storage: [
      gcsStorage({
        bucket: process.env.GCS_BUCKET,
        collections: {
          [localizedMediaSlug]: true,
          [mediaSlug]: true,
          [mediaWithPrefixSlug]: {
            prefix,
          },
        },
        options: {
          apiEndpoint: process.env.GCS_ENDPOINT,
          projectId: process.env.GCS_PROJECT_ID,
        },
      }),
      // Plugin disabled: the prefix field should still be inserted by default
      gcsStorage({
        bucket: process.env.GCS_BUCKET,
        collections: {
          [mediaWithAlwaysInsertFieldsSlug]: {
            prefix: '',
          },
        },
        enabled: false,
        options: {
          apiEndpoint: process.env.GCS_ENDPOINT,
          projectId: process.env.GCS_PROJECT_ID,
        },
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
    upload: uploadOptions,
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
