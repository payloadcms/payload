import type { CollectionConfig } from 'payload'

export const Tags: CollectionConfig = {
  slug: 'tags',
  admin: {
    useAsTitle: 'name',
  },
  hierarchy: { preset: 'tags' },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
    },
  ],
}
