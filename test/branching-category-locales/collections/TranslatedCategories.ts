import type { CollectionConfig } from 'payload'

import { categoriesSlug } from '../../branching/shared.js'

export const TranslatedCategories: CollectionConfig = {
  slug: categoriesSlug,
  admin: { useAsTitle: 'title' },
  fields: [
    { name: 'title', type: 'text', localized: true, required: true },
    // Drizzle supplies empty arrays for every locale when these fields have no rows.
    { name: 'tags', type: 'text', hasMany: true, localized: true },
    { name: 'scores', type: 'number', hasMany: true, localized: true },
    { name: 'slug', type: 'text', required: true },
  ],
}
