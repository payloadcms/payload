import type { CollectionConfig } from 'payload'

import { conditionalURLSlug } from '../shared.js'

export const ConditionalURL: CollectionConfig = {
  slug: conditionalURLSlug,
  admin: {
    livePreview: {
      url: ({ frontendURL }) => frontendURL,
    },
    preview: (_doc, { frontendURL }) => frontendURL,
  },
  generateFrontendURL: ({ doc }) => (doc?.enabled ? '/live-preview/static' : null),
  fields: [
    {
      name: 'title',
      type: 'text',
    },
    {
      name: 'enabled',
      type: 'checkbox',
    },
  ],
  versions: false,
}
