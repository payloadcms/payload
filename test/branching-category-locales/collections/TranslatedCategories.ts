import type { CollectionConfig } from 'payload'

import { categoriesSlug } from '../../branching/shared.js'

export const TranslatedCategories: CollectionConfig = {
  slug: categoriesSlug,
  admin: { useAsTitle: 'title' },
  fields: [
    { name: 'title', type: 'text', localized: true, required: true },
    { name: 'slug', type: 'text', required: true },
  ],
}
