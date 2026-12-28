import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { categoriesSlug, postsSlug } from './shared.js'

test.suite(
  'Localized inverse joins',
  { config: './localized-group.config.ts', db: 'drizzle' },
  () => {
    test.for(['relatedPosts', 'arrayPosts'])(
      'should match the document ID when filtering through a localized group and %s',
      async (join, { payload }) => {
        const options = { depth: 0, locale: 'en', overrideAccess: true } as const
        const categoryData = { id: 'music', details: { label: 'Music' }, name: 'Music' }
        const category = await payload.create({
          ...options,
          collection: categoriesSlug,
          data: categoryData,
        })
        const post = await payload.create({
          ...options,
          collection: postsSlug,
          data: { array: [{ category: category.id }], category: category.id, title: 'Concert' },
        })

        const { docs } = await payload.find({
          ...options,
          collection: postsSlug,
          where: { [`category.details.${join}.title`]: { equals: 'Concert' } },
        })

        expect(docs.map((doc) => doc.id)).toEqual([post.id])
      },
    )
  },
)
