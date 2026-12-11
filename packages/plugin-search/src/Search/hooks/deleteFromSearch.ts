import type { DeleteFromSearch } from '../../types.js'

import { deleteSearchIndexes } from '../../utilities/deleteSearchIndexes.js'
import { getSearchRequest } from '../../utilities/getSearchRequest.js'

export const deleteFromSearch: DeleteFromSearch =
  (pluginConfig) =>
  async ({ id, collection, req: { payload }, req }) => {
    const searchSlug = pluginConfig?.searchOverrides?.slug || 'search'

    const indexReq = getSearchRequest({ collectionSlug: collection.slug, req, searchSlug })
    if (!indexReq) {
      return
    }

    try {
      await deleteSearchIndexes({
        overrideAccess: true,
        req: indexReq,
        searchSlug,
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
