import type { CollectionConfig } from 'payload'

import { BlocksFeature, lexicalEditor } from '@payloadcms/richtext-lexical'

import { lexicalAutosaveBlockSlug } from '../../slugs.js'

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
            ],
            inlineBlocks: [
              {
                slug: 'inlineBlockWithAfterRead',
                fields: [
                  {
                    name: 'title',
                    type: 'text',
                  },
                  {
                    name: 'computed',
                    type: 'text',
                    virtual: true,
                    hooks: {
                      afterRead: [() => 'computed'],
                    },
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
