import type { RelationshipField, UploadField } from '../fields/config/types.js'

import { APIError, errorClassId } from './APIError.js'

export class InvalidFieldRelationship extends APIError {
  static override readonly [errorClassId] = 'InvalidFieldRelationship'

  constructor(field: RelationshipField | UploadField, relationship: string) {
    super(
      `Field ${typeof field.label === 'string' ? field.label : field.name} has invalid relationship '${relationship}'.`,
    )
    this.name = 'InvalidFieldRelationship'
  }
}
