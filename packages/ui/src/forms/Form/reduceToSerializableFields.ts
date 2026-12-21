import { type FormField, type FormState } from 'payload'

type BlacklistedKeys = 'customComponents' | 'validate'
const blacklistedKeys: BlacklistedKeys[] = ['validate', 'customComponents']

const sanitizeField = (incomingField: FormField): FormField => {
  const field = { ...incomingField } // shallow copy, as we only need to remove top-level keys

  for (const key of blacklistedKeys) {
    delete field[key]
  }

  // Array and blocks rows carry their own customComponents (e.g. a rendered RowLabel), which can't be serialized either
  if (field.rows) {
    field.rows = field.rows.map(({ customComponents: _customComponents, ...row }) => row)
  }

  return field
}

/**
 * Takes in FormState and removes fields that are not serializable.
 * Returns FormState without blacklisted keys.
 *
 * Removes custom components from rows as well as fields.
 */
export const reduceToSerializableFields = (
  fields: FormState,
): {
  [key: string]: Omit<FormField, BlacklistedKeys>
} => {
  const result: Record<string, Omit<FormField, BlacklistedKeys>> = {}

  for (const key in fields) {
    result[key] = sanitizeField(fields[key])
  }

  return result
}
