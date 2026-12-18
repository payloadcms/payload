import type { CollectionConfig } from 'payload'

import { createFolderField, createTagField } from 'payload'

import { foldersSlug, localizedPagesSlug, tagsSlug } from '../../shared.js'

export const LocalizedPages: CollectionConfig = {
  slug: localizedPagesSlug,
  access: { create: () => true, delete: () => true, read: () => true, update: () => true },
  admin: {
    components: { Icon: '/components/DeletionPageIcon.tsx#DeletionPageIcon' },
    useAsTitle: 'title',
  },
  fields: [
    { name: 'title', type: 'text', localized: true },
    createFolderField({ relationTo: foldersSlug }),
    { name: 'localizedFolder', type: 'relationship', localized: true, relationTo: foldersSlug },
    createTagField({ relationTo: tagsSlug }),
  ],
  hierarchy: {
    parentFieldName: 'parent',
  },
  trash: true,
  versions: { drafts: true },
}
