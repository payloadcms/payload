import type { Collection } from 'payload'

import type { DrizzleAdapter } from '../types.js'

const typeMap: Record<string, 'number' | 'text'> = {
  number: 'number',
  serial: 'number',
  text: 'text',
  uuid: 'text',
  uuidv7: 'text',
}

export const getCollectionIdType = ({
  adapter,
  collection,
}: {
  adapter: DrizzleAdapter
  collection: Collection
}): 'number' | 'text' | 'uuid' => {
  return collection.customIDType ?? typeMap[adapter.idType] ?? 'number'
}

/**
 * Query field descriptors only distinguish number vs string IDs.
 * Custom uuid IDs are stored and queried as strings on SQL adapters.
 */
export const getCollectionQueryIDFieldType = ({
  adapter,
  collection,
}: {
  adapter: DrizzleAdapter
  collection: Collection
}): 'number' | 'text' => {
  return getCollectionIdType({ adapter, collection }) === 'number' ? 'number' : 'text'
}
