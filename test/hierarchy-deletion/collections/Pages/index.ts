import type { CollectionConfig } from 'payload'

import { pagesSlug } from '../../shared.js'

export const Pages: CollectionConfig = {
  slug: pagesSlug,
  access: {
    create: () => true,
    delete: ({ id, req }) =>
      req.context.denyPageDeletes !== true &&
      (req.context.denyDeleteID === undefined || id !== req.context.denyDeleteID),
    read: ({ req }) => req.context.denyPageReads !== true,
    update: ({ id, req }) =>
      req.context.denyUpdateID === undefined || req.context.denyUpdateID !== id,
  },
  admin: { useAsTitle: 'title' },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
      access: { read: ({ req }) => req.context.denyTitleRead !== true },
    },
    { name: 'titleAlias', type: 'text', virtual: 'title' },
    { name: 'parentTitleAlias', type: 'text', virtual: 'parent.title' },
    {
      name: 'parent',
      type: 'relationship',
      hasMany: false,
      relationTo: pagesSlug,
    },
  ],
  hierarchy: { parentFieldName: 'parent' },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, req }) => {
        if (data.deletedAt && req.context.setTitleOnTrash === true) {
          data.title = 'Title from beforeChange'
        }
        if (data.deletedAt && originalDoc) {
          const trashEvents = req.context.trashEvents as (number | string)[] | undefined
          trashEvents?.push(originalDoc.id)
        }
        return data
      },
    ],
    beforeDelete: [
      ({ id, req }) => {
        const deleteEvents = req.context.deleteEvents as (number | string)[] | undefined
        deleteEvents?.push(id)
        const trace = req.context.deleteTrace as
          | { ids: (number | string)[]; targetIDs: (number | string)[] }
          | undefined

        if (trace?.targetIDs.includes(id)) {
          trace.ids.push(id)
          if (trace.ids.length === 2) {
            throw new Error('Delete hook rejected the second child')
          }
        }
      },
    ],
  },
  trash: true,
  versions: { drafts: true },
}
