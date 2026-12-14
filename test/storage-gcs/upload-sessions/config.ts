import { gcsStorage } from '@payloadcms/storage-gcs'
import dotenv from 'dotenv'
import { generateKeyPairSync } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'path'

import { buildConfigWithDefaults } from '../../buildConfigWithDefaults.js'
import { devUser } from '../../credentials.js'
import { Users } from '../collections/Users.js'
import { videosMissingBucketSlug, videosSlug, videosSmallSegmentsSlug } from '../shared.js'
import { Videos } from './collections/Videos.js'
import { VideosMissingBucket } from './collections/VideosMissingBucket.js'
import { VideosSmallSegments } from './collections/VideosSmallSegments.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

dotenv.config({
  path: path.resolve(dirname, '../../plugin-cloud-storage/.env.emulated'),
})

/** Its own bucket, so this suite never clears another suite's files. */
export const uploadSessionsBucket = 'gcs-upload-sessions'

// The emulator does not check signatures, but the SDK needs a private key to sign segment URLs.
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })

const options = {
  apiEndpoint: process.env.GCS_ENDPOINT,
  credentials: {
    client_email: 'payload-test@test.iam.gserviceaccount.com',
    private_key: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  },
  projectId: process.env.GCS_PROJECT_ID,
}

export default buildConfigWithDefaults({
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname, '..'),
      },
    },
    collections: [Videos, VideosSmallSegments, VideosMissingBucket, Users],
    storage: [
      gcsStorage({
        bucket: uploadSessionsBucket,
        clientUploads: {
          access: ({ req }) => !req.headers.get('x-disallow-access'),
        },
        collections: {
          [videosSlug]: true,
          [videosSmallSegmentsSlug]: true,
        },
        options,
      }),
      gcsStorage({
        bucket: 'gcs-upload-sessions-missing',
        clientUploads: true,
        collections: {
          [videosMissingBucketSlug]: true,
        },
        options,
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
  },
  suite: 'storage-gcs-upload-sessions',
})
