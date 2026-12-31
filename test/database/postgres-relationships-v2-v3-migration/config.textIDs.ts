/* eslint-disable no-restricted-exports */
import { buildConfigWithDefaults } from '../../buildConfigWithDefaults.js'

// A collection with user-chosen text IDs and a single relationship, the shape whose v2 `_rels`
// rows the relationships v2-v3 migration moves into a column
export default buildConfigWithDefaults({
  suite: 'database-postgres-relationships-v2-v3-text-ids',
  config: {
    collections: [
      {
        slug: 'users',
        // Authorship adds polymorphic relationships, which create the `_rels` table this test builds
        authorship: false,
        auth: true,
        fields: [],
      },
      {
        slug: 'text-id-posts',
        authorship: false,
        fields: [
          {
            name: 'id',
            type: 'text',
          },
          {
            name: 'author',
            type: 'relationship',
            relationTo: 'users',
          },
        ],
      },
    ],
  },
})
