import type { PayloadRequest, SanitizedCollectionConfig, Where } from 'payload'

import { cloneWhere, validateQueryPaths } from 'payload'

/**
 * Checks whether a list filter can be queried on its own, without a sort.
 *
 * `find` validates the filter before the sort, so when a list query fails and its filter passes
 * here, the sort is the cause.
 */
export async function isListFilterValid({
  collectionConfig,
  req,
  where,
}: {
  collectionConfig: SanitizedCollectionConfig
  req: PayloadRequest
  where: Where
}): Promise<boolean> {
  try {
    await validateQueryPaths({
      collectionConfig,
      overrideAccess: false,
      req,
      // Validation rewrites the query in place, so it gets a copy
      where: cloneWhere(where),
    })

    return true
  } catch (err) {
    if (err.name !== 'QueryError') {
      throw err
    }

    return false
  }
}
