import type { CollectionConfig } from 'payload'

export const defaultSortSlug = 'default-sort'

export const DefaultSortCollection: CollectionConfig = {
  slug: defaultSortSlug,
  admin: {
    // An invalid filter on the sort's own path, returned for one sort only
    baseFilter: ({ sort }) =>
      sort === 'virtualText' ? { virtualText: { equals: 'filtered' } } : null,
    useAsTitle: 'text',
  },
  defaultSort: ['number', '-text'],
  fields: [
    {
      name: 'text',
      type: 'text',
    },
    {
      name: 'number',
      type: 'number',
    },
    {
      name: 'virtualText',
      type: 'text',
      virtual: true,
    },
  ],
  versions: false,
}
