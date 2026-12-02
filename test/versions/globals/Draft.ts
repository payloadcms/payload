import type { GlobalConfig } from 'payload'

import { draftGlobalSlug } from '../slugs.js'

const DraftGlobal: GlobalConfig = {
  slug: draftGlobalSlug,
  label: 'Draft Global',
  admin: {
    preview: () => 'https://payloadcms.com',
    components: {
      views: {
        edit: {
          version: {
            actions: ['/elements/GlobalVersionButton/index.js'],
          },
          versions: {
            actions: ['/elements/GlobalVersionsButton/index.js'],
          },
        },
      },
    },
  },
  versions: {
    max: 20,
    drafts: {
      schedulePublish: true,
    },
  },
  access: {
    read: ({ req: { user } }) => {
      if (user) {
        return true
      }

      return {
        or: [
          {
            _status: {
              equals: 'published',
            },
          },
          {
            _status: {
              exists: false,
            },
          },
        ],
      }
    },
  },
  fields: [
    {
      name: '_status',
      type: 'select',
      access: {
        update: ({ req }) => !req.context?.issue19670DenyStatusUpdate,
      },
      options: [],
    },
    {
      name: 'title',
      type: 'text',
      required: true,
      localized: true,
    },
    {
      name: 'description',
      type: 'text',
      hooks: {
        beforeChange: [
          ({ req, value }) => {
            if (req.context?.issue19670TrimDescription && typeof value === 'string') {
              return value.trim()
            }
            return value
          },
        ],
      },
    },
  ],
}

export default DraftGlobal
