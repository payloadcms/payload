import type { CollectionConfig } from 'payload'

import { hookSpy } from '../hookSpy.js'
import { redirectsSlug } from '../shared.js'

export const Redirects: CollectionConfig = {
  slug: redirectsSlug,
  fields: [
    { name: 'from', type: 'text', required: true },
    { name: 'to', type: 'text', required: true },
  ],
  hooks: { afterChange: [(args) => hookSpy.redirectAfterChange?.(args)] },
}
