import type { CollectionConfig } from 'payload'

export const Folders: CollectionConfig = {
  slug: 'folders',
  admin: {
    useAsTitle: 'name',
  },
  hierarchy: { preset: 'folders' },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
  ],
}
