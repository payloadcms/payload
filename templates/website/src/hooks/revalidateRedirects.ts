import type { CollectionAfterChangeHook } from 'payload'

import { revalidateTag } from 'next/cache.js'

export const revalidateRedirects: CollectionAfterChangeHook = ({
  doc,
  req: { context, payload },
}) => {
  if (context.disableRevalidate) {
    return doc
  }

  payload.logger.info(`Revalidating redirects`)

  revalidateTag('redirects', 'max')

  return doc
}
