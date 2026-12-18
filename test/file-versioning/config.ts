import type { UploadTransformer } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { withUploadConfig } from '../__helpers/shared/withUploadConfig.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { ConvertedMedia } from './collections/ConvertedMedia/index.js'
import { DraftMedia } from './collections/DraftMedia/index.js'
import { LegacyMedia } from './collections/LegacyMedia/index.js'
import { LocalizedMedia } from './collections/LocalizedMedia/index.js'
import { Media } from './collections/Media/index.js'
import { PlainMedia } from './collections/PlainMedia/index.js'
import { TransformedMedia } from './collections/TransformedMedia/index.js'
import { TrashMedia } from './collections/TrashMedia/index.js'
import { flipStagePlannedMimeTypes, flipStageRuns } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const migrationDir = process.env.FILE_VERSIONING_MIGRATION_DIR
const hasLegacySchema = process.env.FILE_VERSIONING_LEGACY_SCHEMA === 'true'

const migrationDb = migrationDir
  ? process.env.PAYLOAD_DATABASE === 'postgres'
    ? (await import('@payloadcms/db-postgres')).postgresAdapter({
        migrationDir,
        pool: {
          connectionString:
            process.env.POSTGRES_URL || 'postgres://payload:payload@localhost:5433/payload',
        },
        push: false,
      })
    : (await import('@payloadcms/db-sqlite')).sqliteAdapter({
        autoIncrement: true,
        client: { url: process.env.SQLITE_URL || 'file:./payload.db' },
        migrationDir,
        push: false,
      })
  : undefined

/** Claims the saved flip key and records the file state seen by the stage. */
const flipStage: UploadTransformer = {
  slug: 'flip-stage',
  canTransform: ({ doc, operation }) => {
    if (operation === 'upload') {
      flipStagePlannedMimeTypes.push(doc.mimeType)
    }
    return { canTransform: true, handledTransformKeys: ['flip'] }
  },
  mimeTypes: ['image/*'],
  transformFile: ({ doc, originalDoc }) => {
    flipStageRuns.push(doc._transforms?.flip, originalDoc._transforms?.flip)
    return Promise.resolve({ status: 'continue' })
  },
}

export default buildConfigWithDefaults({
  config: {
    collections: hasLegacySchema
      ? [LegacyMedia]
      : [
          Media,
          withUploadConfig({
            collection: DraftMedia,
            upload: { transformers: [sharpTransformer()] },
          }),
          LocalizedMedia,
          withUploadConfig({
            collection: TransformedMedia,
            upload: {
              imageSizes: [{ name: 'small', height: 200, width: 200 }],
              transformers: [sharpTransformer(), flipStage],
            },
          }),
          withUploadConfig({
            collection: ConvertedMedia,
            upload: {
              transformers: [sharpTransformer({ formatOptions: { format: 'jpeg' } }), flipStage],
            },
          }),
          TrashMedia,
          PlainMedia,
        ],
    localization: { defaultLocale: 'en', locales: ['en', 'de'] },
    ...(migrationDb ? { db: migrationDb } : {}),
    typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
  },
  suite: 'file-versioning',
})
