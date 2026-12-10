import { searchPlugin } from '@payloadcms/plugin-search'
import { fileURLToPath } from 'node:url'

import { Categories } from '../branching/collections/CategorizedPosts.js'
import { categoriesSlug, postsSlug } from '../branching/shared.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'

export default buildConfigWithDefaults({
  config: {
    branching: true,
    collections: [
      Categories,
      {
        slug: postsSlug,
        access: { create: ({ req }) => req.user?.email === devUser.email },
        fields: [
          { name: 'title', type: 'text', localized: true, required: true },
          { name: 'category', type: 'relationship', relationTo: categoriesSlug, required: true },
        ],
        versions: { drafts: true },
      },
    ],
    localization: { defaultLocale: 'en', locales: ['en', 'fr', 'de'] },
    plugins: [searchPlugin({ collections: [postsSlug], localize: true })],
    typescript: { outputFile: fileURLToPath(new URL('./payload-types.ts', import.meta.url)) },
  },
  seed: async (payload) => {
    await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  },
  suite: 'branching-search',
})
