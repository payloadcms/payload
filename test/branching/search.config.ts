import { searchPlugin } from '@payloadcms/plugin-search'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { excludedSlug, pagesSlug, postsSlug } from './shared.js'

export const searchSlug = 'site-search'

export default buildConfigWithDefaults({
  config: {
    branching: { exclude: [excludedSlug] },
    collections: [
      { slug: postsSlug, fields: [{ name: 'title', type: 'text', localized: true }] },
      {
        slug: pagesSlug,
        fields: [{ name: 'title', type: 'text', localized: true }],
        versions: { drafts: true },
      },
      { slug: excludedSlug, fields: [] },
    ],
    localization: { defaultLocale: 'en', locales: ['en', 'es'] },
    plugins: [
      searchPlugin({
        collections: [postsSlug, pagesSlug, excludedSlug],
        searchOverrides: { slug: searchSlug },
      }),
    ],
  },
  suite: 'branching',
})
