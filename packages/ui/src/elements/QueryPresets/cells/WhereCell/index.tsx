import type { DefaultCellComponentProps, Where } from 'payload'

import { toWords } from 'payload/shared'
import React from 'react'

const isNumericString = (val: string): boolean => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(val.trim())

const formatFilterValue = (val: unknown): string => {
  if (typeof val === 'number') {
    return String(val)
  }
  if (typeof val === 'string') {
    return isNumericString(val) ? val : toWords(val)
  }
  if (val === null || val === undefined) {
    return ''
  }
  if (typeof val === 'object') {
    const rel = val as { relationTo?: unknown; value?: unknown }
    if (typeof rel.relationTo === 'string' && 'value' in rel) {
      const relID =
        typeof rel.value === 'object' && rel.value !== null && 'id' in rel.value
          ? (rel.value as { id: unknown }).id
          : rel.value
      const formattedID =
        typeof relID === 'string' || typeof relID === 'number' ? String(relID) : formatFilterValue(relID)
      return formattedID ? `${rel.relationTo}: ${formattedID}` : rel.relationTo
    }
    try {
      return JSON.stringify(val)
    } catch {
      return String(val)
    }
  }
  return toWords(String(val))
}

/** @todo: improve this */
const transformWhereToNaturalLanguage = (where: Where): string => {
  if (where.or && where.or.length > 0 && where.or[0].and && where.or[0].and.length > 0) {
    const orQuery = where.or[0]
    const andQuery = orQuery?.and?.[0]

    if (!andQuery || typeof andQuery !== 'object') {
      return 'No where query'
    }

    const key = Object.keys(andQuery)[0]

    if (!key || !andQuery[key] || typeof andQuery[key] !== 'object') {
      return 'No where query'
    }

    const operator = Object.keys(andQuery[key])[0]
    const value = andQuery[key][operator]

    if (Array.isArray(value)) {
      return `${toWords(key)} ${operator} ${value.map(formatFilterValue).join(' or ')}`
    }

    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      (typeof value === 'object' && value !== null)
    ) {
      return `${toWords(key)} ${operator} ${formatFilterValue(value)}`
    }
  }

  return ''
}

export const QueryPresetsWhereCell: React.FC<DefaultCellComponentProps> = ({ cellData }) => {
  return <div>{cellData ? transformWhereToNaturalLanguage(cellData) : 'No where query'}</div>
}
