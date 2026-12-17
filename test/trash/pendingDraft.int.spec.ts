import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { postsSlug } from './collections/Posts/index.js'

test.suite('trash: published document with a pending draft', { config: './config.ts' }, () => {
  test('should move it to the trash and back, by id and in bulk', async ({ payload }) => {
    const doc = await payload.create({
      collection: postsSlug,
      data: { _status: 'published', title: 'published title' },
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: postsSlug,
      data: { title: 'pending draft title' },
      draft: true,
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: postsSlug,
      data: { deletedAt: new Date().toISOString() },
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: postsSlug,
      data: { deletedAt: null },
      overrideAccess: true,
      trash: true,
    })

    const bulk = await payload.update({
      collection: postsSlug,
      data: { deletedAt: new Date().toISOString() },
      overrideAccess: true,
      where: { id: { equals: doc.id } },
    })

    expect(bulk.errors).toEqual([])

    await payload.delete({
      id: doc.id,
      collection: postsSlug,
      overrideAccess: true,
      trash: true,
    })
  })

  test('should still refuse an update of a live document that only sends deletedAt: null', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: postsSlug,
      data: { _status: 'published', title: 'live published title' },
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: postsSlug,
      data: { title: 'live pending draft title' },
      draft: true,
      overrideAccess: true,
    })

    await expect(
      payload.update({
        id: doc.id,
        collection: postsSlug,
        data: { deletedAt: null, title: 'changed by code' },
        overrideAccess: true,
      }),
    ).rejects.toThrow('has a draft that is not published yet')

    await payload.delete({ id: doc.id, collection: postsSlug, overrideAccess: true })
  })
})
