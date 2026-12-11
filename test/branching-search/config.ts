import { searchPlugin } from '@payloadcms/plugin-search'
import path from 'node:path'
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
        slug: 'branch-notes',
        branching: { merge: false },
        fields: [{ name: 'title', type: 'text', required: true }],
      },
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
    plugins: [
      searchPlugin({
        beforeSync: ({ originalDoc, searchDoc }) => ({
          ...searchDoc,
          title: `Index: ${originalDoc.title}`,
        }),
        collections: [postsSlug],
        localize: true,
      }),
    ],
    typescript: {
      outputFile: path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  },
  suite: 'branching-search',
})
