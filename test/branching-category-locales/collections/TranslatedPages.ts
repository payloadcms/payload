import type { CollectionConfig } from 'payload'

import { pagesSlug } from '../../branching/shared.js'

export const TranslatedPages: CollectionConfig = {
  slug: pagesSlug,
  fields: [
    { name: 'title', type: 'text', localized: true, required: true },
    {
      name: 'hero',
      type: 'group',
      localized: true,
      fields: [
        {
          name: 'type',
          type: 'select',
          defaultValue: 'lowImpact',
          options: ['none', 'lowImpact'],
          required: true,
        },
      ],
    },
    {
      name: 'layout',
      type: 'blocks',
      localized: true,
      required: true,
      blocks: [
        {
          slug: 'content',
          fields: [
            {
              name: 'columns',
              type: 'array',
              fields: [{ name: 'size', type: 'select', options: ['full'] }],
            },
          ],
        },
      ],
    },
    { name: 'slug', type: 'slug', useAsSlug: 'title' },
  ],
  versions: { drafts: { autosave: { interval: 100 }, schedulePublish: true } },
}
