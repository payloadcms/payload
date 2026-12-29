import type { CollectionConfig } from 'payload'

import { categoriesSlug, postsSlug } from '../shared.js'

export const Categories: CollectionConfig = {
  slug: categoriesSlug,
  fields: [{ name: 'name', type: 'text', required: true }],
}

export const CategorizedPosts: CollectionConfig = {
  slug: postsSlug,
  fields: [
    { name: 'title', type: 'text', required: true },
    {
      name: 'localizedCategory',
      type: 'relationship',
      localized: true,
      relationTo: categoriesSlug,
      filterOptions: ({ data, req }) =>
        req.branch === 'main' ? { name: { equals: data.title } } : true,
    },
  ],
  hooks: {
    beforeChange: [
      ({ data, req }) => {
        if (req.branch === 'main' && typeof data.title === 'string') {
          data.title = data.title.replace(/^Draft: /, '')
        }
        return data
      },
    ],
  },
}
