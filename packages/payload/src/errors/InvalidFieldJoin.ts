import type { JoinField } from '../fields/config/types.js'

import { APIError, errorClassId } from './APIError.js'

export class InvalidFieldJoin extends APIError {
  static override readonly [errorClassId] = 'InvalidFieldJoin'

  constructor(field: JoinField) {
    super(
      `Invalid join field ${field.name}. The config does not have a field '${field.on}' in collection '${field.collection}'.`,
    )
    this.name = 'InvalidFieldJoin'
  }
}
