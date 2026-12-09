import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { IndexedTranslations } from './collections/IndexedTranslations.js'

export default buildConfigWithDefaults({
  config: {
    branching: true,
    collections: [IndexedTranslations],
    localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
    typescript: { autoGenerate: false },
  },
  disableMCP: true,
  suite: 'branching-merge-index-validation',
})
