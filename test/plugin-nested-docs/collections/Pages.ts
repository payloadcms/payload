import type { CollectionConfig } from 'payload'

import { editor, sectionSlug } from '../shared.js'
import { populateFullTitle } from './populateFullTitle.js'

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
      label: 'Title',
      localized: true,
      required: true,
    },
    {
      name: 'slug',
      type: 'text',
      label: 'Slug',
      localized: true,
      required: true,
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
