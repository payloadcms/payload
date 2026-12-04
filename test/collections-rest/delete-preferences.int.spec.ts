import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { postsSlug } from './config.js'

test.suite('Collections REST - delete without matches', { config: './config.ts' }, () => {
  test('should not clean up preferences when a delete matches no documents', async ({
    payload,
  }) => {
    const deleteManySpy = vi.spyOn(payload.db, 'deleteMany')

    try {
      const result = await payload.delete({
        collection: postsSlug,
        overrideAccess: true,
        where: { title: { equals: 'no document has this title' } },
      })

      expect(result.docs).toHaveLength(0)
      expect(
        deleteManySpy.mock.calls.filter(([args]) => args.collection === 'payload-preferences'),
      ).toHaveLength(0)
    } finally {
      deleteManySpy.mockRestore()
    }
  })
})
