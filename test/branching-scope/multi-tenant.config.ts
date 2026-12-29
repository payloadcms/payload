import { multiTenantPlugin } from '@payloadcms/plugin-multi-tenant'

import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'

export default buildConfigWithDefaults({
  disableMCP: true,
  config: {
    typescript: { autoGenerate: false },
    branching: true,
    collections: [
      { slug: 'users', auth: true, fields: [] },
      { slug: 'sites', admin: { useAsTitle: 'name' }, fields: [{ name: 'name', type: 'text' }] },
      { slug: 'posts', fields: [{ name: 'title', type: 'text' }] },
      {
        slug: 'shared-posts',
        admin: { useAsTitle: 'title' },
        fields: [{ name: 'title', type: 'text' }],
      },
    ],
    globals: [{ slug: 'site-header', fields: [{ name: 'title', type: 'text' }] }],
    plugins: [
      multiTenantPlugin({
        collections: { posts: {} },
        tenantField: { name: 'site' },
        tenantsSlug: 'sites',
        userHasAccessToAllTenants: () => true,
      }),
    ],
  },
  seed: async (payload) => {
    await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
    for (const name of ['Alpha', 'Bravo']) {
      await payload.create({ collection: 'sites', data: { name }, overrideAccess: true })
    }
    await payload.create({
      collection: 'shared-posts',
      data: { title: 'Announcement for all sites' },
      overrideAccess: true,
    })
    await payload.updateGlobal({
      slug: 'site-header',
      data: { title: 'Welcome to Alpha and Bravo' },
      overrideAccess: true,
    })
  },
  suite: 'branching-scope',
})
