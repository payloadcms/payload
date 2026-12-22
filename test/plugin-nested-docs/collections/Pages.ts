import type { CollectionConfig, FieldAccess } from 'payload'

import { createBreadcrumbsField, createParentField } from '@payloadcms/plugin-nested-docs'

import { editor, sectionSlug } from '../shared.js'
import { generateFullTitle, populateFullTitle } from './populateFullTitle.js'

const readSource: FieldAccess = ({ doc, req }) =>
  req.context.restrictedPage === undefined || doc?.id !== req.context.restrictedPage

export const Pages: CollectionConfig = {
  slug: 'pages',
  labels: {
    singular: 'Page',
    plural: 'Pages',
  },
  admin: {
    useAsTitle: 'fullTitle',
  },
  versions: {
    drafts: {
      schedulePublish: true,
    },
  },
  access: {
    read: ({ req }) =>
      req.user?.email === editor.email ? { slug: { not_equals: sectionSlug } } : true,
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      access: { read: readSource },
      label: 'Title',
      localized: true,
      required: true,
    },
    {
      name: 'slug',
      type: 'text',
      access: { read: readSource },
      label: 'Slug',
      localized: true,
      required: true,
    },
    {
      type: 'tabs',
      tabs: [
        {
          name: 'navigation',
          fields: [{ name: 'fullTitle', type: 'text' }],
          hooks: {
            beforeChange: [
              ({ data, value }) => ({
                ...value,
                fullTitle: generateFullTitle(data?.breadcrumbs),
              }),
            ],
          },
          localized: true,
        },
      ],
    },
    {
      name: 'seo',
      type: 'group',
      fields: [
        {
          name: 'fullTitle',
          type: 'text',
          hooks: { beforeChange: [populateFullTitle] },
          localized: true,
        },
        {
          name: 'editCount',
          type: 'number',
          hooks: { beforeChange: [({ value }) => (value ?? 0) + 1] },
        },
        {
          name: 'path',
          type: 'text',
          hooks: { beforeValidate: [({ data }) => data?.breadcrumbs?.at(-1)?.url] },
          localized: true,
        },
        {
          name: 'canonicalURL',
          type: 'text',
          hooks: { beforeChange: [({ value }) => value?.trim()] },
          localized: true,
        },
        { name: 'note', type: 'text', localized: true },
      ],
    },
    {
      name: 'fullTitle',
      type: 'text',
      localized: true,
      hooks: {
        beforeChange: [populateFullTitle],
      },
      admin: {
        components: {
          Field: null,
        },
      },
    },
    createParentField('pages'),
    createBreadcrumbsField('pages', {
      access: { read: ({ req }) => !req.context.hideBreadcrumbs },
      hooks: {
        beforeValidate: [
          ({ req, value }) => {
            if (req.context.rejectPath && value?.at(-1)?.url === req.context.rejectPath) {
              throw new Error('Rejected field path')
            }

            return value
          },
        ],
      },
    }),
  ],
  hooks: {
    beforeRead: [
      ({ doc, req }) => {
        if (req.user?.email === editor.email && doc.slug === sectionSlug) {
          throw new Error('The section must be filtered before the document is read.')
        }
        return doc
      },
    ],
  },
}
