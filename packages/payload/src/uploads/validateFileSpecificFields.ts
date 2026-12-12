import type { Field } from '../fields/config/types.js'

const scalarTypes = new Set<Field['type']>([
  'checkbox',
  'code',
  'date',
  'email',
  'json',
  'number',
  'radio',
  'select',
  'text',
  'textarea',
])

function validateMetadataField({ field, path }: { field: Field; path: string }): void {
  if (!('virtual' in field && field.virtual) && !('hasMany' in field && field.hasMany)) {
    if (scalarTypes.has(field.type)) {
      return
    }
    if (field.type === 'group' && 'name' in field && field.name) {
      for (const child of field.fields) {
        validateMetadataField({
          field: child,
          path: 'name' in child && child.name ? `${path}.${child.name}` : path,
        })
      }
      return
    }
  }
  throw new Error(
    `File metadata "${path}" must be a stored scalar field, JSON field, or named group of those fields. Use JSON for structured values.`,
  )
}

export function validateFileSpecificFields({
  fields,
  names,
}: {
  fields: Field[]
  names?: string[]
}): void {
  for (const name of names ?? []) {
    const field = fields.find((field) => 'name' in field && field.name === name)
    if (!field || !name || name.includes('.')) {
      throw new Error(
        `File metadata "${name}" must name a root field directly in the collection's fields array. Move it outside rows, tabs, and collapsibles.`,
      )
    }
    if (name === 'prefix') {
      throw new Error('File metadata "prefix" must stay shared across the document.')
    }
    validateMetadataField({ field, path: name })
  }
}
