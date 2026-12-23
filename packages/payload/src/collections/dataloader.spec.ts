import type { PayloadRequest } from '../types/index.js'

import { describe, expect, it, vi } from 'vitest'

import { createDataloaderCacheKey, getDataLoader } from './dataloader.js'

const createKey = (docID: number | string, depth = 1) =>
  createDataloaderCacheKey({
    collectionSlug: 'posts',
    currentDepth: 0,
    depth,
    docID,
    draft: false,
    fallbackLocale: false,
    locale: 'en',
    overrideAccess: true,
    showHiddenFields: false,
    transactionID: 1,
  })

const createReq = (find: PayloadRequest['payload']['find']) =>
  ({
    payload: {
      collections: {},
      db: { defaultIDType: 'text' },
      find,
    },
    transactionID: 1,
  }) as unknown as PayloadRequest

describe('getDataLoader', () => {
  it('places docs at the index of their key when find returns them out of order', async () => {
    const ids = ['a', 'b', 'c', 'd']
    const keys = ids.map((id) => createKey(id))
    const find = vi.fn(async ({ where }) => {
      const requested = (where as { id: { in: string[] } }).id.in
      return {
        docs: [...requested].reverse().map((id) => ({ id })),
      }
    })
    const loader = getDataLoader(createReq(find as PayloadRequest['payload']['find']))

    const docs = await Promise.all(keys.map((key) => loader.load(key)))

    expect(find).toHaveBeenCalledTimes(1)
    expect(docs.map((doc) => doc.id)).toEqual(ids)
  })

  it('batches keys with the same find args together and keeps distinct depths apart', async () => {
    const find = vi.fn(async ({ depth, where }) => {
      const requested = (where as { id: { in: string[] } }).id.in
      return {
        docs: requested.map((id) => ({ depth, id })),
      }
    })
    const loader = getDataLoader(createReq(find as PayloadRequest['payload']['find']))
    const keys = [createKey('a', 1), createKey('b', 1), createKey('c', 2)]

    const docs = await Promise.all(keys.map((key) => loader.load(key)))

    expect(find).toHaveBeenCalledTimes(2)
    expect(docs.map((doc) => doc.id)).toEqual(['a', 'b', 'c'])
    expect(docs.map((doc) => doc.depth)).toEqual([1, 1, 2])
  })
})
