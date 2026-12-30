import { APIError, errorClassId } from './APIError.js'

export class DuplicateFieldName extends APIError {
  static override readonly [errorClassId] = 'DuplicateFieldName'

  constructor(fieldName: string) {
    super(
      `A field with the name '${fieldName}' was found multiple times on the same level. Field names must be unique.`,
    )
    this.name = 'DuplicateFieldName'
  }
}
