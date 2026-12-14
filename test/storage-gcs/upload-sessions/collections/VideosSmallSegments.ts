import type { CollectionConfig } from 'payload'

import { videosSmallSegmentsSlug } from '../../shared.js'
import { Videos } from './Videos.js'

/** Splits the test file into more segments than one GCS compose request takes. */
export const VideosSmallSegments: CollectionConfig = {
  ...Videos,
  slug: videosSmallSegmentsSlug,
  upload: {
    disableLocalStorage: true,
    transfer: {
      multipartThreshold: 1024 * 1024,
      preferredSegmentSize: 64 * 1024,
    },
  },
}
