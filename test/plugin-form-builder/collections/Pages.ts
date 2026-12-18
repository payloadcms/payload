// const payload = require('payload');
import type { CollectionConfig } from 'payload'

export const Pages: CollectionConfig = {
  slug: 'pages',
  labels: {
    singular: 'Page',
    plural: 'Pages',
  },
  admin: {
    useAsTitle: 'title',
  },
  access: {
    read: () => true,
  },
  fields: [
    {
      name: 'title',
      label: 'Title',
      type: 'text',
      required: true,
    },
    {
      name: 'slug',
      label: 'Slug',
      type: 'text',
      required: true,
    },
    {
      name: 'form',
      label: 'Form',
      type: 'relationship',
      relationTo: 'forms',
    },
  ],
  defaultPopulate: {
    frontendURL: true,
    slug: true,
    title: true,
  },
  generateFrontendURL: ({ doc }) => (doc.slug ? `/${doc.slug}` : null),
  versions: false,
}
