import type { FormState, ValidationFieldError } from 'payload'

import { dequal } from 'dequal/lite'
import { getDataByPath } from 'payload/shared'

export const isFieldActive = (fields: FormState, path: string): boolean => {
  const segments = path.split('.')
  return segments.every(
    (_, index) => fields[segments.slice(0, index + 1).join('.')]?.passesCondition !== false,
  )
}

/** A conditionally hidden descendant may still be invalid in the merged client state. */
export const hasActiveValidationErrors = (fields: FormState): boolean =>
  Object.entries(fields).some(
    ([path, field]) => field.valid === false && isFieldActive(fields, path),
  )

/** Retain submit-only errors for the same unchanged field, including rows that have moved. */
export const getRetainedServerErrors = ({
  currentFields,
  errors,
  previousFields,
}: {
  currentFields: FormState
  errors: ValidationFieldError[]
  previousFields: FormState
}): ValidationFieldError[] =>
  errors.flatMap((error) => {
    const segments = error.path.split('.')
    const currentSegments = [...segments]

    for (const [index, segment] of segments.entries()) {
      if (index === 0 || !/^\d+$/.test(segment)) {
        continue
      }

      const previousParent = previousFields[segments.slice(0, index).join('.')]
      const currentParent = currentFields[currentSegments.slice(0, index).join('.')]
      const previousRows = previousParent?.rows
      const currentRows = currentParent?.rows
      if (!previousRows && !currentRows) {
        continue
      }

      const previousRow = previousRows?.[Number(segment)]
      if (!previousRow?.id || !currentRows) {
        return []
      }

      const currentIndex = currentRows.findIndex(
        (row) => row.id === previousRow.id && row.blockType === previousRow.blockType,
      )
      if (currentIndex === -1) {
        return []
      }
      // Block filter validation reports errors on the row's ID, not on its other fields.
      // Only a previously disallowed block that is now allowed has resolved that error.
      if (
        index === segments.length - 2 &&
        segments[index + 1] === 'id' &&
        previousRow.blockType &&
        Array.isArray(previousParent?.blocksFilterOptions) &&
        !previousParent.blocksFilterOptions.includes(previousRow.blockType) &&
        (!Array.isArray(currentParent?.blocksFilterOptions) ||
          currentParent.blocksFilterOptions.includes(previousRow.blockType))
      ) {
        return []
      }

      currentSegments[index] = String(currentIndex)
    }

    const path = currentSegments.join('.')
    const previousField = previousFields[error.path]
    const currentField = currentFields[path]
    if (!previousField || !currentField || !isFieldActive(currentFields, path)) {
      return []
    }

    const getValue = (fields: FormState, fieldPath: string) => {
      const field = fields[fieldPath]
      const hasChildren = Object.keys(fields).some((key) => key.startsWith(`${fieldPath}.`))
      return Array.isArray(field.rows) || hasChildren
        ? getDataByPath(fields, fieldPath)
        : field.value
    }
    const previousValue = getValue(previousFields, error.path)
    const currentValue = getValue(currentFields, path)

    return dequal(previousValue, currentValue) ? [{ ...error, path }] : []
  })
