import type { CollectionConfig } from 'payload'

import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { getCurrentDatabaseAdapter } from '../dbAdapters.js'
import {
  localizedCloudAdapter,
  versionedCloudAdapter,
} from '../plugin-cloud-storage/versionedCloudStorage.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const isD1 = getCurrentDatabaseAdapter() === 'd1'

const media: CollectionConfig = {
  slug: 'localized-media',
  access: {
    create: () => true,
    delete: () => true,
    read: () => true,
    readVersions: () => true,
    update: () => true,
  },
  fields: [{ name: 'caption', type: 'text' }],
  upload: { localized: true, staticDir: path.resolve(dirname, 'media') },
  versions: { maxPerDoc: 5 },
}

export default buildConfigWithDefaults({
  config: {
    collections: [
      {
        ...media,
        fields: [
          ...media.fields,
          { name: 'location', type: 'point' },
          { name: 'relatedMedia', type: 'relationship', relationTo: 'localized-unversioned' },
        ],
      },
      {
        ...media,
        slug: 'localized-restore-media',
        fields: [...media.fields, { name: 'credit', type: 'text' }],
        select: ({ operation }) => (operation === 'restoreVersion' ? { caption: true } : undefined),
        upload: {
          localized: true,
          mimeTypes: ['image/png'],
          fileSpecificFields: ['credit'],
          staticDir: path.resolve(dirname, 'restore-media'),
        },
      },
      {
        slug: 'localized-links',
        fields: [
          { name: 'media', type: 'upload', relationTo: 'localized-media' },
          {
            name: 'readOnlyMedia',
            type: 'upload',
            relationTo: 'localized-media',
            admin: { readOnly: true },
          },
          {
            name: 'readOnlyGallery',
            type: 'upload',
            relationTo: 'localized-media',
            hasMany: true,
            admin: { readOnly: true },
          },
        ],
      },
      {
        ...media,
        slug: 'localized-unversioned',
        fields: [{ name: 'caption', type: 'text', localized: true }],
        versions: false,
        upload: { localized: true, staticDir: path.resolve(dirname, 'unversioned-media') },
      },
      {
        ...media,
        slug: 'localized-drafts',
        upload: { localized: true, staticDir: path.resolve(dirname, 'draft-media') },
        versions: { drafts: { autosave: true }, maxPerDoc: 5 },
      },
      {
        ...media,
        slug: 'localized-prefix-media',
        versions: false,
        fields: [{ name: 'prefix', type: 'text' }],
        upload: {
          disableLocalStorage: true,
          // D1 supports indexes on one table. The file API still checks each prefix.
          filenameCompoundIndex: isD1 ? ['id'] : ['prefix', 'filename'],
          localized: true,
          staticDir: path.resolve(dirname, 'prefix-media'),
        },
      },
      {
        ...media,
        slug: 'localized-shared-index',
        fields: [{ name: 'prefix', type: 'text' }],
        versions: false,
        upload: {
          localized: true,
          filenameCompoundIndex: ['prefix'],
          staticDir: path.resolve(dirname, 'shared-index-media'),
        },
      },
      ...(['shared-title', 'local-title'] as const).map((kind): CollectionConfig => ({
        slug: `media-${kind}`,
        fields: [
          { name: 'title', type: 'text', localized: kind === 'local-title' },
          { name: 'prefix', type: 'text' },
        ],
        upload: {
          disableLocalStorage: true,
          filenameCompoundIndex:
            isD1 && kind === 'shared-title' ? ['title'] : ['title', 'filename'],
          localized: true,
        },
      })),
      {
        ...media,
        slug: 'localized-cloud-variants',
        fields: [...media.fields, { name: 'storageMarker', type: 'text' }],
        upload: { localized: true, disableLocalStorage: true },
      },
      {
        ...media,
        slug: 'shared-media',
        upload: { staticDir: path.resolve(dirname, 'shared-media') },
      },
    ],
    plugins: [
      cloudStoragePlugin({
        collections: {
          'localized-prefix-media': { adapter: versionedCloudAdapter },
          'localized-cloud-variants': { adapter: localizedCloudAdapter, prefix: 'photos/default' },
        },
      }),
    ],
    localization: {
      defaultLocale: 'en',
      locales: [
        { code: 'en', label: 'English' },
        { code: 'fr', label: 'French' },
        { code: 'de', fallbackLocale: ['fr', 'en'], label: 'German' },
      ],
    },
    typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
    upload: {
      transformers: [
        sharpTransformer({
          collections: {
            'localized-shared-index': {
              variants: [
                { name: 'card', width: 32, height: 32, generateImageName: () => 'preview.png' },
                { name: 'small', width: 16, height: 16, generateImageName: () => 'preview.png' },
                { name: 'cardCopy', width: 32, height: 32, generateImageName: () => 'preview.png' },
              ],
            },
            'localized-cloud-variants': { variants: [{ name: 'card', height: 32, width: 32 }] },
            'localized-media': { variants: [{ name: 'card', height: 32, width: 32 }] },
            'localized-restore-media': { variants: [{ name: 'card', height: 32, width: 32 }] },
            'localized-drafts': { variants: [{ name: 'card', height: 32, width: 32 }] },
          },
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
  suite: 'upload-localization',
})
