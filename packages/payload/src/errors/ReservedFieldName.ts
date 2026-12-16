import type { FieldAffectingData } from '../fields/config/types.js'

import { APIError, errorClassId } from './APIError.js'

export class ReservedFieldName extends APIError {
  static override readonly [errorClassId] = 'ReservedFieldName'

  constructor(field: FieldAffectingData, fieldName: string) {
    super(
      `Field ${typeof field.label === 'string' ? field.label : fieldName} has reserved name '${fieldName}'.`,
    )
    this.name = 'ReservedFieldName'
  }
}
