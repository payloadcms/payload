import type { CollectionConfig } from 'payload'

import { uniqueSlug } from '../shared.js'

export const IndexedTranslations: CollectionConfig = {
  slug: uniqueSlug,
  fields: [
    { name: 'localizedSlug', type: 'text', localized: true },
    { name: 'site', type: 'text', localized: true },
    { name: 'customSlug', type: 'text', localized: true },
    { name: 'metadata', type: 'group', fields: [{ name: 'code', type: 'text', localized: true }] },
  ],
  indexes: [
    { fields: ['localizedSlug', 'site'], requireExists: ['metadata.code'], unique: true },
    { fields: ['localizedSlug', 'customSlug'], unique: true },
  ],
}
