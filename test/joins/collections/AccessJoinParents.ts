import type { CollectionConfig } from 'payload'

import { accessJoinArticlesSlug, accessJoinNotesSlug, accessJoinParentsSlug } from '../shared.js'

export const AccessJoinParents: CollectionConfig = {
  slug: accessJoinParentsSlug,
  trash: true,
  fields: [
    {
      name: 'children',
      type: 'join',
      collection: [accessJoinArticlesSlug, accessJoinNotesSlug],
      on: 'parent',
    },
    {
      name: 'articles',
      type: 'join',
      collection: accessJoinArticlesSlug,
      on: 'parent',
    },
    {
      // Join fields nested in a group whose name contains an underscore
      name: 'join_group',
      type: 'group',
      fields: [
        {
          name: 'children',
          type: 'join',
          collection: [accessJoinArticlesSlug, accessJoinNotesSlug],
          on: 'parent',
        },
        {
          name: 'articles',
          type: 'join',
          collection: accessJoinArticlesSlug,
          on: 'parent',
        },
      ],
    },
  ],
}
