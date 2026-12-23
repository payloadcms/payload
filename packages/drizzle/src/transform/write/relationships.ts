import type { RelationshipField, UploadField } from 'payload'

import { valueIsValueWithRelation } from 'payload/shared'

import type { RelationshipToAppend, RelationshipToDelete } from './types.js'

type Args = {
  baseRow: { locale?: string; path: string }
  data: unknown
  field: RelationshipField | UploadField
  relationships: Record<string, unknown>[]
  relationshipsToAppend: RelationshipToAppend[]
  relationshipsToDelete: RelationshipToDelete[]
}

export const transformRelationship = ({
  baseRow,
  data,
  field,
  relationships,
  relationshipsToAppend,
  relationshipsToDelete,
}: Args) => {
  if (data === null || (Array.isArray(data) && data.length === 0)) {
    relationshipsToDelete.push(baseRow)
    return
  }

  // A single update can append in one locale and remove or replace in another.
  if (field.hasMany && data && typeof data === 'object') {
    if ('$push' in data) {
      const items = Array.isArray(data.$push) ? data.$push : [data.$push]

      for (const item of items) {
        if (typeof field.relationTo === 'string') {
          relationshipsToAppend.push({ ...baseRow, relationTo: field.relationTo, value: item })
        } else if (valueIsValueWithRelation(item)) {
          relationshipsToAppend.push({ ...baseRow, relationTo: item.relationTo, value: item.value })
        }
      }
      return
    }

    if ('$remove' in data) {
      const items = Array.isArray(data.$remove) ? data.$remove : [data.$remove]
      const relationTo = typeof field.relationTo === 'string' ? field.relationTo : undefined

      for (const itemToRemove of items) {
        relationshipsToDelete.push({ ...baseRow, itemToRemove, relationTo })
      }
      return
    }
  }

  const relations = Array.isArray(data) ? data : [data]

  relations.forEach((relation, i) => {
    if (relation) {
      const relationRow: Record<string, unknown> = { ...baseRow }
      if ('hasMany' in field && field.hasMany) {
        relationRow.order = i + 1
      }

      if (Array.isArray(field.relationTo) && valueIsValueWithRelation(relation)) {
        relationRow[`${relation.relationTo}ID`] = relation.value
        relationships.push(relationRow)
      } else if (typeof field.relationTo === 'string') {
        relationRow[`${field.relationTo}ID`] = relation
        if (relation) {
          relationships.push(relationRow)
        }
      }
    }
  })
}
