import type { CollectionConfig } from 'payload'

import { pagesSlug } from '../shared.js'

export const DraftPages: CollectionConfig = {
  slug: pagesSlug,
  fields: [{ name: 'title', type: 'text', localized: true, unique: true }],
  versions: { drafts: { validate: false } },
}
