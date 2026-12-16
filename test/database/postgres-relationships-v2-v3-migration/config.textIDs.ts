/* eslint-disable no-restricted-exports */
import { buildConfigWithDefaults } from '../../buildConfigWithDefaults.js'

// A collection with user-chosen text IDs and a single relationship, the shape whose v2 `_rels`
// rows the relationships v2-v3 migration moves into a column
export default buildConfigWithDefaults({
  collections: [
    {
      slug: 'users',
      auth: true,
      fields: [],
    },
    {
      slug: 'text-id-posts',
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
})
