import type { PayloadRequest } from 'payload'

import { generateFrontendURL } from 'payload'

/**
 * Returns the frontend URL of the data of a document or global, or `null` when it has none.
 * Errors are logged so that a throwing `generateFrontendURL` doesn't break the Admin Panel.
 *
 * Notice: internal function only. Subject to change at any time. Use at your own risk.
 */
export const getFrontendURL = async ({
  collectionSlug,
  data,
  globalSlug,
  req,
}: {
  collectionSlug?: string
  data: Record<string, unknown>
  globalSlug?: string
  req: PayloadRequest
}): Promise<null | string> => {
  try {
    if (collectionSlug) {
      return await generateFrontendURL({
        collection: collectionSlug,
        doc: data,
        payload: req.payload,
        req,
      })
    }

    if (globalSlug) {
      return await generateFrontendURL({ doc: data, global: globalSlug, payload: req.payload, req })
    }
  } catch (err) {
    req.payload.logger.error({
      err,
      msg: `There was an error generating the frontend URL for ${collectionSlug || globalSlug}`,
    })
  }

  return null
}
