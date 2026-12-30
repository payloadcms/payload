import type { RadioField, SelectField } from '../fields/config/types.js'

import { APIError, errorClassId } from './APIError.js'

export class MissingFieldInputOptions extends APIError {
  static override readonly [errorClassId] = 'MissingFieldInputOptions'

  constructor(field: RadioField | SelectField) {
    super(`Field ${typeof field.label === 'string' ? field.label : field.name} is missing options.`)
    this.name = 'MissingFieldInputOptions'
  }
}
