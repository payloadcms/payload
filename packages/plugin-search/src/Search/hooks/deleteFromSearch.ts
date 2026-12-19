import { isBranchProjectionActive } from 'payload'

import type { DeleteFromSearch } from '../../types.js'

export const deleteFromSearch: DeleteFromSearch =
  (pluginConfig) =>
  async ({ id, collection, req: { payload }, req }) => {
    if (isBranchProjectionActive({ collectionSlug: collection.slug, req })) {
      return
    }

    const searchSlug = pluginConfig?.searchOverrides?.slug || 'search'

    try {
      await payload.delete({
        collection: searchSlug,
        depth: 0,
        overrideAccess: true,
        req,
        where: {
          'doc.relationTo': {
            equals: collection.slug,
          },
          'doc.value': {
            equals: id,
          },
        },
      })
    } catch (err: unknown) {
      payload.logger.error({
        err,
        msg: `Error deleting ${searchSlug} doc.`,
      })
    }
  }
