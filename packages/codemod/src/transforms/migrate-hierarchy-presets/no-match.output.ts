import type { CollectionConfig } from 'other-library'
import type { GlobalConfig } from 'payload'

import { buildConfig } from 'payload'

export const data = { slug: 'document', fields: [], folders: true, tags: true }
export const other: CollectionConfig = { folders: true }
export const global: GlobalConfig = { slug: 'global', fields: [], tags: true }
export const config = buildConfig({
  folders: { fieldName: 'folder' },
  collections: [
    {
      slug: 'current',
      fields: [{ name: 'settings', type: 'json', custom: { tags: true } }],
      hierarchy: { preset: 'folders' },
    },
  ],
})
