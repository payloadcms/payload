import { sqliteAdapter } from '@payloadcms/db-sqlite'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { getCurrentDatabaseAdapter } from '../dbAdapters.js'
import { TranslatedCategories } from './collections/TranslatedCategories.js'
import { TranslatedPages } from './collections/TranslatedPages.js'

export default buildConfigWithDefaults({
  config: {
    branching: true,
    collections: [TranslatedCategories, TranslatedPages],
    ...(getCurrentDatabaseAdapter() === 'sqlite' && {
      db: sqliteAdapter({
        autoIncrement: true,
        client: { url: process.env.SQLITE_URL || process.env.DATABASE_URL || 'file:./payload.db' },
        transactionOptions: false,
      }),
    }),
    localization: { defaultLocale: 'en', fallback: true, locales: ['en', 'fr', 'de'] },
    typescript: { autoGenerate: false },
  },
  seed: async (payload) => {
    await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  },
  suite: 'branching-category-locales',
})
