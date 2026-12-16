import type { Access, FieldAccess } from 'payload'

import { multiTenantPlugin } from '@payloadcms/plugin-multi-tenant'
import { BlocksFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { editions } from './editions.js'
import { seed } from './seed.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const canReadArticle: Access = ({ req }) =>
  req.user?.email === devUser.email || { privateArticle: { not_equals: true } }
const canAccessPrivateImage: FieldAccess = ({ req }) => req.user?.email === devUser.email

export default buildConfigWithDefaults({
  suite: 'references',
  config: {
    admin: { importMap: { baseDir: dirname } },
    collections: [
      { slug: 'users', auth: true, fields: [] },
      {
        slug: 'tenants',
        admin: { useAsTitle: 'name' },
        fields: [{ name: 'name', type: 'text', required: true }],
      },
      {
        slug: 'assets',
        admin: { useAsTitle: 'title' },
        references: true,
        fields: [{ name: 'title', type: 'text', required: true }],
        upload: {
          staticDir: process.env.PAYLOAD_REFERENCES_UPLOAD_DIR
            ? `${process.env.PAYLOAD_REFERENCES_UPLOAD_DIR}-assets`
            : path.resolve(dirname, 'tenant-uploads'),
        },
      },
      {
        slug: 'topics',
        admin: { useAsTitle: 'title' },
        references: true,
        fields: [{ name: 'title', type: 'text', required: true }],
      },
      editions,
      {
        slug: 'media',
        access: { read: () => true },
        admin: { useAsTitle: 'title' },
        fields: [{ name: 'title', type: 'text', required: true }],
        references: true,
        trash: true,
        upload: {
          filesRequiredOnCreate: false,
          staticDir: process.env.PAYLOAD_REFERENCES_UPLOAD_DIR || path.resolve(dirname, 'uploads'),
        },
      },
      {
        slug: 'articles',
        access: { read: canReadArticle },
        admin: { useAsTitle: 'title' },
        fields: [
          { name: 'title', type: 'text', required: true },
          { name: 'hero', type: 'upload', relationTo: 'media' },
          { name: 'localizedImage', type: 'upload', localized: true, relationTo: 'media' },
          {
            name: 'gallery',
            type: 'array',
            fields: [{ name: 'image', type: 'upload', relationTo: 'media' }],
          },
          {
            name: 'body',
            type: 'richText',
            editor: lexicalEditor({
              features: ({ defaultFeatures }) => [
                ...defaultFeatures,
                BlocksFeature({
                  blocks: [
                    {
                      slug: 'photo',
                      fields: [{ name: 'image', type: 'upload', relationTo: 'media' }],
                    },
                  ],
                }),
              ],
            }),
          },
          {
            name: 'readOnlyImage',
            type: 'upload',
            access: { update: canAccessPrivateImage },
            relationTo: 'media',
          },
          { name: 'privateArticle', type: 'checkbox', defaultValue: false },
          {
            name: 'privateImage',
            type: 'upload',
            access: { read: canAccessPrivateImage, update: canAccessPrivateImage },
            relationTo: 'media',
          },
        ],
        trash: true,
        versions: { drafts: true },
      },
    ],
    globals: [
      {
        slug: 'settings',
        access: { read: () => true },
        fields: [{ name: 'logo', type: 'upload', relationTo: 'media' }],
      },
    ],
    localization: {
      defaultLocale: 'en',
      locales: [
        { code: 'en', label: 'English' },
        { code: 'fr', label: { en: 'French', fr: 'Français' } },
      ],
    },
    plugins: [
      multiTenantPlugin({
        collections: {
          assets: { tenantFieldOverrides: { hasMany: true } },
          editions: { tenantFieldOverrides: { hasMany: true } },
        },
        userHasAccessToAllTenants: (user) => user.email === devUser.email,
      }),
    ],
    typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
  },
  seed,
})
