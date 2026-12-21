import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { Payload } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { describe, expect, it, vi } from 'vitest'

import { deleteUserPreferences } from './deleteUserPreferences.js'

const setup = ({ auth }: { auth: boolean }) => {
  const deleteMany = vi.fn().mockResolvedValue(undefined)
  // Only `db.deleteMany` is used by the function under test.
  const payload = { db: { deleteMany } } as unknown as Payload
  const collectionConfig = { slug: 'posts', auth } as unknown as SanitizedCollectionConfig
  const req = { payload } as unknown as PayloadRequest

  return { collectionConfig, deleteMany, payload, req }
}

describe('deleteUserPreferences', () => {
  it.each([{ auth: false }, { auth: true }])(
    'should not query preferences when no documents were deleted (auth: $auth)',
    async ({ auth }) => {
      const { collectionConfig, deleteMany, payload, req } = setup({ auth })

      await deleteUserPreferences({ collectionConfig, ids: [], payload, req })

      expect(deleteMany).not.toHaveBeenCalled()
    },
  )

  it('should delete the document preferences of deleted documents', async () => {
    const { collectionConfig, deleteMany, payload, req } = setup({ auth: false })

    await deleteUserPreferences({ collectionConfig, ids: ['a', 'b'], payload, req })

    expect(deleteMany).toHaveBeenCalledWith({
      collection: 'payload-preferences',
      req,
      where: { key: { in: ['collection-posts-a', 'collection-posts-b'] } },
    })
  })
})
