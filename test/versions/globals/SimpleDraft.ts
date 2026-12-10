import type { GlobalConfig } from 'payload'

import { simpleDraftGlobalSlug } from '../slugs.js'

const SimpleDraftGlobal: GlobalConfig = {
  slug: simpleDraftGlobalSlug,
  label: 'Simple Draft Global',
  hooks: {
    beforeRead: [
      ({ context, doc }) => {
        if (context.beforeReadTitle) {
          return { ...doc, title: context.beforeReadTitle }
        }
      },
    ],
  },
  versions: {
    drafts: true,
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
  ],
}

export default SimpleDraftGlobal
