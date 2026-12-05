import type { CollectionConfig } from 'payload'

import { BlocksFeature, lexicalEditor } from '@payloadcms/richtext-lexical'

import { lexicalAutosaveBlockSlug, uploads2Slug } from '../../slugs.js'

export const LexicalAutosaveBlock: CollectionConfig = {
  slug: lexicalAutosaveBlockSlug,
  versions: {
    drafts: {
      autosave: {
        interval: 100,
      },
    },
  },
  fields: [
    {
      name: 'content',
      type: 'richText',
      editor: lexicalEditor({
        features: [
          BlocksFeature({
            blocks: [
              {
                slug: 'blockWithRichText',
                fields: [
                  {
                    name: 'nestedRichText',
                    type: 'richText',
                    editor: lexicalEditor(),
                  },
                ],
              },
              {
                slug: 'blockWithUploadArray',
                fields: [
                  {
                    name: 'items',
                    type: 'array',
                    fields: [
                      {
                        name: 'image',
                        type: 'upload',
                        relationTo: uploads2Slug,
                      },
                    ],
                  },
                ],
              },
              {
                slug: 'blockWithUploads',
                fields: [
                  {
                    name: 'photos',
                    type: 'upload',
                    hasMany: true,
                    relationTo: uploads2Slug,
                  },
                  {
                    name: 'firstPhoto',
                    type: 'upload',
                    relationTo: uploads2Slug,
                  },
                  {
                    name: 'secondPhoto',
                    type: 'upload',
                    relationTo: uploads2Slug,
                  },
                ],
              },
            ],
          }),
        ],
      }),
    },
  ],
}
