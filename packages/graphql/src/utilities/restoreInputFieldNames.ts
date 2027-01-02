import type { FlattenedField } from 'payload'

import { formatName } from './formatName.js'

/**
 * Mutation input types expose names through `formatName` (`my-field` becomes `my_field`), but
 * operations read data by the configured name. Maps the keys back so the values are not dropped.
 *
 * Blocks are untyped JSON in the input, so their rows already use the configured names.
 */
export function restoreInputFieldNames<T>(fields: FlattenedField[], data: T): T {
  if (Array.isArray(data)) {
    return data.map((row) => restoreInputFieldNames(fields, row)) as T
  }

  if (!data || typeof data !== 'object') {
    return data
  }

  const fieldsByKey = new Map(fields.map((field) => [formatName(field.name), field]))

  // An exact name wins, in case `my_field` and `my-field` both exist
  for (const field of fields) {
    fieldsByKey.set(field.name, field)
  }

  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      const field = fieldsByKey.get(key)

      if (!field) {
        return [key, value]
      }

      const hasNestedInput =
        field.type === 'array' || field.type === 'group' || field.type === 'tab'

      return [
        field.name,
        hasNestedInput ? restoreInputFieldNames(field.flattenedFields, value) : value,
      ]
    }),
  ) as T
}
