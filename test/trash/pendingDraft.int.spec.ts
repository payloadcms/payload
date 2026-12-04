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
})
