import type { CollectionConfig } from 'payload'

import { importExportPlugin } from '@payloadcms/plugin-import-export'
import { s3Storage } from '@payloadcms/storage-s3'
import { en } from '@payloadcms/translations/languages/en'
import { es } from '@payloadcms/translations/languages/es'
import { he } from '@payloadcms/translations/languages/he'
import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import path from 'path'
import { defaultTimezones } from 'payload/shared'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { createTestBucket } from '../plugin-cloud-storage/utils.js'
import { CustomIdPages } from './collections/CustomIdPages.js'
import { Media } from './collections/Media.js'
import { Pages } from './collections/Pages.js'
import { Posts } from './collections/Posts.js'
import { PostsExportsOnly } from './collections/PostsExportsOnly.js'
import { PostsImportsOnly } from './collections/PostsImportsOnly.js'
import { PostsNoJobsQueue } from './collections/PostsNoJobsQueue.js'
import {
  exportRenameMap,
  importRenameMap,
  PostsWithColumnMap,
} from './collections/PostsWithColumnMap.js'
import { PostsWithFieldHooks } from './collections/PostsWithFieldHooks.js'
import { PostsWithHooks } from './collections/PostsWithHooks.js'
import { PostsWithHooksJobs } from './collections/PostsWithHooksJobs.js'
import { PostsWithLimits } from './collections/PostsWithLimits.js'
import { PostsWithS3 } from './collections/PostsWithS3.js'
import { Users } from './collections/Users.js'
import {
  exportAfterHook,
  exportBeforeHook,
  importAfterHook,
  importBeforeHook,
} from './hookSpies.js'
import { seed } from './seed/index.js'
import {
  batchRefFieldName,
  customIdPagesSlug,
  postsWithColumnMapSlug,
  postsWithFieldHooksSlug,
  postsWithHooksExportSlug,
  postsWithHooksImportSlug,
  postsWithHooksJobsExportSlug,
  postsWithHooksJobsImportSlug,
  postsWithHooksJobsSlug,
  postsWithHooksSlug,
  postsWithS3Slug,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const withTestCollectionOverrides = ({
  slug,
  collection,
}: {
  collection: CollectionConfig
  slug: string
}): CollectionConfig => {
  collection.slug = slug
  collection.upload = {
    ...(typeof collection.upload === 'object' ? collection.upload : {}),
    staticDir: path.resolve(dirname, 'uploads'),
  }
  collection.fields = [
    ...collection.fields,
    { name: batchRefFieldName, type: 'text' },
    { name: 'previewLimit', type: 'text' },
    ...(slug.endsWith('-export')
      ? [
          { name: 'draft', type: 'text' } as const,
          { name: 'userCollection', type: 'text' } as const,
          { name: 'userID', type: 'text' } as const,
        ]
      : [{ name: 'fileData', type: 'text' } as const, { name: 'format', type: 'text' } as const]),
  ]

  return collection
}

// Load config to work with emulated services
dotenv.config({
  path: path.resolve(dirname, './.env.emulated'),
})

export default buildConfigWithDefaults({
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
      timezones: {
        supportedTimezones: [...defaultTimezones, { label: 'UTC', value: 'UTC' }],
      },
    },
    branching: true,
    collections: [
      Users,
      Pages,
      Posts,
      PostsExportsOnly,
      PostsImportsOnly,
      PostsNoJobsQueue,
      PostsWithLimits,
      PostsWithS3,
      PostsWithHooks,
      PostsWithHooksJobs,
      PostsWithFieldHooks,
      PostsWithColumnMap,
      Media,
      CustomIdPages,
    ],
    i18n: {
      fallbackLanguage: 'en',
      supportedLanguages: {
        en,
        es,
        he,
      },
    },
    jobs: {
      jobsCollectionOverrides: ({ defaultJobsCollection }) => {
        if (defaultJobsCollection.admin) {
          defaultJobsCollection.admin.group = 'Jobs'
          defaultJobsCollection.admin.hidden = false
        }

        return defaultJobsCollection
      },
    },
    localization: {
      defaultLocale: 'en',
      fallback: true,
      locales: [
        { code: 'en', label: 'English' },
        { code: 'es', label: 'Spanish' },
        { code: 'de', label: 'German' },
        { code: 'he', label: 'Hebrew', rtl: true },
      ],
    },
    plugins: [
      importExportPlugin({
        collections: [
          {
            slug: 'pages',
            export: {
              overrideCollection: ({ collection }) => {
                if (collection.admin) {
                  collection.admin.group = 'System'
                }
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            import: {
              overrideCollection: ({ collection }) => {
                if (collection.admin) {
                  collection.admin.group = 'System'
                }
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            versions: false,
          },
          {
            slug: 'posts',
            export: {
              disableJobsQueue: true,
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-export'
                if (collection.admin) {
                  collection.admin.group = 'Posts'
                }
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            import: {
              disableJobsQueue: true,
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-import'
                if (collection.admin) {
                  collection.admin.group = 'Posts'
                }
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            versions: false,
          },
          {
            slug: 'posts-exports-only',
            export: {
              format: 'csv',
            },
            import: false,
            versions: false,
          },
          {
            slug: 'posts-imports-only',
            export: false,
            import: {
              defaultVersionStatus: 'draft',
              disableJobsQueue: true,
            },
            versions: false,
          },
          {
            slug: 'posts-no-jobs-queue',
            export: {
              disableJobsQueue: true,
              disableSave: true,
              format: 'csv',
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-no-jobs-queue-export'
                if (collection.admin) {
                  collection.admin.group = 'Posts No Jobs Queue'
                }
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            import: {
              disableJobsQueue: true,
            },
            versions: false,
          },
          {
            slug: postsWithS3Slug,
            export: {
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-s3-export'
                if (collection.admin) {
                  collection.admin.group = 'S3 Tests'
                }
                return collection
              },
            },
            import: {
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-s3-import'
                if (collection.admin) {
                  collection.admin.group = 'S3 Tests'
                }
                // The import task fetches the uploaded CSV back through Payload's
                // file endpoint, which resolves to `localhost` under prod-server
                // e2e and gets rejected by `safeFetch`'s SSRF guard.
                collection.upload = typeof collection.upload === 'object' ? collection.upload : {}
                collection.upload.skipSafeFetch = true
                return collection
              },
            },
            versions: false,
          },
          {
            slug: 'posts-with-limits',
            export: {
              disableJobsQueue: true,
              limit: ({ req }) => {
                if (req.user?.limit) {
                  return req.user.limit
                }
                return 5
              },
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-limits-export'
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            import: {
              disableJobsQueue: true,
              limit: 5,
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-limits-import'
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            versions: false,
          },
          {
            slug: 'media',
            versions: false,
          },
          {
            slug: customIdPagesSlug,
            versions: false,
          },
          {
            slug: postsWithHooksSlug,
            export: {
              batchSize: 2,
              disableJobsQueue: true,
              hooks: {
                after: exportAfterHook,
                before: exportBeforeHook,
              },
              overrideCollection: ({ collection }) =>
                withTestCollectionOverrides({ slug: postsWithHooksExportSlug, collection }),
            },
            import: {
              batchSize: 2,
              disableJobsQueue: true,
              hooks: {
                after: importAfterHook,
                before: importBeforeHook,
              },
              overrideCollection: ({ collection }) =>
                withTestCollectionOverrides({ slug: postsWithHooksImportSlug, collection }),
            },
            versions: false,
          },
          {
            // Same hooks as postsWithHooksSlug, but the jobs queue stays enabled so the
            // import/export run through their task handlers.
            slug: postsWithHooksJobsSlug,
            export: {
              batchSize: 2,
              hooks: {
                after: exportAfterHook,
                before: exportBeforeHook,
              },
              overrideCollection: ({ collection }) =>
                withTestCollectionOverrides({ slug: postsWithHooksJobsExportSlug, collection }),
            },
            import: {
              batchSize: 2,
              hooks: {
                after: importAfterHook,
                before: importBeforeHook,
              },
              overrideCollection: ({ collection }) =>
                withTestCollectionOverrides({ slug: postsWithHooksJobsImportSlug, collection }),
            },
          },
          {
            slug: postsWithFieldHooksSlug,
            export: {
              disableJobsQueue: true,
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-field-hooks-export'
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            import: {
              disableJobsQueue: true,
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-field-hooks-import'
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            versions: false,
          },
          {
            slug: postsWithColumnMapSlug,
            export: {
              disableJobsQueue: true,
              hooks: {
                before: ({ data }) => {
                  return data.map((row) => {
                    const renamed: Record<string, unknown> = {}
                    for (const [key, value] of Object.entries(row)) {
                      renamed[exportRenameMap[key] ?? key] = value
                    }
                    return renamed
                  })
                },
              },
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-column-map-export'
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            import: {
              disableJobsQueue: true,
              hooks: {
                before: ({ data }) => {
                  return data.map((doc) => {
                    const renamed: Record<string, unknown> = {}
                    for (const [key, value] of Object.entries(doc)) {
                      const payloadKey = importRenameMap[key]
                      if (payloadKey) {
                        renamed[payloadKey] = value
                      }
                    }
                    return renamed
                  })
                },
              },
              overrideCollection: ({ collection }) => {
                collection.slug = 'posts-with-column-map-import'
                collection.upload.staticDir = path.resolve(dirname, 'uploads')
                return collection
              },
            },
            versions: false,
          },
        ],
        debug: true,
      }),
    ],
    storage: [
      s3Storage({
        bucket: process.env.S3_BUCKET!,
        collections: {
          'posts-with-s3-export': true,
          'posts-with-s3-import': true,
        },
        config: {
          credentials: {
            accessKeyId: process.env.S3_ACCESS_KEY_ID!,
            secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
          },
          endpoint: process.env.S3_ENDPOINT,
          forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
          region: 'us-east-1',
        },
      }),
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await createTestBucket()
    await seed(payload)
  },
  suite: 'plugin-import-export',
})
