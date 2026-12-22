import type { CollectionConfig } from 'payload'

import { slugFieldScopedSlug } from '../../slugs.js'

export const SlugFieldScoped: CollectionConfig = {
  slug: slugFieldScopedSlug,
  fields: [
    { name: 'title', type: 'text' },
    { name: 'tenant', type: 'text' },
    { name: 'slug', type: 'slug', unique: false, useAsSlug: 'title' },
    { name: 'localizedTenant', type: 'text', localized: true },
    {
      name: 'localizedSlug',
      type: 'slug',
      localized: true,
      unique: false,
      useAsSlug: 'title',
    },
  ],
  indexes: [
    { fields: ['tenant', 'slug'], unique: true },
    { fields: ['localizedTenant', 'localizedSlug'], unique: true },
  ],
  versions: false,
}
