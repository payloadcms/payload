import type { CollectionConfig } from 'payload'

import { lexicalTabsSlug } from '../../slugs.js'

export const LexicalTabs: CollectionConfig = {
  slug: lexicalTabsSlug,
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Content',
          fields: [
            { name: 'title', type: 'text', required: true },
            { name: 'body', type: 'richText', required: true },
          ],
        },
        {
          label: 'Other',
          fields: [{ name: 'note', type: 'text' }],
        },
      ],
    },
  ],
}
