import type { CollectionConfig } from 'payload'

import { restoreAccessCollectionSlug } from '../slugs.js'

/**
 * Collection used to verify that version restore evaluates `access.readVersions` for the selected
 * version and `access.update` with the publication state the restore will write. The access rule is driven by `req.context` so a
 * single collection can exercise publish/unpublish gates that inspect `data._status` - mirroring
 * how the admin UI computes publish permission.
 */
const RestoreAccess: CollectionConfig = {
  slug: restoreAccessCollectionSlug,
  access: {
    readVersions: ({ req: { context } }) => {
      if (context?.readVersionsMode === 'deny') {
        return false
      }

      if (context?.readVersionsMode === 'constrained') {
        // Intentionally matches no version so restore must surface Forbidden.
        return { 'version.title': { equals: '__no_version_matches__' } }
      }

      return true
    },
    update: ({ data, req: { context } }) => {
      if (context?.restoreAccessMode === 'allow') {
        return true
      }

      if (context?.restoreAccessMode === 'deny') {
        return false
      }

      // Publish gate: a non-publisher may not set the document to published.
      if (context?.restoreAccessMode === 'publishGate') {
        return data?._status !== 'published'
      }

      // Unpublish gate: a non-publisher may not set the document to draft.
      if (context?.restoreAccessMode === 'unpublishGate') {
        return data?._status !== 'draft'
      }

      return true
    },
  },
  fields: [
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      // Set on create only: restoring a version must keep the current value.
      name: 'createOnly',
      type: 'text',
      access: {
        update: () => false,
      },
    },
  ],
  versions: {
    drafts: true,
  },
}

export default RestoreAccess
