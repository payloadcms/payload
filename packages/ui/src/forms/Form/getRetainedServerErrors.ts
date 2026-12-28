import type { FormState, ValidationFieldError } from 'payload'

import { dequal } from 'dequal/lite'
import { getDataByPath } from 'payload/shared'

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

      const previousRows = previousFields[segments.slice(0, index).join('.')]?.rows
      const currentRows = currentFields[currentSegments.slice(0, index).join('.')]?.rows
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
      currentSegments[index] = String(currentIndex)
    }

    const path = currentSegments.join('.')
    const previousField = previousFields[error.path]
    const currentField = currentFields[path]
    if (!previousField || !currentField || currentField.passesCondition === false) {
      return []
    }

    const previousValue = Array.isArray(previousField.rows)
      ? getDataByPath(previousFields, error.path)
      : previousField.value
    const currentValue = Array.isArray(currentField.rows)
      ? getDataByPath(currentFields, path)
      : currentField.value

    return dequal(previousValue, currentValue) ? [{ ...error, path }] : []
  })
