import type { Field } from '../fields/config/types.js'

import { fieldAffectsData } from '../fields/config/types.js'
import { APIError, errorClassId } from './APIError.js'

export class MissingEditorProp extends APIError {
  static override readonly [errorClassId] = 'MissingEditorProp'

  constructor(field: Field) {
    super(
      `RichText field${fieldAffectsData(field) ? ` "${field.name}"` : ''} is missing the editor prop. For sub-richText fields, the editor props is required, as it would otherwise create infinite recursion.`,
    )
    this.name = 'MissingEditorProp'
  }
}
