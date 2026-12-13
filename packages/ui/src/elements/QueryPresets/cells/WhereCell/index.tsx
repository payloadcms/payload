import type { DefaultCellComponentProps, Where } from 'payload'

import { toWords } from 'payload/shared'
import React from 'react'

const formatFilterValue = (val: unknown): string => {
  if (typeof val === 'number') {
    return String(val)
  }
  if (typeof val === 'string') {
    return toWords(val)
  }
  if (val === null || val === undefined) {
    return ''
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

    if (typeof value === 'string') {
      return `${toWords(key)} ${operator} ${toWords(value)}`
    } else if (typeof value === 'number') {
      return `${toWords(key)} ${operator} ${String(value)}`
    } else if (typeof value === 'boolean') {
      return `${toWords(key)} ${operator} ${toWords(String(value))}`
    } else if (Array.isArray(value)) {
      return `${toWords(key)} ${operator} ${value.map(formatFilterValue).join(' or ')}`
    }
  }

  return ''
}

export const QueryPresetsWhereCell: React.FC<DefaultCellComponentProps> = ({ cellData }) => {
  return <div>{cellData ? transformWhereToNaturalLanguage(cellData) : 'No where query'}</div>
}
