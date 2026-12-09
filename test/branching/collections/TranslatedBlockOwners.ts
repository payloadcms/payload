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
  hooks: {
    beforeChange: [
      ({ data, req }) => {
        if (req.context.promotionBlockName) {
          return {
            ...data,
            layout: data.layout.map((row: Record<string, unknown>) => ({
              ...row,
              blockName: req.context.promotionBlockName,
            })),
          }
        }
        return data
      },
    ],
    afterChange: [
      async ({ req }) => {
        if (req.context.requirePromotionTransaction && !(await req.transactionID)) {
          throw new Error('Draft promotion requires a transaction')
        }
      },
    ],
  },
  versions: { drafts: { validate: true } },
}
