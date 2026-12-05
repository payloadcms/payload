import type { CollectionConfig } from 'payload'

import { pagesSlug } from '../../shared.js'

export const Pages: CollectionConfig = {
  slug: pagesSlug,
  access: {
    create: () => true,
    delete: ({ req }) => req.context.denyPageDeletes !== true,
    read: () => true,
    update: ({ data, req }) =>
      req.context.denyPageUpdates !== true &&
      !(
        req.context.denyCollectionParentTarget !== undefined &&
        data?.parent === req.context.denyCollectionParentTarget
      ),
  },
  admin: { useAsTitle: 'title' },
  fields: [
    { name: 'title', type: 'text', required: true },
    { name: 'sections', type: 'array', fields: [{ name: 'text', type: 'text' }] },
    {
      name: 'parent',
      type: 'relationship',
      access: {
        update: ({ data, req }) =>
          req.context.denyParentUpdates !== true &&
          !(
            req.context.denyFieldParentTarget !== undefined &&
            data?.parent === req.context.denyFieldParentTarget
          ),
      },
      hasMany: false,
      relationTo: pagesSlug,
    },
  ],
  hierarchy: { parentFieldName: 'parent' },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, req }) => {
        if (
          req.context.failChildReparentID !== undefined &&
          req.context.failChildReparentID === originalDoc?.id
        ) {
          throw new Error('Hook rejected reparenting the child')
        }
        return data
      },
    ],
  },
  versions: { drafts: true },
}
