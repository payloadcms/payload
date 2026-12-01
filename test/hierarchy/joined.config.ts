import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { joinedCollections } from './collections/joined.js'

export default buildConfigWithDefaults({
  config: {
    collections: joinedCollections,
    localization: { defaultLocale: 'en', locales: ['en', 'es'] },
  },
  suite: 'hierarchy',
})
