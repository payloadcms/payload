import type { ImageSize } from 'payload'

import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import path from 'path'
import { fileURLToPath } from 'url'

import { withUploadConfig } from '../__helpers/shared/withUploadConfig.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { publicVersionedCloudAdapter } from '../plugin-cloud-storage/versionedCloudStorage.js'
import { DynamicMedia } from './collections/DynamicMedia.js'
import { PublicCloudMedia } from './collections/PublicCloudMedia.js'
import { RestrictedDynamicMedia } from './collections/RestrictedDynamicMedia.js'
import { VersionedCloudMedia } from './collections/VersionedCloudMedia.js'
import { VersionedDynamicMedia } from './collections/VersionedDynamicMedia.js'
import { publicCloudMediaSlug, versionedCloudMediaSlug } from './shared.js'
import {
  declinedArchiveTransformer,
  requestCropTransformer,
  uploadCropTransformer,
  uploadStageTransformer,
} from './transformers.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const card = [
  {
    name: 'card',
    fit: 'contain',
    height: 300,
    width: 400,
  },
] satisfies ImageSize[]

export default buildConfigWithDefaults({
  suite: 'upload-dynamic',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      withUploadConfig({
        collection: DynamicMedia,
        upload: {
          imageSizes: card,
          transformers: [uploadCropTransformer, uploadStageTransformer, requestCropTransformer],
        },
      }),
      withUploadConfig({
        collection: PublicCloudMedia,
        upload: { transformers: [requestCropTransformer] },
      }),
      withUploadConfig({
        collection: RestrictedDynamicMedia,
        upload: { imageSizes: card, transformers: [requestCropTransformer] },
      }),
      withUploadConfig({
        collection: VersionedDynamicMedia,
        upload: {
          imageSizes: card,
          transformers: [uploadCropTransformer, requestCropTransformer, declinedArchiveTransformer],
        },
      }),
      withUploadConfig({
        collection: VersionedCloudMedia,
        upload: {
          imageSizes: card,
          transformers: [uploadCropTransformer, requestCropTransformer],
        },
      }),
    ],
    localization: { defaultLocale: 'en', locales: ['en', 'es'] },
    plugins: [
      cloudStoragePlugin({
        collections: {
          [publicCloudMediaSlug]: {
            adapter: publicVersionedCloudAdapter,
            disablePayloadAccessControl: true,
          },
          [versionedCloudMediaSlug]: {
            adapter: publicVersionedCloudAdapter,
            disablePayloadAccessControl: true,
          },
        },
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
