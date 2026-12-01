import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  accessJoinArticlesSlug,
  accessJoinNotesSlug,
  accessJoinParentsSlug,
  categoriesVersionsSlug,
  versionsSlug,
} from './shared.js'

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

    const identity = ({ relationTo, value }: { relationTo: string; value: number | string }) =>
      `${relationTo}:${value}`

    expect(documents.map(identity).sort()).toEqual([...articles, ...notes].map(identity).sort())

    if ((payload.db as unknown as MongooseAdapter).useJoinAggregations) {
      expect(String(notes.at(-1)?.value) < String(articles[0]?.value)).toBe(true)
      expect(documents).toEqual([...articles, ...notes])
    }
  })

  for (const count of [true, false]) {
    test(`should bound regular child reads per parent with count=${count}`, async ({ payload }) => {
      const adapter = payload.db as MongooseAdapter
      const originalUseJoinAggregations = adapter.useJoinAggregations
      const originalDebug = adapter.connection.get('debug')
      const articleAccess = payload.collections[accessJoinArticlesSlug].config.access
      const originalReadAccess = articleAccess.read
      const reads: unknown[] = []
      const counts: unknown[] = []

      adapter.useJoinAggregations = false

      try {
        const larger = await createJoinedDocuments({
          payload,
          articles: ['A', 'B', 'C', 'D', 'E', 'Hidden', 'Filtered'],
        })
        const smaller = await createJoinedDocuments({
          payload,
          articles: ['A', 'B', 'Hidden', 'Filtered'],
        })
        const empty = await createJoinedDocuments({ payload })
        const otherEmptyParents = await Promise.all(
          Array.from({ length: 3 }, () => createJoinedDocuments({ payload })),
        )
        const parentIDs = [
          larger.parentID,
          smaller.parentID,
          empty.parentID,
          ...otherEmptyParents.map(({ parentID }) => parentID),
        ]
        const {
          docs: [user],
        } = await payload.find({ collection: 'users', overrideAccess: true })
        const collectionName = adapter.collections[accessJoinArticlesSlug].collection.name

        articleAccess.read = () => ({ title: { not_equals: 'Hidden' } })
        adapter.connection.set('debug', (name: string, method: string, ...args: unknown[]) => {
          if (name !== collectionName) {
            return
          }
          if (method === 'find') {
            reads.push(args[1])
          }
          if (method === 'countDocuments') {
            counts.push(args[0])
          }
        })

        for (const page of [1, 2, 4]) {
          reads.length = 0
          counts.length = 0

          const { docs } = await payload.find({
            collection: accessJoinParentsSlug,
            depth: 0,
            overrideAccess: false,
            user,
            where: { id: { in: parentIDs } },
            joins: {
              children: false,
              articles: {
                count,
                limit: 2,
                page,
                sort: 'title',
                where: { title: { not_equals: 'Filtered' } },
              },
            },
          })
          const skip = (page - 1) * 2
          const expectedLarger = larger.articles.slice(0, 5).slice(skip, skip + 2)
          const expectedSmaller = smaller.articles.slice(0, 2).slice(skip, skip + 2)
          const largerResult = docs.find(({ id }) => id === larger.parentID)?.articles
          const smallerResult = docs.find(({ id }) => id === smaller.parentID)?.articles
          const emptyResult = docs.find(({ id }) => id === empty.parentID)?.articles

          expect(largerResult).toMatchObject({
            docs: expectedLarger.map(({ value }) => value),
            hasNextPage: skip + 2 < 5,
          })
          expect(smallerResult).toMatchObject({
            docs: expectedSmaller.map(({ value }) => value),
            hasNextPage: false,
          })
          expect(emptyResult).toMatchObject({ docs: [], hasNextPage: false })
          expect(largerResult?.totalDocs).toBe(count ? 5 : undefined)
          expect(smallerResult?.totalDocs).toBe(count ? 2 : undefined)
          expect(emptyResult?.totalDocs).toBe(count ? 0 : undefined)

          // Observe real driver calls: each parent reads a page plus one look-ahead row.
          expect(reads).toHaveLength(parentIDs.length)
          for (const options of reads) {
            expect(options).toEqual(expect.objectContaining({ limit: 3, skip }))
          }
          expect(counts).toHaveLength(count ? parentIDs.length : 0)
        }
      } finally {
        adapter.connection.set('debug', originalDebug)
        articleAccess.read = originalReadAccess
        adapter.useJoinAggregations = originalUseJoinAggregations
      }
    })
  }

  test('should keep shared draft children on each parent’s own regular join page', async ({
    payload,
  }) => {
    const adapter = payload.db as MongooseAdapter
    const originalUseJoinAggregations = adapter.useJoinAggregations
    adapter.useJoinAggregations = false

    try {
      const firstParent = await payload.create({
        collection: categoriesVersionsSlug,
        overrideAccess: true,
        data: { title: 'First parent', _status: 'published' },
      })
      const secondParent = await payload.create({
        collection: categoriesVersionsSlug,
        overrideAccess: true,
        data: { title: 'Second parent', _status: 'published' },
      })
      const firstOnly = await payload.create({
        collection: versionsSlug,
        draft: true,
        overrideAccess: true,
        data: { title: 'A', categoryVersions: [firstParent.id] },
      })
      const shared = await payload.create({
        collection: versionsSlug,
        draft: true,
        overrideAccess: true,
        data: { title: 'B', categoryVersions: [firstParent.id, secondParent.id] },
      })
      const secondOnly = await payload.create({
        collection: versionsSlug,
        draft: true,
        overrideAccess: true,
        data: { title: 'C', categoryVersions: [secondParent.id] },
      })

      for (const { firstExpected, limit, page, secondExpected } of [
        { firstExpected: [firstOnly.id], secondExpected: [shared.id], limit: 1, page: 1 },
        { firstExpected: [shared.id], secondExpected: [secondOnly.id], limit: 1, page: 2 },
        {
          firstExpected: [firstOnly.id, shared.id],
          secondExpected: [shared.id, secondOnly.id],
          limit: 0,
          page: 2,
        },
      ]) {
        const { docs } = await payload.find({
          collection: categoriesVersionsSlug,
          depth: 0,
          draft: true,
          overrideAccess: true,
          where: { id: { in: [firstParent.id, secondParent.id] } },
          joins: {
            relatedVersions: false,
            relatedVersionsMany: { count: true, limit, page, sort: 'title' },
          },
        })

        expect(docs.find(({ id }) => id === firstParent.id)?.relatedVersionsMany).toMatchObject({
          docs: firstExpected,
          hasNextPage: limit > 0 && page === 1,
          totalDocs: 2,
        })
        expect(docs.find(({ id }) => id === secondParent.id)?.relatedVersionsMany).toMatchObject({
          docs: secondExpected,
          hasNextPage: limit > 0 && page === 1,
          totalDocs: 2,
        })
      }
    } finally {
      adapter.useJoinAggregations = originalUseJoinAggregations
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

        test('should page a regular join separately for each parent', async ({ payload }) => {
          const smaller = await createJoinedDocuments({ payload, articles: ['Zulu'] })
          const larger = await createJoinedDocuments({
            payload,
            articles: ['Accessibility', 'Community', 'Events'],
          })

          const { docs } = await payload.find({
            collection: accessJoinParentsSlug,
            depth: 0,
            joins: { articles: { count, limit: 2, sort: 'title' } },
            overrideAccess: true,
            where: { id: { in: [smaller.parentID, larger.parentID] } },
          })

          const smallerArticles = docs.find(({ id }) => id === smaller.parentID)?.articles
          const largerArticles = docs.find(({ id }) => id === larger.parentID)?.articles

          expect(smallerArticles).toMatchObject({
            docs: smaller.articles.map(({ value }) => value),
            hasNextPage: false,
          })
          expect(smallerArticles?.totalDocs).toBe(count ? 1 : undefined)
          expect(largerArticles).toMatchObject({
            docs: larger.articles.slice(0, 2).map(({ value }) => value),
            hasNextPage: true,
          })
          expect(largerArticles?.totalDocs).toBe(count ? 3 : undefined)
        })

        test('should keep the database order when paging a regular join by an array', async ({
          payload,
        }) => {
          const { parentID: emptyParentID } = await createJoinedDocuments({ payload })
          const { parentID } = await createJoinedDocuments({ payload })

          // MongoDB sorts an array ascending by its lowest value, so this article comes first
          // even though its first tag sorts last
          const first = await payload.create({
            collection: accessJoinArticlesSlug,
            data: { parent: parentID, tags: ['unavailable', 'allowed-marker'], title: 'First' },
            depth: 0,
            overrideAccess: true,
          })
          await payload.create({
            collection: accessJoinArticlesSlug,
            data: { parent: parentID, tags: ['available'], title: 'Second' },
            depth: 0,
            overrideAccess: true,
          })

          const { docs } = await payload.find({
            collection: accessJoinParentsSlug,
            depth: 0,
            joins: { articles: { count, limit: 1, sort: 'tags' } },
            overrideAccess: true,
            where: { id: { in: [emptyParentID, parentID] } },
          })

          expect(docs.find(({ id }) => id === parentID)?.articles).toMatchObject({
            docs: [first.id],
            hasNextPage: true,
          })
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
