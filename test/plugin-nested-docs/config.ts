import { fileURLToPath } from 'node:url'
import path from 'path'
const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
import { nestedDocsPlugin } from '@payloadcms/plugin-nested-docs'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser, regularUser } from '../credentials.js'
import { Categories } from './collections/Categories.js'
import { Pages } from './collections/Pages.js'
import { Users } from './collections/Users.js'
import { seed } from './seed/index.js'

export default buildConfigWithDefaults({
  suite: 'plugin-nested-docs',
  config: {
    admin: {
      importMap: {
        baseDir: path.resolve(dirname),
      },
    },
    collections: [Pages, Categories, Users],
    localization: {
      defaultLocale: 'en',
      fallback: true,
      locales: ['en', 'es', 'de'],
    },
    plugins: [
      nestedDocsPlugin({
        collections: ['pages'],
        generateLabel: (_, doc) => doc.title as string,
        generateURL: (docs, doc, _, req) => {
          if (req.context.lowercaseURL && typeof doc.slug === 'string') {
            doc.slug = doc.slug.toLowerCase()
          }

          return docs.reduce((url, page) => `${url}/${page.slug}`, '')
        },
      }),
      nestedDocsPlugin({
        breadcrumbsFieldSlug: 'categorization',
        collections: ['categories'],
        generateLabel: (_, doc) => doc.name as string,
        generateURL: (docs) => docs.reduce((url, doc) => `${url}/${doc.name}`, ''),
        parentFieldSlug: 'owner',
      }),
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
      collection: 'users',
      data: { email: regularUser.email, password: regularUser.password },
      overrideAccess: true,
    })

    await seed(payload)
  },
})
