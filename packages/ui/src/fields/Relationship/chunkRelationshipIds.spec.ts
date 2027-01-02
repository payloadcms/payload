import { describe, expect, it } from 'vitest'

import { chunkRelationshipIds, relationshipIdsChunkSize } from './chunkRelationshipIds.js'

describe('chunkRelationshipIds', () => {
  it('returns no chunks for an empty id list', () => {
    expect(chunkRelationshipIds({ ids: [] })).toEqual([])
  })

  it('keeps a short id list in a single chunk', () => {
    expect(chunkRelationshipIds({ ids: [1, 2, 3] })).toEqual([[1, 2, 3]])
  })

  it('splits ids so no chunk exceeds the chunk size', () => {
    const ids = Array.from({ length: 1500 }, (_, index) => index + 1)
    const chunks = chunkRelationshipIds({ ids })

    expect(chunks).toHaveLength(6)
    expect(chunks.every((chunk) => chunk.length <= relationshipIdsChunkSize)).toBe(true)
    expect(chunks.flat()).toEqual(ids)
  })

  it('preserves order across chunk boundaries', () => {
    expect(chunkRelationshipIds({ chunkSize: 2, ids: ['a', 'b', 'c', 'd', 'e'] })).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e'],
    ])
  })
})
