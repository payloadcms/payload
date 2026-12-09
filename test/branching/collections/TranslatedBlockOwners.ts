import type { CollectionConfig } from 'payload'

import {
  translatedBlockOwnersSlug,
  translatedDraftBlockOwnersSlug,
  translatedLinkBlockSlug,
} from '../shared.js'

export const TranslatedBlockOwners: CollectionConfig = {
  slug: translatedBlockOwnersSlug,
  fields: [{ name: 'layout', type: 'blocks', blocks: [translatedLinkBlockSlug] }],
}

export const TranslatedDraftBlockOwners: CollectionConfig = {
  ...TranslatedBlockOwners,
  slug: translatedDraftBlockOwnersSlug,
  access: { read: () => ({ _status: { equals: 'published' } }) },
  dbName: 'draft_block_owners',
  versions: { drafts: { validate: true } },
}
