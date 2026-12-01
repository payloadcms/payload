import type { GlobalConfig } from 'payload'

import { recordDraftHook } from '../draftHookCalls.js'
import { simpleDraftGlobalSlug } from '../slugs.js'

const SimpleDraftGlobal: GlobalConfig = {
  slug: simpleDraftGlobalSlug,
  label: 'Simple Draft Global',
  versions: {
    drafts: true,
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      hooks: {
        beforeValidate: [
          ({ context, draft, value }) => {
            recordDraftHook({ context, draft, stage: 'global.field.beforeValidate' })
            return value
          },
        ],
        beforeChange: [
          ({ context, draft, value }) => {
            recordDraftHook({ context, draft, stage: 'global.field.beforeChange' })
            return value
          },
        ],
        afterChange: [
          ({ context, draft, value }) => {
            recordDraftHook({ context, draft, stage: 'global.field.afterChange' })
            return value
          },
        ],
      },
      required: true,
    },
  ],
}

export default SimpleDraftGlobal
