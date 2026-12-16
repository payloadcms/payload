import { APIError, errorClassId } from './APIError.js'

export class MissingCollectionLabel extends APIError {
  static override readonly [errorClassId] = 'MissingCollectionLabel'

  constructor() {
    super('payload.config.collection object is missing label')
    this.name = 'MissingCollectionLabel'
  }
}
