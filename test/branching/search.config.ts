import { searchPlugin } from '@payloadcms/plugin-search'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { excludedSlug, postsSlug } from './shared.js'

export const searchSlug = 'site-search'

export default buildConfigWithDefaults({
  config: {
    branching: { exclude: [excludedSlug] },
    collections: [
      { slug: postsSlug, fields: [{ name: 'title', type: 'text' }] },
      { slug: excludedSlug, fields: [] },
    ],
    plugins: [
      searchPlugin({
        collections: [postsSlug, excludedSlug],
        searchOverrides: { slug: searchSlug },
      }),
    ],
  },
  suite: 'branching',
})
