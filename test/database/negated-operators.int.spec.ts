import type { Payload, Where } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import type { Category, Post } from './payload-types.js'

import { isMongo } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { postsSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

type Row = 'matching' | 'other'

let payload: Payload

const createdIDs: {
  collection: 'aliases' | 'categories' | typeof postsSlug
  id: number | string
}[] = []

/**
 * Creates post "A" with a row matching the query and another row, post "B" with only the other
 * row, and post "C" with no rows.
 */
const createPosts = async (data: (rows: Row[]) => Partial<Post>): Promise<Post[]> => {
  const rowsByTitle: Record<string, Row[]> = { A: ['matching', 'other'], B: ['other'], C: [] }
  const posts: Post[] = []

  for (const [title, rows] of Object.entries(rowsByTitle)) {
    const post = await payload.create({
      collection: postsSlug,
      data: { ...data(rows), title },
      overrideAccess: true,
    })

    createdIDs.push({ id: post.id, collection: postsSlug })
    posts.push(post)
  }

  return posts
}

const createCategories = async (): Promise<Record<Row, Category['id']>> => {
  const categories = {} as Record<Row, Category['id']>

  for (const title of ['matching', 'other'] as const) {
    const category = await payload.create({
      collection: 'categories',
      data: { title },
      overrideAccess: true,
    })

    createdIDs.push({ id: category.id, collection: 'categories' })
    categories[title] = category.id
  }

  return categories
}

const findTitles = async ({ posts, where }: { posts: Post[]; where: Where }) => {
  const result = await payload.find({
    collection: postsSlug,
    depth: 0,
    overrideAccess: true,
    sort: 'title',
    where: { and: [{ id: { in: posts.map(({ id }) => id) } }, where] },
  })

  expect(result.totalDocs).toBe(result.docs.length)

  return result.docs.map(({ title }) => title)
}

// A negated operator on a field stored as many rows matches when no row matches, like MongoDB
// arrays. Matching when any one row differs would return almost every document.
describe('Negated operators on fields with many rows', () => {
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  afterEach(async () => {
    for (const { id, collection } of createdIDs.splice(0).reverse()) {
      await payload.delete({ id, collection, overrideAccess: true })
    }
  })

  it.each([
    { operator: 'not_equals', value: 'matching' },
    { operator: 'not_in', value: ['matching'] },
    { operator: 'not_like', value: 'matching' },
  ])('should match no array rows with $operator', async ({ operator, value }) => {
    const posts = await createPosts((rows) => ({ arrayWithIDs: rows.map((text) => ({ text })) }))

    await expect(
      findTitles({ posts, where: { 'arrayWithIDs.text': { [operator]: value } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  it('should match no array rows that contain each word of a not_like value', async () => {
    const posts = await createPosts((rows) => ({
      arrayWithIDs: rows.map((row) => ({ text: `${row} text` })),
    }))

    await expect(
      findTitles({ posts, where: { 'arrayWithIDs.text': { not_like: 'matching' } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  it('should match no null array rows with not_in null', async () => {
    const posts = await createPosts((rows) => ({
      arrayWithIDs: rows.map((row) => ({ text: row === 'matching' ? null : row })),
    }))

    await expect(
      findTitles({ posts, where: { 'arrayWithIDs.text': { not_in: [null] } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  it('should not count a missing nested array row as null', async () => {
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

      createdIDs.push({ id: alias.id, collection: 'aliases' })
      titlesByID[alias.id] = title
    }

    const result = await payload.find({
      collection: 'aliases',
      overrideAccess: true,
      where: {
        and: [
          { id: { in: Object.keys(titlesByID) } },
          {
            'thisIsALongFieldNameThatCanCauseAPostgresErrorEvenThoughWeSetAShorterDBName.nestedArray.text':
              { not_in: [null] },
          },
        ],
      },
    })

    expect(result.docs.map(({ id }) => titlesByID[id]).sort()).toEqual(['B', 'C', 'D'])
  })

  it('should match no localized array rows', async () => {
    const posts = await createPosts((rows) => ({
      arrayWithIDsLocalized: rows.map((text) => ({ text })),
    }))

    await expect(
      findTitles({ posts, where: { 'arrayWithIDsLocalized.text': { not_in: ['matching'] } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  it('should match no block rows', async () => {
    const posts = await createPosts((rows) => ({
      blocksWithIDs: rows.map((text) => ({ blockType: 'block-first' as const, text })),
    }))

    await expect(
      findTitles({ posts, where: { 'blocksWithIDs.text': { not_equals: 'matching' } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  it.each([
    { operator: 'not_equals', value: 1 },
    { operator: 'not_in', value: [1] },
  ])('should match no hasMany number values with $operator', async ({ operator, value }) => {
    const posts = await createPosts((rows) => ({
      numbersHasMany: rows.map((row) => (row === 'matching' ? 1 : 2)),
    }))

    await expect(
      findTitles({ posts, where: { numbersHasMany: { [operator]: value } } }),
    ).resolves.toEqual(['B', 'C'])
  })

  it.each(['not_equals', 'not_in'])(
    'should match no hasMany relationship values with %s',
    async (operator) => {
      const categories = await createCategories()
      const posts = await createPosts((rows) => ({
        categories: rows.map((row) => categories[row]),
      }))

      await expect(
        findTitles({
          posts,
          where: {
            categories: {
              [operator]: operator === 'not_in' ? [categories.matching] : categories.matching,
            },
          },
        }),
      ).resolves.toEqual(['B', 'C'])
    },
  )

  it('should match no polymorphic hasMany relationship values', async () => {
    const categories = await createCategories()
    const posts = await createPosts((rows) => ({
      polymorphicRelations: rows.map((row) => ({
        relationTo: 'categories' as const,
        value: categories[row],
      })),
    }))

    await expect(
      findTitles({
        posts,
        where: { 'polymorphicRelations.value': { not_in: [categories.matching] } },
      }),
    ).resolves.toEqual(['B', 'C'])
  })

  it('should compare a negated operator independently of a positive one on the same array', async () => {
    const posts = await createPosts((rows) => ({ arrayWithIDs: rows.map((text) => ({ text })) }))

    await expect(
      findTitles({
        posts,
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
  it.skipIf(isMongo)('should keep matching any row with a value for not_equals null', async () => {
    const posts = await createPosts((rows) => ({ arrayWithIDs: rows.map((text) => ({ text })) }))

    await expect(
      findTitles({ posts, where: { 'arrayWithIDs.text': { not_equals: null } } }),
    ).resolves.toEqual(['A', 'B'])
  })

  // A dot-notation query into related documents matches when any one of them matches. That
  // includes `categories.id`, which MongoDB also resolves through the related collection.
  it.each(['title', 'id'] as const)(
    'should keep matching any related document through a hasMany relationship by %s',
    async (relatedField) => {
      const categories = await createCategories()
      const posts = await createPosts((rows) => ({
        categories: rows.map((row) => categories[row]),
      }))

      await expect(
        findTitles({
          posts,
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
