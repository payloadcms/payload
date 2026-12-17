import type { DrizzleAdapter } from '../types.js'

import { maxGeneratedIdentifierLength } from './validateIdentifierLength.js'

export const buildIndexName = ({
  name,
  adapter,
  appendSuffix = true,
  isNameTaken = (candidate: string) =>
    adapter.indexes.has(candidate) || candidate in adapter.rawTables,
  number = 0,
}: {
  adapter: DrizzleAdapter
  appendSuffix?: boolean
  isNameTaken?: (candidate: string) => boolean
  name: string
  number?: number
}): string => {
  let indexName = `${name}${number ? `_${number}` : ''}${appendSuffix ? '_idx' : ''}`

  if (indexName.length > maxGeneratedIdentifierLength) {
    const suffix = `${number ? `_${number}` : ''}${appendSuffix ? '_idx' : ''}`
    indexName = `${name.slice(0, maxGeneratedIdentifierLength - suffix.length)}${suffix}`
  }

  if (!isNameTaken(indexName)) {
    adapter.indexes.add(indexName)
    return indexName
  }

  return buildIndexName({
    name,
    adapter,
    appendSuffix,
    isNameTaken,
    number: number + 1,
  })
}
