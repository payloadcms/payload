import type { CollectionConfig } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'

import { severalOwnersMediaSlug } from '../../shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/**
 * Sharp owns `thumbnail` and `square` for images and stores them at upload. `pngBadgeTransformer`
 * owns `badge` for PNGs, `pdfPreviewTransformer` owns `preview` and `pdfCoverTransformer` owns
 * `cover` for PDFs. Each of these three builds its variant from the original when it is requested.
 */
export const SeveralOwnersMedia: CollectionConfig = {
  slug: severalOwnersMediaSlug,
  fields: [],
  upload: {
    staticDir: path.resolve(dirname, '../../media'),
  },
  versions: true,
}
