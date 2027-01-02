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
