import type { Payload, Where } from 'payload'

import { expect } from 'vitest'

import type { Category, Post } from './payload-types.js'

import { test } from '../__helpers/int/vitest.js'
import { postsSlug } from './shared.js'

type Row = 'matching' | 'other'

/**
 * Creates post "A" with a row matching the query and another row, post "B" with only the other
 * row, and post "C" with no rows.
 */
const createPosts = async ({
  data,
  payload,
}: {
  data: (rows: Row[]) => Partial<Post>
  payload: Payload
}): Promise<Post[]> => {
  const rowsByTitle: Record<string, Row[]> = { A: ['matching', 'other'], B: ['other'], C: [] }
  const posts: Post[] = []

  for (const [title, rows] of Object.entries(rowsByTitle)) {
    posts.push(
      await payload.create({
        collection: postsSlug,
        data: { ...data(rows), title },
        overrideAccess: true,
      }),
    )
  }

  return posts
}

const createCategories = async ({
  payload,
}: {
  payload: Payload
}): Promise<Record<Row, Category['id']>> => {
  const categories = {} as Record<Row, Category['id']>

  for (const title of ['matching', 'other'] as const) {
    const category = await payload.create({
      collection: 'categories',
      data: { title },
      overrideAccess: true,
    })

    categories[title] = category.id
  }

  return categories
}

const findTitles = async ({ payload, where }: { payload: Payload; where: Where }) => {
  const result = await payload.find({
    collection: postsSlug,
    depth: 0,
    overrideAccess: true,
    sort: 'title',
    where,
  })

  expect(result.totalDocs).toBe(result.docs.length)

  return result.docs.map(({ title }) => title)
}

// A negated operator on a field stored as many rows matches when no row matches, like MongoDB
// arrays. Matching when any one row differs would return almost every document.
test.suite('Negated operators on fields with many rows', { config: './config.ts' }, () => {
  test.for([
    { operator: 'not_equals', value: 'matching' },
    { operator: 'not_in', value: ['matching'] },
    { operator: 'not_like', value: 'matching' },
  ])('should match no array rows with $operator', async ({ operator, value }, { payload }) => {
    await createPosts({
      data: (rows) => ({ arrayWithIDs: rows.map((text) => ({ text })) }),
      payload,
    })

    await expect(
      findTitles({ payload, where: { 'arrayWithIDs.text': { [operator]: value } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  test('should match no array rows that contain each word of a not_like value', async ({
    payload,
  }) => {
    await createPosts({
      data: (rows) => ({ arrayWithIDs: rows.map((row) => ({ text: `${row} text` })) }),
      payload,
    })

    await expect(
      findTitles({ payload, where: { 'arrayWithIDs.text': { not_like: 'matching' } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  test('should match no null array rows with not_in null', async ({ payload }) => {
    await createPosts({
      data: (rows) => ({
        arrayWithIDs: rows.map((row) => ({ text: row === 'matching' ? null : row })),
      }),
      payload,
    })

    await expect(
      findTitles({ payload, where: { 'arrayWithIDs.text': { not_in: [null] } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  test('should not count a missing nested array row as null', async ({ payload }) => {
    const rowsByTitle: Record<string, (null | string)[][]> = {
      A: [[null, 'other']],
      B: [['other']],
      C: [[]],
      D: [],
    }
    const titlesByID: Record<string, string> = {}

    for (const [title, outerRows] of Object.entries(rowsByTitle)) {
      const alias = await payload.create({
        collection: 'aliases',
        data: {
          thisIsALongFieldNameThatCanCauseAPostgresErrorEvenThoughWeSetAShorterDBName:
            outerRows.map((texts) => ({ nestedArray: texts.map((text) => ({ text })) })),
        },
        overrideAccess: true,
      })

      titlesByID[alias.id] = title
    }

    const result = await payload.find({
      collection: 'aliases',
      overrideAccess: true,
      where: {
        'thisIsALongFieldNameThatCanCauseAPostgresErrorEvenThoughWeSetAShorterDBName.nestedArray.text':
          { not_in: [null] },
      },
    })

    expect(result.docs.map(({ id }) => titlesByID[id]).sort()).toEqual(['B', 'C', 'D'])
  })

  test('should match no localized array rows', async ({ payload }) => {
    await createPosts({
      data: (rows) => ({ arrayWithIDsLocalized: rows.map((text) => ({ text })) }),
      payload,
    })

    await expect(
      findTitles({ payload, where: { 'arrayWithIDsLocalized.text': { not_in: ['matching'] } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  test('should match no block rows', async ({ payload }) => {
    await createPosts({
      data: (rows) => ({
        blocksWithIDs: rows.map((text) => ({ blockType: 'block-first' as const, text })),
      }),
      payload,
    })

    await expect(
      findTitles({ payload, where: { 'blocksWithIDs.text': { not_equals: 'matching' } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  test.for([
    { operator: 'not_equals', value: 1 },
    { operator: 'not_in', value: [1] },
  ])(
    'should match no hasMany number values with $operator',
    async ({ operator, value }, { payload }) => {
      await createPosts({
        data: (rows) => ({ numbersHasMany: rows.map((row) => (row === 'matching' ? 1 : 2)) }),
        payload,
      })

      await expect(
        findTitles({ payload, where: { numbersHasMany: { [operator]: value } } }),
      ).resolves.toEqual(['B', 'C'])
    },
  )

  test.for(['not_equals', 'not_in'])(
    'should match no hasMany relationship values with %s',
    async (operator, { payload }) => {
      const categories = await createCategories({ payload })

      await createPosts({
        data: (rows) => ({ categories: rows.map((row) => categories[row]) }),
        payload,
      })

      await expect(
        findTitles({
          payload,
          where: {
            categories: {
              [operator]: operator === 'not_in' ? [categories.matching] : categories.matching,
            },
          },
        }),
      ).resolves.toEqual(['B', 'C'])
    },
  )

  test('should match no polymorphic hasMany relationship values', async ({ payload }) => {
    const categories = await createCategories({ payload })

    await createPosts({
      data: (rows) => ({
        polymorphicRelations: rows.map((row) => ({
          relationTo: 'categories' as const,
          value: categories[row],
        })),
      }),
      payload,
    })

    await expect(
      findTitles({
        payload,
        where: { 'polymorphicRelations.value': { not_in: [categories.matching] } },
      }),
    ).resolves.toEqual(['B', 'C'])
  })

  test('should compare a negated operator independently of a positive one on the same array', async ({
    payload,
  }) => {
    await createPosts({
      data: (rows) => ({ arrayWithIDs: rows.map((text) => ({ text })) }),
      payload,
    })

    await expect(
      findTitles({
        payload,
        where: {
          and: [
            { 'arrayWithIDs.text': { equals: 'other' } },
            { 'arrayWithIDs.text': { not_equals: 'matching' } },
          ],
        },
      }),
    ).resolves.toEqual(['B'])
  })

  // SQL adapters keep matching documents where some row has a value. MongoDB also matches
  // documents without rows.
  test.options(
    'should keep matching any row with a value for not_equals null',
    { db: 'drizzle' },
    async ({ payload }) => {
      await createPosts({
        data: (rows) => ({ arrayWithIDs: rows.map((text) => ({ text })) }),
        payload,
      })

      await expect(
        findTitles({ payload, where: { 'arrayWithIDs.text': { not_equals: null } } }),
      ).resolves.toEqual(['A', 'B'])
    },
  )

  // A dot-notation query into related documents matches when any one of them matches. That
  // includes `categories.id`, which MongoDB also resolves through the related collection. Nested
  // `not_equals` queries on the relationship match when none of them does.
  test.for(['title', 'id'] as const)(
    'should keep matching any related document through a hasMany relationship by %s',
    async (relatedField, { payload }) => {
      const categories = await createCategories({ payload })

      await createPosts({
        data: (rows) => ({ categories: rows.map((row) => categories[row]) }),
        payload,
      })

      await expect(
        findTitles({
          payload,
          where: {
            [`categories.${relatedField}`]: {
              not_equals: relatedField === 'id' ? categories.matching : 'matching',
            },
          },
        }),
      ).resolves.toEqual(expect.arrayContaining(['A', 'B']))
    },
  )
})
