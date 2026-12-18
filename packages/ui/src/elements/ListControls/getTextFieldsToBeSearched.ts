'use client'
import type { ClientField } from 'payload'

import { fieldAffectsData, flattenTopLevelFields } from 'payload/shared'

export const getTextFieldsToBeSearched = (
  listSearchableFields: string[] | undefined,
  fields: ClientField[],
): ClientField[] | null => {
  if (!listSearchableFields) {
    return null
  }

  const searchablePaths = new Set(listSearchableFields)
  const matchingFields: ClientField[] = []

  const visitFields = (currentFields: ClientField[], prefix = '') => {
    for (const field of flattenTopLevelFields(currentFields)) {
      if (!fieldAffectsData(field)) {
        continue
      }

      const path = `${prefix}${field.name}`

      if (field.type !== 'tab' && searchablePaths.delete(path)) {
        matchingFields.push(field)
      }

      if ('fields' in field && listSearchableFields.some((name) => name.startsWith(`${path}.`))) {
        visitFields(field.fields, `${path}.`)
      }
    }
  }

  visitFields(fields)

  return matchingFields
}
