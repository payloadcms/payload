import type { CollectionConfig } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'

import { versionedHookVariantMediaSlug } from '../../shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/**
 * The `poster` hook owns `thumbnail` for videos, and the `square-poster` hook owns `square` for
 * videos and SVGs. Versions are on, so a version can be restored.
 */
export const VersionedHookVariantMedia: CollectionConfig = {
  slug: versionedHookVariantMediaSlug,
  fields: [{ name: 'posterBehaviour', type: 'text' }],
  upload: {
    mimeTypes: ['image/svg+xml', 'video/*'],
    staticDir: path.resolve(dirname, '../../media'),
  },
  versions: true,
}
