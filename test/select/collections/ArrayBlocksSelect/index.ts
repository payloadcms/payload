import type { CollectionConfig } from 'payload'

// The array holds only a blocks field, so the has-many values inside the block are the
// only fields stored in side tables and nothing else turns those joins on.
export const ArrayBlocksSelectCollection: CollectionConfig = {
  slug: 'array-blocks-select',
  fields: [
    {
      name: 'title',
      type: 'text',
    },
    {
      name: 'items',
      type: 'array',
      fields: [
        {
          name: 'content',
          type: 'blocks',
          blocks: [
            {
              slug: 'tagged',
              fields: [
                {
                  name: 'tags',
                  type: 'text',
                  hasMany: true,
                },
                {
                  name: 'many',
                  type: 'relationship',
                  relationTo: 'rels',
                  hasMany: true,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}
