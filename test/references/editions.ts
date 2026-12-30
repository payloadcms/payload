import type { CollectionConfig } from 'payload'

import { BlocksFeature, lexicalEditor, UploadFeature } from '@payloadcms/richtext-lexical'

const editor = lexicalEditor({
  features: ({ defaultFeatures }) => [
    ...defaultFeatures,
    UploadFeature({
      collections: {
        assets: { fields: [{ name: 'credit', type: 'relationship', relationTo: 'assets' }] },
      },
    }),
    BlocksFeature({
      blocks: [
        {
          slug: 'photoEssay',
          fields: [
            { name: 'image', type: 'upload', label: 'Lead photograph', relationTo: 'assets' },
            {
              name: 'slides',
              type: 'array',
              fields: [{ name: 'image', type: 'upload', relationTo: 'assets' }],
            },
          ],
        },
      ],
      inlineBlocks: [
        {
          slug: 'citation',
          fields: [
            { name: 'image', type: 'relationship', label: 'Cited work', relationTo: 'assets' },
          ],
        },
      ],
    }),
  ],
})

export const editions: CollectionConfig = {
  slug: 'editions',
  access: { read: ({ req }) => Boolean(req.user) },
  admin: { useAsTitle: 'title' },
  fields: [
    { name: 'title', type: 'text', required: true },
    { name: 'introduction', type: 'text', localized: true },
    { name: 'libraryImage', type: 'upload', relationTo: 'media' },
    { name: 'portrait', type: 'upload', relationTo: 'assets' },
    { name: 'downloads', type: 'upload', hasMany: true, relationTo: 'assets' },
    { name: 'related', type: 'relationship', relationTo: 'assets' },
    { name: 'relatedMany', type: 'relationship', hasMany: true, relationTo: 'assets' },
    { name: 'mixed', type: 'relationship', relationTo: ['assets', 'topics'] },
    { name: 'mixedMany', type: 'relationship', hasMany: true, relationTo: ['assets', 'topics'] },
    { name: 'mixedUpload', type: 'upload', relationTo: ['assets', 'media'] },
    { name: 'mixedUploads', type: 'upload', hasMany: true, relationTo: ['assets', 'media'] },
    {
      name: 'translatedAsset',
      type: 'upload',
      label: { en: 'Edition artwork', fr: 'Illustration de l’édition' },
      localized: true,
      relationTo: 'assets',
    },
    {
      name: 'translatedAssets',
      type: 'upload',
      localized: true,
      hasMany: true,
      relationTo: 'assets',
    },
    { name: 'translatedRelated', type: 'relationship', localized: true, relationTo: 'assets' },
    {
      name: 'translatedRelatedMany',
      type: 'relationship',
      localized: true,
      hasMany: true,
      relationTo: 'assets',
    },
    {
      name: 'translatedMixed',
      type: 'relationship',
      localized: true,
      relationTo: ['assets', 'topics'],
    },
    {
      name: 'translatedMixedMany',
      type: 'relationship',
      localized: true,
      hasMany: true,
      relationTo: ['assets', 'topics'],
    },
    {
      name: 'translatedMixedUpload',
      type: 'upload',
      localized: true,
      relationTo: ['assets', 'media'],
    },
    {
      name: 'translatedMixedUploads',
      type: 'upload',
      localized: true,
      hasMany: true,
      relationTo: ['assets', 'media'],
    },
    {
      name: 'credits',
      type: 'group',
      fields: [{ name: 'artwork', type: 'upload', relationTo: 'assets' }],
    },
    {
      type: 'tabs',
      tabs: [
        {
          name: 'details',
          label: 'Details',
          fields: [{ name: 'lead', type: 'upload', relationTo: 'assets' }],
        },
      ],
    },
    {
      name: 'layout',
      type: 'blocks',
      blocks: [
        {
          slug: 'gallery',
          fields: [
            {
              name: 'slides',
              type: 'array',
              fields: [{ name: 'image', type: 'upload', relationTo: 'assets' }],
            },
          ],
        },
      ],
    },
    { name: 'body', type: 'richText', editor },
    { name: 'translatedBody', type: 'richText', localized: true, editor },
  ],
}
