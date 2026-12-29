import type { Payload } from 'payload'

type QueryIDType = 'number' | 'text' | 'uuid'

/**
 * Maps an adapter-wide `text`, `number`, or `bigint` `idType` to the custom ID type that is
 * queried the same way. Returns `undefined` for ObjectId and UUID defaults.
 */
export const getAdapterCustomIDType = (payload: Payload): 'number' | 'text' | undefined => {
  switch (payload.db?.idType) {
    case 'bigint':
    case 'number':
      return 'number'
    case 'text':
      return 'text'
    default:
      return undefined
  }
}

/**
 * Returns the ID type used to query a collection. Returns `undefined` when the collection uses
 * the adapter default ObjectId or UUID.
 */
export const getQueryIDType = ({
  collectionSlug,
  payload,
}: {
  collectionSlug: string
  payload: Payload
}): QueryIDType | undefined =>
  payload.collections[collectionSlug]?.customIDType ?? getAdapterCustomIDType(payload)
