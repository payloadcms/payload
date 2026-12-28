import type { CollectionConfig } from 'payload'

import { createBreadcrumbsField, createParentField } from '@payloadcms/plugin-nested-docs'

import { regularUser } from '../../credentials.js'

export const Categories: CollectionConfig = {
  access: {
    read: ({ req }) =>
      req.user?.email === regularUser.email ? { name: { not_equals: 'Archive' } } : true,
  },
  admin: {
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      required: true,
      type: 'text',
    },
    createBreadcrumbsField('categories', {
      name: 'categorization',
      admin: {
        description: 'custom',
      },
      fields: [
        {
          name: 'test',
          type: 'text',
        },
      ],
    }),
    createParentField('categories', {
      name: 'owner',
      admin: {
        description: 'custom',
      },
    }),
  ],
  generateFrontendURL: ({ doc }) =>
    doc.categorization?.map((breadcrumb: { label: string }) => `/${breadcrumb.label}`).join('') ||
    null,
  slug: 'categories',
  versions: false,
}
