import type { CollectionConfig } from 'payload'

export const ArraySideTables: CollectionConfig = {
  slug: 'array-side-tables',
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
          name: 'label',
          type: 'text',
        },
        {
          name: 'link',
          type: 'relationship',
          relationTo: ['rels', 'upload'],
        },
        {
          name: 'related',
          type: 'relationship',
          hasMany: true,
          relationTo: 'rels',
        },
        {
          name: 'tags',
          type: 'text',
          hasMany: true,
        },
        {
          name: 'weights',
          type: 'number',
          hasMany: true,
        },
      ],
    },
    {
      name: 'blockItems',
      type: 'array',
      fields: [
        {
          name: 'label',
          type: 'text',
        },
        {
          name: 'content',
          type: 'blocks',
          blocks: [
            {
              slug: 'values',
              fields: [
                {
                  name: 'related',
                  type: 'relationship',
                  hasMany: true,
                  relationTo: 'rels',
                },
                {
                  name: 'tags',
                  type: 'text',
                  hasMany: true,
                },
                {
                  name: 'weights',
                  type: 'number',
                  hasMany: true,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  versions: false,
}
