import type { CollectionConfig } from 'payload'

import { createFolderField, createTagField } from 'payload'

import { foldersSlug, localizedPagesSlug, tagsSlug } from '../../shared.js'

export const LocalizedPages: CollectionConfig = {
  slug: localizedPagesSlug,
  access: { create: () => true, delete: () => true, read: () => true, update: () => true },
  admin: { useAsTitle: 'title' },
  fields: [
    { name: 'title', type: 'text', localized: true },
    createFolderField({ relationTo: foldersSlug }),
    createTagField({ relationTo: tagsSlug }),
  ],
  hierarchy: {
    admin: {
      components: {
        Icon: '/components/DeletionPageIcon.tsx#DeletionPageIcon',
      },
    },
    parentFieldName: 'parent',
  },
  trash: true,
  versions: { drafts: true },
}
