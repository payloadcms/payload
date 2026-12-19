import type { BranchScope, Plugin } from 'payload'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'

const field = {
  name: 'site',
  type: 'relationship',
  relationTo: 'sites',
} satisfies BranchScope['field']

// An application plugin with its own selector and membership model.
const sitePlugin: Plugin = (config) => ({
  ...config,
  branching: {
    scope: {
      collections: ['posts'],
      field,
      getAccessibleScopes: ({ req }) =>
        (req.user?.sites ?? []).map((site) => (typeof site === 'object' ? site.id : site)),
      getCurrentScope: ({ req }) => req.headers.get('x-site'),
      sharedContent: 'main',
    },
  },
})

export default buildConfigWithDefaults({
  disableMCP: true,
  config: {
    collections: [
      {
        slug: 'users',
        auth: true,
        fields: [{ name: 'sites', type: 'relationship', hasMany: true, relationTo: 'sites' }],
      },
      { slug: 'sites', fields: [{ name: 'name', type: 'text' }] },
      {
        slug: 'posts',
        fields: [field, { name: 'title', type: 'text' }],
        versions: { drafts: true },
      },
      {
        slug: 'shared-posts',
        admin: { useAsTitle: 'title' },
        fields: [{ name: 'title', type: 'text' }],
      },
    ],
    globals: [{ slug: 'site-header', fields: [{ name: 'title', type: 'text' }] }],
    plugins: [sitePlugin],
  },
  suite: 'branching-scope',
})
