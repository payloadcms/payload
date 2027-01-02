import { defaultBranchMergeValidation } from 'payload'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { Categories, CategorizedPosts } from './collections/CategorizedPosts.js'
import { DraftPages } from './collections/DraftPages.js'

const locales = ['en', 'es', 'fr']

export default buildConfigWithDefaults({
  config: {
    branching: {
      validate: async (args) => {
        for (const locale of locales) {
          const candidates = args.candidates.filter(
            (candidate) => candidate.locale === locale && candidate.data?._status !== 'draft',
          )
          if (!candidates.length) {
            continue
          }
          const result = await defaultBranchMergeValidation({ ...args, candidates })
          if (!result.valid) {
            return result
          }
        }
        return { errors: [], valid: true }
      },
    },
    collections: [DraftPages, Categories, CategorizedPosts],
    localization: { defaultLocale: 'en', locales },
    typescript: { autoGenerate: false },
  },
  disableMCP: true,
  suite: 'branching',
})
