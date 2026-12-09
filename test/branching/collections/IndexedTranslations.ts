import type { CollectionConfig } from 'payload'

import { pagesSlug, slugDraftsSlug, uniqueSlug } from '../shared.js'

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
    { fields: ['site', 'customSlug'], requireExists: ['metadata'], unique: true },
  ],
}

export const DraftIndexedTranslations: CollectionConfig = {
  slug: slugDraftsSlug,
  fields: [
    { name: 'title', type: 'text' },
    { name: 'slug', type: 'text', localized: true },
    { name: 'code', label: 'Site code', type: 'text', localized: true },
  ],
  indexes: [{ fields: ['slug', 'code'], requireExists: ['slug'], unique: true }],
  versions: { drafts: { validate: true } },
}

export const DraftPages: CollectionConfig = {
  slug: pagesSlug,
  fields: [{ name: 'title', type: 'text', localized: true, unique: true }],
  versions: { drafts: { validate: false } },
}
