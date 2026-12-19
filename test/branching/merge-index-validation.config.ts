import { defaultBranchMergeValidation } from 'payload'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { DraftPages } from './collections/DraftPages.js'
import { DraftIndexedTranslations, IndexedTranslations } from './collections/IndexedTranslations.js'
import { uniqueSlug } from './shared.js'

export type FrenchIndexSubmission =
  | { copyStoredData: true; metadataCode?: string }
  | {
      data:
        | { _status: 'draft'; slug: string }
        | { _status?: 'draft' | null; title: string }
        | { localizedSlug: string }
        | { metadata: { code: null } }
    }

export default buildConfigWithDefaults({
  config: {
    branching: {
      validate: (args) => {
        const submission = args.req.context.frenchIndexSubmission as
          | FrenchIndexSubmission
          | undefined
        if (!submission) {
          return defaultBranchMergeValidation(args)
        }

        const translation = args.candidates.find(
          ({ collectionSlug, draft, locale }) =>
            locale === 'fr' && (collectionSlug === uniqueSlug || draft),
        )
        if (!translation?.data) {
          throw new Error('Missing French translation for merge validation.')
        }
        if ('copyStoredData' in submission && submission.metadataCode !== undefined) {
          const metadata = translation.data.metadata as { code?: string }
          metadata.code = submission.metadataCode
        }

        const data = 'data' in submission ? submission.data : { ...translation.data }
        return defaultBranchMergeValidation({ ...args, candidates: [{ ...translation, data }] })
      },
    },
    collections: [IndexedTranslations, DraftIndexedTranslations, DraftPages],
    localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
    typescript: { autoGenerate: false },
  },
  disableMCP: true,
  suite: 'branching-merge-index-validation',
})
