import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  draftJoinArticlesSlug,
  draftJoinNotesSlug,
  draftJoinProjectsSlug,
  draftJoinWorkspacesSlug,
} from './shared.js'

test.suite('Polymorphic join drafts', { config: './drafts.config.ts' }, () => {
  for (const useJoinAggregations of [true, false]) {
    test.options.describe(
      useJoinAggregations ? 'Default joins' : 'MongoDB fallback joins',
      { db: useJoinAggregations ? 'all' : 'mongo' },
      () => {
        test.beforeEach(({ payload }) => {
          if ('useJoinAggregations' in payload.db) {
            payload.db.useJoinAggregations = useJoinAggregations
          }
        })

        test.afterEach(({ payload }) => {
          if ('useJoinAggregations' in payload.db) {
            payload.db.useJoinAggregations = true
          }
        })

        test('should use the latest draft relationship when selecting joined documents', async ({
          payload,
        }) => {
          const originalProject = await payload.create({
            collection: draftJoinProjectsSlug,
            overrideAccess: true,
            data: { title: 'Original project', _status: 'published' },
          })
          const destinationProject = await payload.create({
            collection: draftJoinProjectsSlug,
            overrideAccess: true,
            data: { title: 'Destination project', _status: 'published' },
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            overrideAccess: true,
            data: { title: 'Announcement', project: originalProject.id, _status: 'published' },
          })

          await payload.update({
            collection: draftJoinArticlesSlug,
            id: article.id,
            draft: true,
            overrideAccess: true,
            data: { project: destinationProject.id },
          })

          const result = await payload.findByID({
            collection: draftJoinProjectsSlug,
            id: destinationProject.id,
            depth: 0,
            draft: true,
            joins: { documents: { count: true, limit: 0 } },
          })

          expect(result).toMatchObject({
            documents: {
              docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
              totalDocs: 1,
            },
          })
        })

        test('should keep published membership after a draft move', async ({ payload }) => {
          const project = await payload.create({
            collection: draftJoinProjectsSlug,
            overrideAccess: true,
            data: { title: 'Project', _status: 'published' },
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            overrideAccess: true,
            data: { title: 'Published', project: project.id, _status: 'published' },
          })

          await payload.update({
            collection: draftJoinArticlesSlug,
            id: article.id,
            draft: true,
            overrideAccess: true,
            data: { project: null, title: 'Unassigned draft' },
          })

          const published = await payload.findByID({
            collection: draftJoinProjectsSlug,
            id: project.id,
            depth: 0,
            draft: false,
            joins: { documents: { count: true, limit: 0 } },
          })
          const draft = await payload.findByID({
            collection: draftJoinProjectsSlug,
            id: project.id,
            depth: 0,
            draft: true,
            joins: { documents: { count: true, limit: 0 } },
          })

          expect(published).toMatchObject({
            documents: {
              docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
              totalDocs: 1,
            },
          })
          expect(draft).toMatchObject({ documents: { docs: [], totalDocs: 0 } })
        })

        test('should combine latest drafts with unversioned documents before filtering and paging', async ({
          payload,
        }) => {
          const project = await payload.create({
            collection: draftJoinProjectsSlug,
            overrideAccess: true,
            data: { title: 'Project', _status: 'published' },
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            overrideAccess: true,
            data: { title: 'Old title', _status: 'published' },
          })

          for (const title of ['Included A', 'Included B']) {
            await payload.update({
              collection: draftJoinArticlesSlug,
              id: article.id,
              draft: true,
              overrideAccess: true,
              data: { project: project.id, title },
            })
          }

          const note = await payload.create({
            collection: draftJoinNotesSlug,
            overrideAccess: true,
            data: { title: 'Included C', project: project.id },
          })

          await payload.create({
            collection: draftJoinArticlesSlug,
            draft: true,
            overrideAccess: true,
            data: { title: 'Excluded', project: project.id },
          })

          for (const [index, expected] of [
            { relationTo: draftJoinArticlesSlug, value: article.id },
            { relationTo: draftJoinNotesSlug, value: note.id },
          ].entries()) {
            const result = await payload.find({
              collection: draftJoinProjectsSlug,
              where: { id: { equals: project.id } },
              depth: 0,
              draft: true,
              joins: {
                documents: {
                  count: true,
                  limit: 1,
                  page: index + 1,
                  sort: 'title',
                  where: { title: { contains: 'Included' } },
                },
              },
            })

            expect(result.docs[0]).toMatchObject({
              documents: { docs: [expected], totalDocs: 2 },
            })
          }
        })

        test('should populate newly created drafts with canonical document IDs', async ({
          payload,
        }) => {
          const project = await payload.create({
            collection: draftJoinProjectsSlug,
            overrideAccess: true,
            data: { title: 'Draft project' },
            draft: true,
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            overrideAccess: true,
            data: { title: 'Draft article', project: project.id },
            draft: true,
          })
          const result = await payload.findByID({
            collection: draftJoinProjectsSlug,
            id: project.id,
            depth: 1,
            draft: true,
            joins: { documents: { count: true, limit: 0 } },
          })

          expect(result).toMatchObject({
            documents: {
              docs: [
                {
                  relationTo: draftJoinArticlesSlug,
                  value: { id: article.id, title: 'Draft article' },
                },
              ],
              totalDocs: 1,
            },
          })
        })

        test.options(
          'should sort draft and unversioned join results by document ID',
          { db: 'mongo' },
          async ({ payload }) => {
            const project = await payload.create({
              collection: draftJoinProjectsSlug,
              overrideAccess: true,
              data: { title: 'Project', _status: 'published' },
            })

            const note = await payload.create({
              collection: draftJoinNotesSlug,
              overrideAccess: true,
              data: { title: 'Note', project: project.id },
            })

            await payload.create({
              collection: draftJoinArticlesSlug,
              overrideAccess: true,
              data: { title: 'Article', project: project.id },
              draft: true,
            })

            const result = await payload.findByID({
              collection: draftJoinProjectsSlug,
              id: project.id,
              depth: 0,
              draft: true,
              joins: { documents: { limit: 1, sort: 'id' } },
            })

            expect(result.documents).toMatchObject({
              docs: [{ relationTo: draftJoinNotesSlug, value: note.id }],
              hasNextPage: true,
            })
          },
        )

        test.options(
          'should preserve ascending draft timestamps before pagination',
          { db: 'mongo' },
          async ({ payload }) => {
            const project = await payload.create({
              overrideAccess: true,
              collection: draftJoinProjectsSlug,
              data: { title: 'Project', _status: 'published' },
            })
            const oldest = await payload.create({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              draft: true,
              data: {
                title: 'Oldest article',
                project: project.id,
                createdAt: '2020-01-01T00:00:00.000Z',
              },
            })
            const newest = await payload.create({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              draft: true,
              data: {
                title: 'Newest article',
                project: project.id,
                createdAt: '2022-01-01T00:00:00.000Z',
              },
            })

            for (const [index, article] of [oldest, newest].entries()) {
              const result = await payload.findByID({
                collection: draftJoinProjectsSlug,
                id: project.id,
                depth: 0,
                draft: true,
                joins: { documents: { count: true, limit: 1, page: index + 1, sort: 'createdAt' } },
              })

              expect(result.documents).toMatchObject({
                docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
                hasNextPage: index === 0,
                totalDocs: 2,
              })
            }
          },
        )

        test.options(
          'should use document timestamps to break ties across draft and unversioned targets',
          { db: useJoinAggregations ? () => false : 'mongo' },
          async ({ payload }) => {
            const project = await payload.create({
              collection: draftJoinProjectsSlug,
              overrideAccess: true,
              data: { title: 'Project', _status: 'published' },
            })
            const article = await payload.create({
              collection: draftJoinArticlesSlug,
              draft: true,
              overrideAccess: true,
              data: {
                title: 'Hello',
                project: project.id,
                createdAt: '2020-01-01T00:00:00.000Z',
              },
            })
            const note = await payload.create({
              collection: draftJoinNotesSlug,
              overrideAccess: true,
              data: {
                title: 'Hello',
                project: project.id,
                createdAt: '2022-01-01T00:00:00.000Z',
              },
            })

            // A new article version must not move the older document ahead of the newer note.
            await payload.update({
              collection: draftJoinArticlesSlug,
              id: article.id,
              draft: true,
              overrideAccess: true,
              data: { tags: ['included'] },
            })

            for (const [index, expected] of [
              { relationTo: draftJoinNotesSlug, value: note.id },
              { relationTo: draftJoinArticlesSlug, value: article.id },
            ].entries()) {
              const result = await payload.findByID({
                collection: draftJoinProjectsSlug,
                id: project.id,
                depth: 0,
                draft: true,
                joins: { documents: { count: true, limit: 1, page: index + 1, sort: 'title' } },
              })

              expect(result.documents).toMatchObject({
                docs: [expected],
                totalDocs: 2,
                hasNextPage: index === 0,
              })
            }
          },
        )

        for (const { firstTags, secondTags, sort } of [
          { firstTags: ['included', 'excluded'], secondTags: ['included'], sort: 'tags' },
          { firstTags: ['excluded', 'included'], secondTags: ['excluded'], sort: '-tags' },
        ] as const) {
          test.options(
            `should preserve MongoDB array ordering for draft joins sorted by ${sort}`,
            { db: useJoinAggregations ? () => false : 'mongo' },
            async ({ payload }) => {
              const project = await payload.create({
                collection: draftJoinProjectsSlug,
                overrideAccess: true,
                data: { title: 'Project', _status: 'published' },
              })
              const first = await payload.create({
                collection: draftJoinArticlesSlug,
                draft: true,
                overrideAccess: true,
                data: {
                  title: 'First by array value',
                  project: project.id,
                  tags: [...firstTags],
                  createdAt: '2020-01-01T00:00:00.000Z',
                },
              })
              const second = await payload.create({
                collection: draftJoinArticlesSlug,
                draft: true,
                overrideAccess: true,
                data: {
                  title: 'Second by array value',
                  project: project.id,
                  tags: [...secondTags],
                  createdAt: '2022-01-01T00:00:00.000Z',
                },
              })

              for (const [index, article] of [first, second].entries()) {
                const result = await payload.findByID({
                  collection: draftJoinProjectsSlug,
                  id: project.id,
                  depth: 0,
                  draft: true,
                  joins: { documents: { count: true, limit: 1, page: index + 1, sort } },
                })

                expect(result.documents).toMatchObject({
                  docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
                  hasNextPage: index === 0,
                  totalDocs: 2,
                })
              }
            },
          )
        }

        test.options(
          'should sort multiple draft rows by canonical document ID in both directions',
          { db: 'mongo' },
          async ({ payload }) => {
            const project = await payload.create({
              overrideAccess: true,
              collection: draftJoinProjectsSlug,
              data: { title: 'Project', _status: 'published' },
            })
            const first = await payload.create({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              draft: true,
              data: { title: 'First article', project: project.id },
            })
            const second = await payload.create({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              draft: true,
              data: { title: 'Second article', project: project.id },
            })

            // Reverse version creation order so a version timestamp cannot stand in for the ID.
            await payload.update({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              id: first.id,
              draft: true,
              data: { title: 'Updated first article' },
            })

            for (const [sort, articles] of [
              ['id', [first, second]],
              ['-id', [second, first]],
              ['_id', [first, second]],
              ['-_id', [second, first]],
            ] as const) {
              for (const [index, article] of articles.entries()) {
                const result = await payload.findByID({
                  collection: draftJoinProjectsSlug,
                  id: project.id,
                  depth: 0,
                  draft: true,
                  joins: { documents: { count: true, limit: 1, page: index + 1, sort } },
                })

                expect(result.documents).toMatchObject({
                  docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
                  hasNextPage: index === 0,
                  totalDocs: 2,
                })
              }
            }
          },
        )

        test.options(
          'should resolve localized draft memberships without changing published memberships',
          { db: useJoinAggregations ? () => false : 'mongo' },
          async ({ payload }) => {
            const original = await payload.create({
              overrideAccess: true,
              collection: draftJoinWorkspacesSlug,
              data: { title: 'Original workspace' },
            })
            const destination = await payload.create({
              overrideAccess: true,
              collection: draftJoinWorkspacesSlug,
              data: { title: 'Destination workspace' },
            })
            const article = await payload.create({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              locale: 'fr',
              data: { title: 'Article', localizedWorkspace: original.id, _status: 'published' },
            })
            const note = await payload.create({
              overrideAccess: true,
              collection: draftJoinNotesSlug,
              locale: 'fr',
              data: { title: 'Note', localizedWorkspace: destination.id },
            })

            await payload.update({
              overrideAccess: true,
              collection: draftJoinArticlesSlug,
              id: article.id,
              draft: true,
              locale: 'fr',
              data: { localizedWorkspace: destination.id },
            })

            for (const draft of [false, true]) {
              const result = await payload.findByID({
                collection: draftJoinWorkspacesSlug,
                id: destination.id,
                depth: 0,
                draft,
                locale: 'fr',
                joins: { localizedDocuments: { count: true, limit: 0, sort: 'title' } },
              })

              expect(result.localizedDocuments).toMatchObject({
                docs: [
                  ...(draft ? [{ relationTo: draftJoinArticlesSlug, value: article.id }] : []),
                  { relationTo: draftJoinNotesSlug, value: note.id },
                ],
                totalDocs: draft ? 2 : 1,
                hasNextPage: false,
              })
            }

            const english = await payload.findByID({
              collection: draftJoinWorkspacesSlug,
              id: destination.id,
              depth: 0,
              draft: true,
              locale: 'en',
              fallbackLocale: false,
              joins: { localizedDocuments: { count: true, limit: 0 } },
            })
            expect(english.localizedDocuments).toMatchObject({ docs: [], totalDocs: 0 })
          },
        )

        test.options(
          'should count each joined draft once when sorting across locales',
          { db: 'drizzle' },
          async ({ payload }) => {
            const project = await payload.create({
              collection: draftJoinProjectsSlug,
              overrideAccess: true,
              data: { title: 'Project', _status: 'published' },
            })

            const article = await payload.create({
              collection: draftJoinArticlesSlug,
              overrideAccess: true,
              data: { title: 'Welcome', project: project.id, _status: 'published' },
              locale: 'en',
            })

            await payload.update({
              collection: draftJoinArticlesSlug,
              overrideAccess: true,
              id: article.id,
              data: { title: 'Bienvenue' },
              draft: true,
              locale: 'fr',
            })

            const result = await payload.findByID({
              collection: draftJoinProjectsSlug,
              id: project.id,
              depth: 0,
              draft: true,
              locale: 'all',
              joins: { documents: { count: true, limit: 1, sort: 'title' } },
            })

            expect(result.documents).toMatchObject({
              docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
              hasNextPage: false,
              totalDocs: 1,
            })
          },
        )

        test('should apply localized and has-many filters to the latest draft', async ({
          payload,
        }) => {
          const project = await payload.create({
            collection: draftJoinProjectsSlug,
            overrideAccess: true,
            data: { title: 'Project', _status: 'published' },
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            overrideAccess: true,
            locale: 'fr',
            data: { title: 'Published title', tags: ['excluded'], _status: 'published' },
          })

          await payload.update({
            collection: draftJoinArticlesSlug,
            id: article.id,
            overrideAccess: true,
            draft: true,
            locale: 'fr',
            data: { title: 'Draft title', tags: ['included'], project: project.id },
          })

          const result = await payload.findByID({
            collection: draftJoinProjectsSlug,
            id: project.id,
            draft: true,
            depth: 0,
            locale: 'fr',
            joins: {
              documents: {
                count: true,
                limit: 0,
                where: {
                  and: [{ title: { equals: 'Draft title' } }, { tags: { equals: 'included' } }],
                },
              },
            },
          })

          expect(result).toMatchObject({
            documents: {
              docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
              totalDocs: 1,
            },
          })
        })

        test('should keep private draft memberships out of another workspace’s counts', async ({
          payload,
        }) => {
          const visibleWorkspace = await payload.create({
            collection: draftJoinWorkspacesSlug,
            data: { title: 'Visible workspace' },
            overrideAccess: true,
          })
          const privateWorkspace = await payload.create({
            collection: draftJoinWorkspacesSlug,
            data: { title: 'Private workspace' },
            overrideAccess: true,
          })
          const note = await payload.create({
            collection: draftJoinNotesSlug,
            data: { title: 'Visible note', workspace: visibleWorkspace.id },
            overrideAccess: true,
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            data: { title: 'Announcement', _status: 'published' },
            overrideAccess: true,
          })

          await payload.update({
            collection: draftJoinArticlesSlug,
            id: article.id,
            data: { workspace: privateWorkspace.id },
            draft: true,
            overrideAccess: true,
          })

          const context = { hideWorkspaceMembership: true }
          const draftArticle = await payload.findByID({
            collection: draftJoinArticlesSlug,
            context,
            depth: 0,
            draft: true,
            id: article.id,
            overrideAccess: false,
          })
          expect(draftArticle).not.toHaveProperty('workspace')

          const { docs } = await payload.find({
            collection: draftJoinWorkspacesSlug,
            context,
            depth: 0,
            draft: true,
            joins: { documents: { count: true, limit: 1 } },
            overrideAccess: false,
            where: { id: { in: [visibleWorkspace.id, privateWorkspace.id] } },
          })
          const visible = docs.find(({ id }) => id === visibleWorkspace.id)
          const privateResult = docs.find(({ id }) => id === privateWorkspace.id)

          expect(visible?.documents).toMatchObject({
            docs: [{ relationTo: draftJoinNotesSlug, value: note.id }],
            hasNextPage: false,
            totalDocs: 1,
          })
          expect(privateResult).toMatchObject({ id: privateWorkspace.id })
          expect(privateResult).not.toHaveProperty('documents')
        })

        test('should read draft memberships when the parent collection has no drafts', async ({
          payload,
        }) => {
          const workspace = await payload.create({
            collection: draftJoinWorkspacesSlug,
            overrideAccess: true,
            data: { title: 'Workspace' },
          })
          const article = await payload.create({
            collection: draftJoinArticlesSlug,
            overrideAccess: true,
            data: { title: 'Published', _status: 'published' },
          })

          await payload.update({
            collection: draftJoinArticlesSlug,
            id: article.id,
            overrideAccess: true,
            draft: true,
            data: { workspace: workspace.id },
          })

          for (const method of ['find', 'findByID'] as const) {
            const options = {
              collection: draftJoinWorkspacesSlug,
              depth: 0,
              draft: true,
              joins: { documents: { count: true, limit: 0 } },
            }
            const result =
              method === 'find'
                ? (await payload.find({ ...options, where: { id: { equals: workspace.id } } }))
                    .docs[0]
                : await payload.findByID({ ...options, id: workspace.id })

            expect(result).toMatchObject({
              documents: {
                docs: [{ relationTo: draftJoinArticlesSlug, value: article.id }],
                totalDocs: 1,
              },
            })
          }
        })
      },
    )
  }
})
