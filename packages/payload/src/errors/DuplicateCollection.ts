import { APIError, errorClassId } from './APIError.js'

export class DuplicateCollection extends APIError {
  static override readonly [errorClassId] = 'DuplicateCollection'

  constructor(propertyName: string, duplicate: string) {
    super(`Collection ${propertyName} already in use: "${duplicate}"`)
    this.name = 'DuplicateCollection'
  }
}
