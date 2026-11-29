import type { PayloadRequest } from '../types/index.js'

import { describe, expect, it, vi } from 'vitest'

import { documentMatchingWhereExists } from './documentMatchingWhereExists.js'

// Minimal mock: only `find` and the collection config are read
const createReq = (find: ReturnType<typeof vi.fn>) =>
  ({
    payload: { collections: { posts: { config: {} } }, find },
    query: {},
  }) as unknown as PayloadRequest

describe('documentMatchingWhereExists', () => {
  it('should match a value held only by the main row when drafts are enabled', async () => {
    const find = vi.fn(async ({ draft }: { draft: boolean }) => ({
      docs: draft ? [] : [{ id: 1 }],
    }))

    const exists = await documentMatchingWhereExists({
      collection: 'posts',
      draftsEnabled: true,
      req: createReq(find),
      where: { slug: { equals: 'post-1' } },
    })

    expect(exists).toBe(true)
  })

  it('should only read the main collection when drafts are not enabled', async () => {
    const find = vi.fn(async () => ({ docs: [] }))

    const exists = await documentMatchingWhereExists({
      collection: 'posts',
      req: createReq(find),
      where: { slug: { equals: 'post-1' } },
    })

    expect(exists).toBe(false)
    expect(find).toHaveBeenCalledTimes(1)
  })
})
