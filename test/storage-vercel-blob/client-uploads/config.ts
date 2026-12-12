import { vercelBlobStorage } from '@payloadcms/storage-vercel-blob'
import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import path from 'path'

import { buildConfigWithDefaults } from '../../buildConfigWithDefaults.js'
import { devUser } from '../../credentials.js'
import { localizedMedia, localizedMediaSlug } from '../../plugin-cloud-storage/localizedMedia.js'
import { Media } from '../collections/Media.js'
import { MediaWithPrefix } from '../collections/MediaWithPrefix.js'
import { Users } from '../collections/Users.js'
import { mediaSlug, mediaWithPrefixSlug, prefix } from '../shared.js'
import { MediaContainer } from './collections/MediaContainer.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

dotenv.config({
  path: path.resolve(dirname, '../../plugin-cloud-storage/.env.emulated'),
})

export default buildConfigWithDefaults({
  suite: 'storage-vercel-blob-client-uploads',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname, '..'),
      },
    },
    collections: [
      { ...localizedMedia, versions: false },
      Media,
      MediaWithPrefix,
      MediaContainer,
      Users,
    ],
    localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
    storage: [
      vercelBlobStorage({
        clientUploads: {
          access: ({ req }) => (req.headers.get('x-disallow-access') ? false : true),
        },
        collections: {
          [mediaSlug]: true,
          [localizedMediaSlug]: true,
          [mediaWithPrefixSlug]: {
            prefix,
          },
        },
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
