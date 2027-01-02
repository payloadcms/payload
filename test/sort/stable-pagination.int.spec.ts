import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nonUniqueSortSlug } from './collections/NonUniqueSort/index.js'

test.suite('Sort stable pagination', { config: './config.ts', resetBetweenTests: false }, () => {
  test('should page through documents that share order and createdAt', async ({ payload }) => {
    const createdAt = '2026-01-01T00:00:00.000Z'
    const titles = Array.from({ length: 100 }, (_, index) => `Shared ${index}`)

    try {
      for (const title of titles) {
        await payload.create({
          collection: nonUniqueSortSlug,
          data: { createdAt, order: 1000, title },
          overrideAccess: true,
        })
      }

      const found: string[] = []

      for (let page = 1; page <= 10; page++) {
        const { docs } = await payload.find({
          collection: nonUniqueSortSlug,
          limit: 10,
          overrideAccess: true,
          page,
          sort: 'order',
          where: {
            title: {
              contains: 'Shared ',
            },
          },
        })

        found.push(...docs.map((doc) => doc.title ?? ''))
      }

      expect(found).toHaveLength(100)
      expect(new Set(found).size).toBe(100)
    } finally {
      await payload.delete({
        collection: nonUniqueSortSlug,
        overrideAccess: true,
        where: {
          title: {
            contains: 'Shared ',
          },
        },
      })
    }
  })

  test('should keep findDistinct order when sorting by createdAt', async ({ payload }) => {
    const ascending = await payload.findDistinct({
      collection: nonUniqueSortSlug,
      field: 'title',
      overrideAccess: true,
      sort: 'createdAt',
    })
    const descending = await payload.findDistinct({
      collection: nonUniqueSortSlug,
      field: 'title',
      overrideAccess: true,
      sort: '-createdAt',
    })

    expect(ascending.values.map((value) => value.title)).toEqual([
      'Post 0',
      'Post 1',
      'Post 2',
      'Post 3',
      'Post 4',
      'Post 5',
      'Post 6',
      'Post 7',
      'Post 8',
      'Post 9',
    ])
    expect(descending.values.map((value) => value.title)).toEqual([
      'Post 9',
      'Post 8',
      'Post 7',
      'Post 6',
      'Post 5',
      'Post 4',
      'Post 3',
      'Post 2',
      'Post 1',
      'Post 0',
    ])
  })
})
