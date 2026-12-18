import type { CollectionConfig } from 'payload'

import { articlesSlug, foldersSlug } from '../../shared.js'

export const Folders: CollectionConfig = {
  slug: foldersSlug,
  access: { create: () => true, delete: () => true, read: () => true, update: () => true },
  trash: true,
  admin: { useAsTitle: 'title' },
  fields: [
    { name: `_h_${articlesSlug}`, type: 'relationship', relationTo: articlesSlug, hasMany: false },
    { name: 'title', type: 'text', required: true },
  ],
  folders: true,
}
