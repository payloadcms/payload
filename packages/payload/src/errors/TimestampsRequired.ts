import type { CollectionConfig } from '../collections/config/types.js'

import { APIError, errorClassId } from './APIError.js'

export class TimestampsRequired extends APIError {
  static override readonly [errorClassId] = 'TimestampsRequired'

  constructor(collection: CollectionConfig) {
    super(
      `Timestamps are required in the collection ${collection.slug} because you have opted in to Versions.`,
    )
    this.name = 'TimestampsRequired'
  }
}
