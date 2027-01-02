import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { accessJoinArticlesSlug, accessJoinNotesSlug, accessJoinParentsSlug } from './shared.js'

test.suite('Polymorphic join pagination', { config: './config.ts', db: 'mongo' }, () => {
  test('should return each document once when multiple pages share a sort value', async ({
    payload,
  }) => {
    const { parentID } = await createJoinedDocuments({ payload })

    const notes = await createChildren({
      collection: accessJoinNotesSlug,
      parentID,
      payload,
      titles: Array<string>(24).fill('Accessibility'),
    })

    const articles = await createChildren({
      collection: accessJoinArticlesSlug,
      parentID,
      payload,
      titles: Array<string>(24).fill('Accessibility'),
    })

    const documents = []

    for (let page = 1; page <= 5; page++) {
      const children = await findJoinedPage({ count: true, limit: 10, page, parentID, payload })

      documents.push(
        ...(children?.docs ?? []).map(({ relationTo, value }) => ({ relationTo, value })),
      )
    }

    const aggregations = (payload.db as unknown as MongooseAdapter).useJoinAggregations
    expect(!aggregations || String(notes.at(-1)?.value) < String(articles[0]?.value)).toBe(true)
    expect(referenceIdentities(documents, aggregations)).toEqual(
      referenceIdentities([...articles, ...notes], aggregations),
    )
  })

  test('should sort using a value field without replacing polymorphic IDs', async ({ payload }) => {
    const { parentID } = await createJoinedDocuments({ payload })
    const ranked = []

    for (const [collection, value] of [
      [accessJoinArticlesSlug, 2],
      [accessJoinNotesSlug, 9],
      [accessJoinArticlesSlug, 5],
    ] as const) {
      const child = await payload.create({
        collection,
        data: { _joinSort0: value, parent: parentID, title: 'Same title', value },
        depth: 0,
        overrideAccess: true,
      })
      ranked.push({ relationTo: collection, value: child.id })
    }

    const parent = await payload.findByID({
      collection: accessJoinParentsSlug,
      id: parentID,
      depth: 0,
      overrideAccess: true,
      joins: { children: { sort: ['title', '-value'] } },
    })

    expect(parent.children?.docs).toEqual([ranked[1], ranked[2], ranked[0]])

    const sortedByAliasName = await payload.findByID({
      collection: accessJoinParentsSlug,
      id: parentID,
      depth: 0,
      overrideAccess: true,
      joins: { children: { sort: ['-_joinSort0', 'title'] } },
    })

    expect(sortedByAliasName.children?.docs).toEqual([ranked[1], ranked[2], ranked[0]])
  })

  for (const direction of ['tags', '-tags'] as const) {
    test(`should paginate array-valued secondary sorts and preserve native order with aggregations (${direction})`, async ({
      payload,
    }) => {
      const { parentID } = await createJoinedDocuments({ payload })
      const collections = [accessJoinArticlesSlug, accessJoinNotesSlug] as const
      const cases = [
        ['unavailable', 'allowed-marker'],
        ['not-permitted', 'available'],
        ['not-permitted'],
        ['allowed-marker', 'unavailable'],
        [],
        undefined,
      ] as const
      for (const tags of cases) {
        await payload.create({
          collection: collections[0],
          data: { parent: parentID, tags: tags ? [...tags] : undefined, title: 'Same title' },
          depth: 0,
          overrideAccess: true,
        })
      }

      const sort = ['title', direction, 'id']
      const direct = await payload.find({
        collection: collections[0],
        depth: 0,
        limit: 0,
        overrideAccess: true,
        pagination: false,
        sort,
        where: { parent: { equals: parentID } },
      })

      const ids = direct.docs.map(({ id }) => ({ relationTo: collections[0], value: id }))
      const documents = []
      for (let page = 1; page <= cases.length; page++) {
        const parent = await payload.findByID({
          collection: accessJoinParentsSlug,
          depth: 0,
          id: parentID,
          joins: { children: { count: true, limit: 1, page, sort } },
          overrideAccess: true,
        })
        documents.push(...(parent.children?.docs ?? []))
        expect(parent.children?.totalDocs).toBe(cases.length)
        expect(parent.children?.hasNextPage).toBe(page < cases.length)
      }

      // The aggregation pipeline preserves MongoDB's BSON sort semantics.
      // The compatibility fallback uses JavaScript comparisons, including a
      // different treatment of empty arrays and null/missing values.
      const aggregations = (payload.db as unknown as MongooseAdapter).useJoinAggregations
      expect(referenceIdentities(documents, aggregations)).toEqual(
        referenceIdentities(ids, aggregations),
      )
    })
  }

  test('should paginate mixed array sort keys across both targets and preserve native order with aggregations', async ({
    payload,
  }) => {
    const { parentID } = await createJoinedDocuments({ payload })
    const cases = [
      [accessJoinArticlesSlug, ['unavailable', 'allowed-marker']],
      [accessJoinNotesSlug, ['not-permitted', 'available']],
      [accessJoinArticlesSlug, ['not-permitted']],
      [accessJoinNotesSlug, ['allowed-marker', 'unavailable']],
      [accessJoinArticlesSlug, []],
      [accessJoinNotesSlug, undefined],
      [accessJoinArticlesSlug, ['available']],
      [accessJoinNotesSlug, ['available', 'not-permitted']],
      [accessJoinNotesSlug, null],
      [accessJoinArticlesSlug, undefined],
    ] as const

    const adapter = payload.db as unknown as MongooseAdapter
    const references = []
    for (const [collection, tags] of cases) {
      const child = await payload.create({
        collection,
        data: { parent: parentID, tags: tags ? [...tags] : undefined, title: 'Same title' },
        depth: 0,
        overrideAccess: true,
      })
      references.push({ relationTo: collection, value: child.id })
      // Distinguish an empty array from an absent or null field in stored
      // documents even if Payload defaults the omitted select to an array.
      const model = adapter.collections[collection]!
      if (tags === undefined) {
        await model.updateOne({ _id: child.id }, { $unset: { tags: 1 } })
      } else if (tags === null) {
        await model.updateOne({ _id: child.id }, { $set: { tags: null } })
      }
    }

    const articles = adapter.collections[accessJoinArticlesSlug]!
    const notes = adapter.collections[accessJoinNotesSlug]!
    const match = { $match: { $expr: { $eq: [{ $toString: '$parent' }, String(parentID)] } } }

    for (const order of [1, -1] as const) {
      const documents = []
      const sort = ['title', order === 1 ? 'tags' : '-tags']
      for (let page = 1; page <= cases.length / 2; page++) {
        const parent = await payload.findByID({
          collection: accessJoinParentsSlug,
          depth: 0,
          id: parentID,
          joins: { children: { count: true, limit: 2, page, sort } },
          overrideAccess: true,
        })
        documents.push(...(parent.children?.docs ?? []))
        expect(parent.children?.totalDocs).toBe(cases.length)
        expect(parent.children?.hasNextPage).toBe(page < cases.length / 2)
      }

      let expected = references
      if (adapter.useJoinAggregations) {
        // A single native MongoDB document sort after a union is the independent
        // reference for the two bounded lookups and their in-memory merge.
        expected = await articles.aggregate([
          match,
          { $set: { relationTo: { $literal: accessJoinArticlesSlug } } },
          {
            $unionWith: {
              coll: notes.collection.name,
              pipeline: [match, { $set: { relationTo: { $literal: accessJoinNotesSlug } } }],
            },
          },
          { $sort: { title: 1, tags: order, relationTo: 1, _id: 1 } },
          { $project: { _id: 0, relationTo: 1, value: { $toString: '$_id' } } },
        ])
      }
      expect(referenceIdentities(documents, adapter.useJoinAggregations)).toEqual(
        referenceIdentities(expected, adapter.useJoinAggregations),
      )
    }
  })

  for (const useJoinAggregations of [true, false]) {
    for (const count of [true, false]) {
      test.describe(`aggregations=${useJoinAggregations}, count=${count}`, () => {
        let originalUseJoinAggregations: boolean

        test.beforeEach(({ payload }) => {
          const adapter = payload.db as unknown as MongooseAdapter

          originalUseJoinAggregations = adapter.useJoinAggregations
          adapter.useJoinAggregations = useJoinAggregations
        })

        test.afterEach(({ payload }) => {
          const adapter = payload.db as unknown as MongooseAdapter

          adapter.useJoinAggregations = originalUseJoinAggregations
        })

        test('should detect another page when only one target has results', async ({ payload }) => {
          const { parentID, articles } = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Community', 'Events'],
          })
          const children = await findJoinedPage({ payload, parentID, page: 1, limit: 2, count })

          expect(children).toMatchObject({
            docs: [articles[0], articles[1]],
            hasNextPage: true,
          })
          expect(children?.totalDocs).toBe(count ? 3 : undefined)
        })

        test('should stop on an exactly full final mixed page', async ({ payload }) => {
          const { parentID, articles, notes } = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Events'],
            notes: ['Community', 'Governance'],
          })
          const children = await findJoinedPage({ payload, parentID, page: 2, limit: 2, count })

          expect(children).toMatchObject({
            docs: [articles[1], notes[1]],
            hasNextPage: false,
          })
          expect(children?.totalDocs).toBe(count ? 4 : undefined)
        })

        test('should detect another page after a mixed second page', async ({ payload }) => {
          const { parentID, articles, notes } = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Events', 'Membership'],
            notes: ['Community', 'Governance'],
          })
          const children = await findJoinedPage({ payload, parentID, page: 2, limit: 2, count })

          expect(children).toMatchObject({
            docs: [articles[1], notes[1]],
            hasNextPage: true,
          })
          expect(children?.totalDocs).toBe(count ? 5 : undefined)
        })

        test('should report counts and next pages separately for each parent', async ({
          payload,
        }) => {
          const smaller = await createJoinedDocuments({ payload, notes: ['Membership'] })
          const larger = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Events'],
            notes: ['Community'],
          })
          const empty = await createJoinedDocuments({ payload })

          const { docs } = await payload.find({
            collection: accessJoinParentsSlug,
            depth: 0,
            joins: { children: { count, limit: 2, sort: 'title' } },
            overrideAccess: true,
            where: { id: { in: [smaller.parentID, larger.parentID, empty.parentID] } },
          })

          const smallerChildren = docs.find(({ id }) => id === smaller.parentID)?.children
          const largerChildren = docs.find(({ id }) => id === larger.parentID)?.children
          const emptyChildren = docs.find(({ id }) => id === empty.parentID)?.children

          expect(smallerChildren).toMatchObject({
            docs: smaller.notes,
            hasNextPage: false,
          })
          expect(smallerChildren?.totalDocs).toBe(count ? 1 : undefined)
          expect(largerChildren).toMatchObject({
            docs: [larger.articles[0], larger.notes[0]],
            hasNextPage: true,
          })
          expect(largerChildren?.totalDocs).toBe(count ? 3 : undefined)
          expect(emptyChildren).toMatchObject({ docs: [], hasNextPage: false })
          expect(emptyChildren?.totalDocs).toBe(count ? 0 : undefined)
        })

        test('should return an empty page past the mixed results', async ({ payload }) => {
          const { parentID } = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Events'],
            notes: ['Community'],
          })
          const children = await findJoinedPage({ payload, parentID, page: 3, limit: 2, count })

          expect(children).toMatchObject({
            docs: [],
            hasNextPage: false,
          })
          expect(children?.totalDocs).toBe(count ? 3 : undefined)
        })

        test('should return empty results without another page', async ({ payload }) => {
          const { parentID } = await createJoinedDocuments({
            payload,
          })
          const children = await findJoinedPage({ payload, parentID, page: 1, limit: 2, count })

          expect(children).toMatchObject({
            docs: [],
            hasNextPage: false,
          })
          expect(children?.totalDocs).toBe(count ? 0 : undefined)
        })

        test('should return all mixed results with an unlimited join', async ({ payload }) => {
          const { parentID, articles, notes } = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Events'],
            notes: ['Community'],
          })
          const children = await findJoinedPage({ payload, parentID, page: 2, limit: 0, count })

          expect(children).toMatchObject({
            docs: [articles[0], notes[0], articles[1]],
            hasNextPage: false,
          })
          expect(children?.totalDocs).toBe(count ? 3 : undefined)
        })
      })
    }
  }
})

/**
 * Native aggregations must match the database's order. Compatibility mode
 * must still return exactly the same references across all pages.
 */
function referenceIdentities(
  references: { relationTo: string; value: number | string }[],
  preserveOrder: boolean,
): string[] {
  const identities = references.map(({ relationTo, value }) => `${relationTo}:${value}`)
  return preserveOrder ? identities : identities.sort()
}

async function createJoinedDocuments({
  payload,
  articles = [],
  notes = [],
}: {
  articles?: string[]
  notes?: string[]
  payload: Payload
}) {
  const parent = await payload.create({
    collection: accessJoinParentsSlug,
    data: {},
    depth: 0,
    overrideAccess: true,
  })
  const createdArticles = await createChildren({
    payload,
    parentID: parent.id,
    collection: accessJoinArticlesSlug,
    titles: articles,
  })
  const createdNotes = await createChildren({
    payload,
    parentID: parent.id,
    collection: accessJoinNotesSlug,
    titles: notes,
  })

  return { parentID: parent.id, articles: createdArticles, notes: createdNotes }
}

async function createChildren({
  payload,
  parentID,
  collection,
  titles,
}: {
  collection: typeof accessJoinArticlesSlug | typeof accessJoinNotesSlug
  parentID: number | string
  payload: Payload
  titles: string[]
}) {
  const references = []

  for (const title of titles) {
    const child = await payload.create({
      collection,
      data: { parent: parentID, title },
      depth: 0,
      overrideAccess: true,
    })

    references.push({ relationTo: collection, value: child.id })
  }

  return references
}

async function findJoinedPage({
  payload,
  parentID,
  page,
  limit,
  count,
}: {
  count: boolean
  limit: number
  page: number
  parentID: number | string
  payload: Payload
}) {
  const result = await payload.findByID({
    collection: accessJoinParentsSlug,
    id: parentID,
    depth: 0,
    overrideAccess: true,
    joins: { children: { count, limit, page, sort: 'title' } },
  })

  return result.children
}
