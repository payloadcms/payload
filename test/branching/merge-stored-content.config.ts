import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import {
  LocalizedEditorPages,
  LocalizedEditorPosts,
  SharedEditorHeader,
  SharedEditorPosts,
} from './collections/SharedEditorPosts.js'
import { LocalizedNestedDocs } from './collections/TranslatedBlockOwners.js'

export default buildConfigWithDefaults({
  config: {
    branching: true,
    collections: [
      SharedEditorPosts,
      LocalizedEditorPosts,
      LocalizedEditorPages,
      LocalizedNestedDocs,
    ],
    globals: [SharedEditorHeader],
    localization: { defaultLocale: 'en', locales: ['en', 'es'] },
    typescript: { autoGenerate: false },
  },
  disableMCP: true,
  suite: 'branching-merge-stored-content',
})
