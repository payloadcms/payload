import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { postsSlug } from './shared.js'

// `count` runs a query with the same joins as `find`. A join only requires deduplicating base rows
// when it can match more than one joined row per base row. A to-one relationship join cannot, so
// the count must be correct without grouping by id; a hasMany join can, and a join across every
// locale can, so those must still be deduplicated. These assert the resulting totalDocs in each
// case.
test.suite('Count with joins', { config: './config.ts' }, () => {
  test('counts each document once through a to-one relationship join', async ({ payload }) => {
    const matching = await payload.create({
      collection: 'categories',
      data: { title: 'matching' },
      overrideAccess: true,
    })
    const other = await payload.create({
      collection: 'categories',
      data: { title: 'other' },
      overrideAccess: true,
    })

    for (const [title, category] of [
      ['A', matching.id],
      ['B', matching.id],
      ['C', other.id],
    ] as const) {
      await payload.create({
        collection: postsSlug,
        data: { category, title },
        overrideAccess: true,
      })
    }

    const { totalDocs } = await payload.count({
      collection: postsSlug,
      overrideAccess: true,
      where: { 'category.title': { equals: 'matching' } },
    })

    expect(totalDocs).toBe(2)
  })

  test('counts each document once when a hasMany relationship join matches several rows', async ({
    payload,
  }) => {
    const one = await payload.create({
      collection: 'categories',
      data: { title: 'one' },
      overrideAccess: true,
    })
    const two = await payload.create({
      collection: 'categories',
      data: { title: 'two' },
      overrideAccess: true,
    })

    // Post "A" links to both categories, so the `_rels` join matches two rows for it.
    await payload.create({
      collection: postsSlug,
      data: { categories: [one.id, two.id], title: 'A' },
      overrideAccess: true,
    })
    await payload.create({
      collection: postsSlug,
      data: { categories: [one.id], title: 'B' },
      overrideAccess: true,
    })

    const { totalDocs } = await payload.count({
      collection: postsSlug,
      overrideAccess: true,
      where: { categories: { in: [one.id, two.id] } },
    })

    // Both posts match; "A" must not be counted twice for matching through two rows.
    expect(totalDocs).toBe(2)
  })

  // Only SQL adapters join a separate `_locales` table, which matches a row per locale when
  // querying across all of them.
  test.options(
    'counts each document once when an all-locales join matches several locale rows',
    { db: 'drizzle' },
    async ({ payload }) => {
      const post = await payload.create({
        collection: postsSlug,
        data: { localized: 'match', title: 'A' },
        locale: 'en',
        overrideAccess: true,
      })

      // Give the same document a matching value in a second locale, adding another `_locales` row.
      await payload.update({
        id: post.id,
        collection: postsSlug,
        data: { localized: 'match' },
        locale: 'es',
        overrideAccess: true,
      })

      await payload.create({
        collection: postsSlug,
        data: { localized: 'nope', title: 'B' },
        locale: 'en',
        overrideAccess: true,
      })

      const { totalDocs } = await payload.count({
        collection: postsSlug,
        locale: 'all',
        overrideAccess: true,
        where: { localized: { equals: 'match' } },
      })

      // Only post "A" matches; it must not be counted twice for matching in two locales.
      expect(totalDocs).toBe(1)
    },
  )
})
