import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { categoriesSlug, postsSlug } from './shared.js'

export default buildConfigWithDefaults({
  config: {
    collections: [
      {
        slug: categoriesSlug,
        fields: [
          // A text ID cannot accidentally match the serial ID of the locale row.
          { name: 'id', type: 'text', required: true },
          { name: 'name', type: 'text' },
          {
            name: 'details',
            type: 'group',
            localized: true,
            fields: [
              { name: 'label', type: 'text' },
              { name: 'relatedPosts', type: 'join', collection: postsSlug, on: 'category' },
              { name: 'arrayPosts', type: 'join', collection: postsSlug, on: 'array.category' },
            ],
          },
        ],
      },
      {
        slug: postsSlug,
        fields: [
          { name: 'title', type: 'text' },
          { name: 'category', type: 'relationship', relationTo: categoriesSlug },
          {
            name: 'array',
            type: 'array',
            fields: [{ name: 'category', type: 'relationship', relationTo: categoriesSlug }],
          },
        ],
      },
    ],
    localization: { defaultLocale: 'en', locales: ['en', 'es'] },
    typescript: { autoGenerate: false },
  },
  suite: 'localized-group-joins',
})
