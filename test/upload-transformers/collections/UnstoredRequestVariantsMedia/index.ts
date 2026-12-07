import type { CollectionConfig } from 'payload'

import { unstoredRequestVariantsMediaSlug } from '../../shared.js'

/**
 * Like `RequestVariantsMedia`, but it stores no files, so no original is kept for
 * `requestVariantsTransformer` to build the crop and the sizes from.
 */
export const UnstoredRequestVariantsMedia: CollectionConfig = {
  slug: unstoredRequestVariantsMediaSlug,
  fields: [],
  upload: { disableLocalStorage: true },
  versions: false,
}
