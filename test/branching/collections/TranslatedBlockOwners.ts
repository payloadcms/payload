import type { CollectionConfig } from 'payload'

import { translatedBlockOwnersSlug, translatedLinkBlockSlug } from '../shared.js'

export const TranslatedBlockOwners: CollectionConfig = {
  slug: translatedBlockOwnersSlug,
  fields: [{ name: 'layout', type: 'blocks', blocks: [translatedLinkBlockSlug] }],
}
