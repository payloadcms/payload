import type { GlobalConfig } from 'payload'

import { localizedGlobalSlug } from '../slugs.js'

const LocalizedGlobal: GlobalConfig = {
  slug: localizedGlobalSlug,
  hooks: {
    afterChange: [
      ({ context, previousPublishedDoc }) => {
        // Lets tests see the published state the hook was given.
        context.previousPublishedTitle = previousPublishedDoc?.title ?? null
      },
    ],
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      localized: true,
    },
    {
      name: 'content',
      type: 'text',
      localized: true,
    },
  ],
  versions: {
    drafts: {},
  },
}

export default LocalizedGlobal
