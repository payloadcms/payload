import type { Access } from 'payload'

import { fileURLToPath } from 'node:url'
import path from 'path'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { AutosavePostsCollection, DraftPostsCollection } from './collections/Autosave/index.js'
import { AutosaveReorderCorruption } from './collections/AutosaveReorderCorruption/index.js'
import { ConditionsCollection } from './collections/Conditions/index.js'
import { PostsCollection, postsSlug } from './collections/Posts/index.js'
import { staleDataGlobalSlug, staleDataPostsSlug } from './slugs.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const hasStaleCheckCookie: Access = ({ req }) =>
  Boolean(req.headers.get('cookie')?.includes('stale-check=allowed'))

export default buildConfigWithDefaults({
  suite: 'form-state',
  config: {
    admin: {
      components: {
        views: {
          ClientValidation: {
            Component: './components/ClientValidationView/index.js#ClientValidationView',
            path: '/client-validation',
          },
        },
      },
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [
      AutosaveReorderCorruption,
      PostsCollection,
      AutosavePostsCollection,
      ConditionsCollection,
      DraftPostsCollection,
      {
        slug: staleDataPostsSlug,
        access: {
          read: hasStaleCheckCookie,
        },
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
      },
    ],
    globals: [
      {
        slug: staleDataGlobalSlug,
        access: {
          read: hasStaleCheckCookie,
        },
        fields: [
          {
            name: 'title',
            type: 'text',
          },
        ],
      },
    ],
    typescript: {
      outputFile: path.resolve(dirname, 'payload-types.ts'),
    },
  },
  seed: async (payload) => {
    await payload.create({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
      overrideAccess: true,
    })

    await payload.create({
      collection: postsSlug,
      data: {
        title: 'example post',
      },
      overrideAccess: true,
    })
  },
})
