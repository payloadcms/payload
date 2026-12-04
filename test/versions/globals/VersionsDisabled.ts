import type { GlobalConfig } from 'payload'

import { versionsDisabledGlobalSlug } from '../slugs.js'

export const VersionsDisabledGlobal: GlobalConfig = {
  slug: versionsDisabledGlobalSlug,
  access: {
    readVersions: () => true,
  },
  hooks: {
    afterChange: [
      ({ context, previousPublishedDoc }) => {
        // Lets tests see the published state the hook was given.
        context.previousPublishedTitle =
          previousPublishedDoc === undefined ? undefined : (previousPublishedDoc.title ?? null)
      },
    ],
  },
  fields: [
    {
      name: 'title',
      type: 'text',
    },
  ],
  versions: false,
}
