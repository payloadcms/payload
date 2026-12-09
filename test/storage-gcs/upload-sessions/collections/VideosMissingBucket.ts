import type { CollectionConfig } from 'payload'

import { videosMissingBucketSlug } from '../../shared.js'
import { Videos } from './Videos.js'

/** Stored in a bucket that does not exist, so every upload session fails permanently. */
export const VideosMissingBucket: CollectionConfig = {
  ...Videos,
  slug: videosMissingBucketSlug,
}
