import type { CollectionConfig } from 'payload'

import { simpleSlug } from '../../slugs.js'

export const SimpleCollection: CollectionConfig = {
  slug: simpleSlug,
  access: {
    // A user who may only read: they may not lock this collection's documents either.
    update: ({ req }) => req.user?.email !== 'viewer@payloadcms.com',
  },
  admin: {
    useAsTitle: 'fieldA',
  },
  fields: [
    {
      name: 'fieldA',
      type: 'text',
    },
    {
      name: 'fieldB',
      type: 'text',
    },
  ],
  versions: false,
}
