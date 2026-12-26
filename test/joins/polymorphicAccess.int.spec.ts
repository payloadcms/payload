import type { Payload, Where } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { describe as describeDatabase } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { accessJoinArticlesSlug, accessJoinNotesSlug, accessJoinParentsSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

let payload: Payload

describe('Polymorphic join collection access', () => {
  beforeAll(async () => {
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  for (const useJoinAggregations of [true, false]) {
    describeDatabase(
      useJoinAggregations ? 'aggregation' : 'fallback',
      useJoinAggregations ? {} : { db: 'mongo' },
      () => {
        beforeEach(() => {
          if ('useJoinAggregations' in payload.db) {
            payload.db.useJoinAggregations = useJoinAggregations
          }
        })

        afterEach(() => {
          if ('useJoinAggregations' in payload.db) {
            payload.db.useJoinAggregations = true
          }
        })
        for (const deniedCollection of [accessJoinArticlesSlug, accessJoinNotesSlug]) {
          it(`should preserve readable targets when ${deniedCollection} denies access`, async () => {
            const {
              docs: [user],
            } = await payload.find({ collection: 'users', overrideAccess: true })
            const parent = await payload.create({
              collection: accessJoinParentsSlug,
              data: {},
              overrideAccess: true,
            })
            const readableCollection =
              deniedCollection === accessJoinArticlesSlug
                ? accessJoinNotesSlug
                : accessJoinArticlesSlug
            const readable = await payload.create({
              collection: readableCollection,
              data: { parent: parent.id, title: 'Readable' },
              overrideAccess: true,
            })

            await payload.create({
              collection: deniedCollection,
              data: { parent: parent.id, title: 'Denied' },
              overrideAccess: true,
            })

            const articleAccess = payload.collections[accessJoinArticlesSlug].config.access
            const noteAccess = payload.collections[accessJoinNotesSlug].config.access
            const originalArticleRead = articleAccess.read
            const originalNoteRead = noteAccess.read

            articleAccess.read = () => deniedCollection !== accessJoinArticlesSlug
            noteAccess.read = () => deniedCollection !== accessJoinNotesSlug

            try {
              const result = await payload.findByID({
                id: parent.id,
                collection: accessJoinParentsSlug,
                depth: 0,
                joins: { children: { count: true, limit: 1 } },
                overrideAccess: false,
                user,
              })

              expect(
                result.children.docs.map(({ relationTo, value }) => ({ relationTo, value })),
              ).toEqual([{ relationTo: readableCollection, value: readable.id }])
              expect(result.children.totalDocs).toBe(1)
            } finally {
              articleAccess.read = originalArticleRead
              noteAccess.read = originalNoteRead
            }
          })
        }

        for (const [operator, constraint] of Object.entries({
          in: { relationTo: { in: [accessJoinArticlesSlug] } },
          nested: {
            and: [
              { relationTo: { in: [accessJoinArticlesSlug, accessJoinNotesSlug] } },
              {
                or: [
                  { relationTo: { equals: accessJoinArticlesSlug } },
                  { title: { equals: 'Absent' } },
                ],
              },
            ],
          },
          not_equals: { relationTo: { not_equals: accessJoinNotesSlug } },
          not_in: { relationTo: { not_in: [accessJoinNotesSlug] } },
        } satisfies Record<string, Where>)) {
          it(`should preserve caller ${operator} collection filters`, async () => {
            const parent = await payload.create({
              collection: accessJoinParentsSlug,
              data: {},
              overrideAccess: true,
            })
            const article = await payload.create({
              collection: accessJoinArticlesSlug,
              data: { parent: parent.id, title: 'Article' },
              overrideAccess: true,
            })

            await payload.create({
              collection: accessJoinNotesSlug,
              data: { parent: parent.id, title: 'Note' },
              overrideAccess: true,
            })

            const result = await payload.findByID({
              id: parent.id,
              collection: accessJoinParentsSlug,
              depth: 0,
              joins: { children: { count: true, where: constraint } },
              overrideAccess: true,
            })

            expect(
              result.children.docs.map(({ relationTo, value }) => ({ relationTo, value })),
            ).toEqual([{ relationTo: accessJoinArticlesSlug, value: article.id }])
            expect(result.children.totalDocs).toBe(1)
          })
        }

        it('should keep an outer document constraint when a nested OR matches the collection', async () => {
          const parent = await payload.create({
            collection: accessJoinParentsSlug,
            data: {},
            overrideAccess: true,
          })
          const article = await payload.create({
            collection: accessJoinArticlesSlug,
            data: { parent: parent.id, title: 'Selected article' },
            overrideAccess: true,
          })

          await payload.create({
            collection: accessJoinArticlesSlug,
            data: { parent: parent.id, title: 'Other article' },
            overrideAccess: true,
          })
          await payload.create({
            collection: accessJoinNotesSlug,
            data: { parent: parent.id, title: 'Public note' },
            overrideAccess: true,
          })

          const result = await payload.findByID({
            id: parent.id,
            collection: accessJoinParentsSlug,
            depth: 0,
            joins: {
              children: {
                count: true,
                where: {
                  and: [
                    {
                      or: [
                        { relationTo: { equals: accessJoinArticlesSlug } },
                        { title: { equals: 'Public note' } },
                      ],
                    },
                    { title: { equals: 'Selected article' } },
                  ],
                },
              },
            },
            overrideAccess: true,
          })

          expect(result.children).toMatchObject({
            docs: [{ relationTo: accessJoinArticlesSlug, value: article.id }],
            totalDocs: 1,
          })
        })

        for (const [name, access, expectedTitles] of [
          ['an empty OR branch', { or: [{}, { title: { equals: 'Allowed' } }] }, ['Allowed']],
          [
            'an OR branch without operators',
            { or: [{ title: {} }, { title: { equals: 'Allowed' } }] },
            ['Allowed'],
          ],
          ['an empty OR group', { or: [] }, ['Allowed', 'Other']],
          [
            'an empty OR group next to a filter',
            { or: [], title: { equals: 'Allowed' } },
            ['Allowed'],
          ],
        ] satisfies [string, Where, string[]][]) {
          it(`should ignore ${name} in read access`, async () => {
            const {
              docs: [user],
            } = await payload.find({ collection: 'users', overrideAccess: true })
            const parent = await payload.create({
              collection: accessJoinParentsSlug,
              data: {},
              overrideAccess: true,
            })

            for (const title of ['Allowed', 'Other']) {
              await payload.create({
                collection: accessJoinArticlesSlug,
                data: { parent: parent.id, title },
                overrideAccess: true,
              })
            }

            const articleAccess = payload.collections[accessJoinArticlesSlug].config.access
            const noteAccess = payload.collections[accessJoinNotesSlug].config.access
            const originalArticleRead = articleAccess.read
            const originalNoteRead = noteAccess.read

            articleAccess.read = () => access
            noteAccess.read = () => false

            try {
              const result = await payload.findByID({
                id: parent.id,
                collection: accessJoinParentsSlug,
                depth: 1,
                joins: { children: { count: true, sort: 'title' } },
                overrideAccess: false,
                user,
              })

              expect(result.children.docs.map(({ value }) => value.title)).toEqual(expectedTitles)
              expect(result.children.totalDocs).toBe(expectedTitles.length)
            } finally {
              articleAccess.read = originalArticleRead
              noteAccess.read = originalNoteRead
            }
          })
        }

        for (const [exists, expectedCount] of [
          [true, 1],
          ['true', 1],
          [false, 0],
          ['false', 0],
        ] as const) {
          it(`should filter relationTo with exists ${typeof exists} ${exists}`, async () => {
            const parent = await payload.create({
              collection: accessJoinParentsSlug,
              data: {},
              overrideAccess: true,
            })

            await payload.create({
              collection: accessJoinArticlesSlug,
              data: { parent: parent.id, title: 'Article' },
              overrideAccess: true,
            })

            const result = await payload.findByID({
              id: parent.id,
              collection: accessJoinParentsSlug,
              depth: 0,
              joins: { children: { count: true, where: { relationTo: { exists } } } },
              overrideAccess: true,
            })

            expect(result.children.docs).toHaveLength(expectedCount)
            expect(result.children.totalDocs).toBe(expectedCount)
          })
        }

        it('should keep pagination metadata unchanged when unreadable documents are added', async () => {
          const {
            docs: [user],
          } = await payload.find({ collection: 'users', overrideAccess: true })
          const parent = await payload.create({
            collection: accessJoinParentsSlug,
            data: {},
            overrideAccess: true,
          })
          const readable = await payload.create({
            collection: accessJoinNotesSlug,
            data: { parent: parent.id, title: 'Readable note' },
            overrideAccess: true,
          })
          const articleAccess = payload.collections[accessJoinArticlesSlug].config.access
          const noteAccess = payload.collections[accessJoinNotesSlug].config.access
          const originalArticleRead = articleAccess.read
          const originalNoteRead = noteAccess.read

          articleAccess.read = () => false
          noteAccess.read = () => ({ title: { equals: 'Readable note' } })

          const readPages = async () => {
            const pages = []

            for (const count of [true, false]) {
              for (const page of [1, 2, 3]) {
                const result = await payload.findByID({
                  id: parent.id,
                  collection: accessJoinParentsSlug,
                  depth: 0,
                  joins: { children: { count, limit: 1, page, sort: 'title' } },
                  overrideAccess: false,
                  user,
                })

                pages.push(result.children)
              }
            }

            return pages
          }

          try {
            const before = await readPages()

            expect(before[0]).toMatchObject({
              docs: [{ relationTo: accessJoinNotesSlug, value: readable.id }],
              hasNextPage: false,
              totalDocs: 1,
            })

            for (const collection of [accessJoinArticlesSlug, accessJoinNotesSlug]) {
              for (const title of ['Before readable', 'Unrelated', 'Z after readable']) {
                await payload.create({
                  collection,
                  data: { parent: parent.id, title },
                  overrideAccess: true,
                })
              }
            }

            expect(await readPages()).toEqual(before)
          } finally {
            articleAccess.read = originalArticleRead
            noteAccess.read = originalNoteRead
          }
        })

        it('should intersect read access on the join field with the parent restriction', async () => {
          const {
            docs: [user],
          } = await payload.find({ collection: 'users', overrideAccess: true })
          const allowedParent = await payload.create({
            collection: accessJoinParentsSlug,
            data: {},
            overrideAccess: true,
          })
          const otherParent = await payload.create({
            collection: accessJoinParentsSlug,
            data: {},
            overrideAccess: true,
          })
          const allowedArticle = await payload.create({
            collection: accessJoinArticlesSlug,
            data: { parent: allowedParent.id, title: 'Allowed article' },
            overrideAccess: true,
          })

          await payload.create({
            collection: accessJoinArticlesSlug,
            data: { parent: otherParent.id, title: 'Other article' },
            overrideAccess: true,
          })

          const articleAccess = payload.collections[accessJoinArticlesSlug].config.access
          const noteAccess = payload.collections[accessJoinNotesSlug].config.access
          const originalArticleRead = articleAccess.read
          const originalNoteRead = noteAccess.read
          articleAccess.read = () => ({ parent: { equals: allowedParent.id } })
          noteAccess.read = () => false

          const readParent = ({ id }: { id: typeof allowedParent.id }) =>
            payload.findByID({
              id,
              collection: accessJoinParentsSlug,
              depth: 0,
              joins: { children: { count: true } },
              overrideAccess: false,
              user,
            })

          try {
            expect((await readParent({ id: allowedParent.id })).children).toMatchObject({
              docs: [{ relationTo: accessJoinArticlesSlug, value: allowedArticle.id }],
              totalDocs: 1,
            })
            expect((await readParent({ id: otherParent.id })).children).toMatchObject({
              docs: [],
              totalDocs: 0,
            })
          } finally {
            articleAccess.read = originalArticleRead
            noteAccess.read = originalNoteRead
          }
        })

        it('should scope each target access constraint before counting and pagination', async () => {
          const {
            docs: [user],
          } = await payload.find({ collection: 'users', overrideAccess: true })
          const parent = await payload.create({
            collection: accessJoinParentsSlug,
            data: {},
            overrideAccess: true,
          })
          const expected = []

          for (const collection of [accessJoinArticlesSlug, accessJoinNotesSlug]) {
            const readable = await payload.create({
              collection,
              data: { parent: parent.id, title: collection },
              overrideAccess: true,
            })

            expected.push({ relationTo: collection, value: readable.id })
            await payload.create({
              collection,
              data: {
                parent: parent.id,
                title:
                  collection === accessJoinArticlesSlug
                    ? accessJoinNotesSlug
                    : accessJoinArticlesSlug,
              },
              overrideAccess: true,
            })
          }

          const articleAccess = payload.collections[accessJoinArticlesSlug].config.access
          const noteAccess = payload.collections[accessJoinNotesSlug].config.access
          const originalArticleRead = articleAccess.read
          const originalNoteRead = noteAccess.read
          articleAccess.read = () => ({ id: { in: [expected[0].value] } })
          noteAccess.read = () => ({ title: { equals: accessJoinNotesSlug } })

          try {
            for (const page of [1, 2]) {
              const result = await payload.findByID({
                id: parent.id,
                collection: accessJoinParentsSlug,
                depth: 0,
                joins: { children: { count: true, limit: 1, page, sort: 'title' } },
                overrideAccess: false,
                user,
              })

              expect(
                result.children.docs.map(({ relationTo, value }) => ({ relationTo, value })),
              ).toEqual([expected[page - 1]])
              expect(result.children.totalDocs).toBe(2)
            }
          } finally {
            articleAccess.read = originalArticleRead
            noteAccess.read = originalNoteRead
          }
        })
      },
    )
  }
})
