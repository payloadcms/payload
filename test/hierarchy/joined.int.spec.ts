import type { Payload } from 'payload'

import { createPayloadRequest, QueryError } from 'payload'
import { DEFAULT_HIERARCHY_LIST_LIMIT } from 'payload/shared'
import { expect } from 'vitest'

/* eslint-disable payload/no-relative-monorepo-imports -- Verify the Admin reader and handler through integration tests. */
import {
  getJoinedHierarchyDocuments,
  getJoinedHierarchyDocumentsHandler,
} from '../../packages/ui/src/views/Hierarchy/getJoinedHierarchyDocuments.js'
import { handleHierarchy } from '../../packages/ui/src/views/Hierarchy/handleHierarchy.js'
/* eslint-enable payload/no-relative-monorepo-imports */
import { test } from '../__helpers/int/vitest.js'
import {
  joinedFolders as folders,
  incompatibleFolders,
  incompatibleNumbers,
  incompatibleText,
  joinedMedia as media,
  joinedPages as pages,
  joinedTags as tags,
  joinedTopics as topics,
} from './collections/joined.js'

const databasesWithoutJoinAggregations = ['cosmosdb', 'documentdb', 'firestore']

test.suite('Joined hierarchy documents', { config: './joined.config.ts' }, () => {
  test.afterEach(({ payload }) => {
    for (const slug of [pages, media]) {
      payload.collections[slug].config.admin.useAsTitle = 'title'
      delete payload.collections[slug].config.admin.formatDocURL
    }
  })

  test.options(
    'should default the paging handler to page one and reject explicitly invalid pages',
    { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        overrideAccess: true,
        collection: folders,
        data: { name: 'First page' },
      })
      const args = {
        collectionSlug: folders,
        cookies: new Map<string, string>(),
        importMap: payload.importMap,
        parentID: folder.id,
        permissions: {},
        req,
      }
      await expect(getJoinedHierarchyDocumentsHandler(args)).resolves.toMatchObject({ page: 1 })
      for (const page of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 10_001]) {
        await expect(getJoinedHierarchyDocumentsHandler({ ...args, page })).resolves.toBeUndefined()
      }
    },
  )

  for (const source of ['title', 'base-filter', 'read-access'] as const) {
    test.options(
      `should fall back for incompatible ${source} field types`,
      { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
      async ({ payload }) => {
        const req = await createRequest(payload)
        const folder = await payload.create({
          overrideAccess: true,
          collection: incompatibleFolders,
          data: { name: 'Mixed types' },
        })
        await payload.create({
          overrideAccess: true,
          collection: incompatibleNumbers,
          data: { parent: folder.id, mixedValue: 42 },
        })
        await payload.create({
          overrideAccess: true,
          collection: incompatibleText,
          data: { parent: folder.id, mixedValue: 'Campaign' },
        })
        const hierarchy = payload.collections[incompatibleFolders].config.hierarchy
        expect(
          hierarchy &&
            typeof hierarchy === 'object' &&
            Object.keys(hierarchy.relatedCollections).length,
        ).toBeGreaterThan(1)
        const config = payload.collections[incompatibleNumbers].config
        if (payload.db.name !== 'mongoose') {
          await expect(
            getJoinedHierarchyDocuments({
              collectionSlug: incompatibleFolders,
              parentID: folder.id,
              req,
            }),
          ).resolves.toMatchObject({ totalDocs: 2 })
        }
        const originalFilter = config.admin.baseFilter
        const originalAccess = config.access.read
        if (source === 'read-access') {
          config.access.read = () => ({ mixedValue: { greater_than: 0 } })
        }
        if (source === 'base-filter') {
          config.admin.baseFilter = () => ({ mixedValue: { greater_than: 0 } })
        }
        try {
          await expect(
            getJoinedHierarchyDocuments({
              collectionSlug: incompatibleFolders,
              parentID: folder.id,
              req,
              search: source === 'title' ? '42' : undefined,
            }),
          ).resolves.toBeUndefined()
        } finally {
          config.admin.baseFilter = originalFilter
          config.access.read = originalAccess
        }
      },
    )
  }

  for (const group of ['and', 'or']) {
    test.options(
      `should not bypass denied field validation beside an empty ${group} group`,
      { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
      async ({ payload }) => {
        const req = await createRequest(payload)
        const folder = await payload.create({
          overrideAccess: true,
          collection: folders,
          data: { name: 'Protected fields' },
        })
        await payload.create({
          overrideAccess: true,
          collection: pages,
          data: {
            '_h_joined-folders': folder.id,
            scope: 'public',
            title: 'Campaign',
            privateTitle: 'Private marker',
            visible: true,
          },
        })
        for (const marker of ['Private marker', 'Another private marker']) {
          await expect(
            payload.findByID({
              collection: folders,
              id: folder.id,
              draft: true,
              req,
              overrideAccess: false,
              joins: {
                _h_contents: {
                  count: true,
                  where: { and: [{ [group]: [] }, { privateTitle: { equals: marker } }] },
                },
              },
            }),
          ).rejects.toThrow(QueryError)
        }
      },
    )
  }

  test.options(
    'should fall back for has-many relationship filters before SQL query planning',
    { db: 'drizzle' },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        overrideAccess: true,
        collection: folders,
        data: { name: 'Relationship filters' },
      })
      const tag = await payload.create({
        overrideAccess: true,
        collection: tags,
        data: { name: 'Campaign' },
      })
      const config = payload.collections[pages].config
      const originalFilter = config.admin.baseFilter
      config.admin.baseFilter = () => ({ '_h_joined-tags': { in: [tag.id] } })
      try {
        await expect(
          getJoinedHierarchyDocuments({ collectionSlug: folders, parentID: folder.id, req }),
        ).resolves.toBeUndefined()
      } finally {
        config.admin.baseFilter = originalFilter
      }
    },
  )

  test.options(
    'should fall back for polymorphic relationships while retaining scalar relationships and has-many selects',
    { db: 'drizzle' },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        overrideAccess: true,
        collection: incompatibleFolders,
        data: { name: 'Storage shapes' },
      })
      await payload.create({
        overrideAccess: true,
        collection: incompatibleNumbers,
        data: {
          parent: folder.id,
          mixedValue: 42,
          linkedFolder: folder.id,
          labels: ['campaign'],
        },
      })
      const config = payload.collections[incompatibleNumbers].config
      const originalFilter = config.admin.baseFilter
      try {
        for (const baseFilter of [
          { linkedFolder: { equals: folder.id } },
          { labels: { contains: 'campaign' } },
        ]) {
          config.admin.baseFilter = () => baseFilter
          await expect(
            getJoinedHierarchyDocuments({
              collectionSlug: incompatibleFolders,
              parentID: folder.id,
              req,
            }),
          ).resolves.toMatchObject({ totalDocs: 1 })
        }
        config.admin.baseFilter = () => ({ linkedDocument: { exists: false } })
        await expect(
          getJoinedHierarchyDocuments({
            collectionSlug: incompatibleFolders,
            parentID: folder.id,
            req,
          }),
        ).resolves.toBeUndefined()
      } finally {
        config.admin.baseFilter = originalFilter
      }
    },
  )

  test.options(
    'should validate searched fields only in the selected collection without bypassing its access',
    { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        overrideAccess: true,
        collection: folders,
        data: { name: 'Readable titles' },
      })
      const page = await payload.create({
        overrideAccess: true,
        collection: pages,
        data: {
          '_h_joined-folders': folder.id,
          scope: 'public',
          title: 'Campaign',
          visible: true,
        },
      })
      const asset = await payload.create({
        overrideAccess: true,
        collection: media,
        data: {
          '_h_joined-folders': folder.id,
          scope: 'public',
          summary: 'Gallery',
          title: 'Private title',
          visible: true,
        },
      })
      const title = payload.collections[media].config.flattenedFields.find(
        (field) => field.name === 'title',
      )
      if (!title) {
        throw new Error('Missing media title')
      }
      const originalAccess = title.access
      title.access = { ...originalAccess, read: () => false }
      try {
        const result = await getJoinedHierarchyDocuments({
          collectionSlug: folders,
          parentID: folder.id,
          req,
          search: 'Campaign',
          typeFilter: [pages],
        })
        expect(result?.docs.map((doc) => doc.id)).toEqual([page.id])
        const mixed = await payload.findByID({
          collection: folders,
          id: folder.id,
          overrideAccess: false,
          req,
          joins: {
            _h_contents: {
              where: {
                or: [
                  { and: [{ relationTo: { equals: pages } }, { title: { equals: 'Campaign' } }] },
                  { and: [{ relationTo: { equals: media } }, { summary: { equals: 'Gallery' } }] },
                ],
              },
            },
          },
        })
        expect(
          mixed._h_contents?.docs
            ?.map((doc) => (typeof doc.value === 'object' ? doc.value.id : doc.value))
            .sort(),
        ).toEqual([page.id, asset.id].sort())
        await expect(
          getJoinedHierarchyDocuments({
            collectionSlug: folders,
            parentID: folder.id,
            req,
            search: 'Campaign',
          }),
        ).rejects.toThrow(QueryError)

        await expect(
          getJoinedHierarchyDocuments({
            collectionSlug: folders,
            parentID: folder.id,
            req,
            search: 'Campaign',
            typeFilter: [media],
          }),
        ).rejects.toThrow(QueryError)
      } finally {
        title.access = originalAccess
      }
    },
  )

  test.options(
    'should read latest draft membership and titles alongside unversioned documents',
    { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const previous = await payload.create({
        collection: folders,
        data: { name: 'Previous' },
        overrideAccess: true,
      })
      const destination = await payload.create({
        collection: folders,
        data: { name: 'Destination' },
        draft: true,
        overrideAccess: true,
      })
      const page = await payload.create({
        collection: pages,
        data: {
          '_h_joined-folders': previous.id,
          _status: 'published',
          scope: 'public',
          title: 'Published title',
          visible: true,
        },
        overrideAccess: true,
      })
      await payload.update({
        id: page.id,
        collection: pages,
        data: { '_h_joined-folders': destination.id, title: 'Latest draft title' },
        draft: true,
        overrideAccess: true,
      })
      const unversioned = await payload.create({
        collection: media,
        data: {
          '_h_joined-folders': destination.id,
          scope: 'public',
          title: 'Unversioned document',
          visible: true,
        },
        overrideAccess: true,
      })

      const result = await getJoinedHierarchyDocuments({
        collectionSlug: folders,
        parentID: destination.id,
        req,
      })
      expect(result?.totalDocs).toBe(2)
      expect(result?.docs.map(({ id, title }) => ({ id, title }))).toEqual([
        { id: unversioned.id, title: 'Unversioned document' },
        { id: page.id, title: 'Latest draft title' },
      ])
      const oldFolder = await getJoinedHierarchyDocuments({
        collectionSlug: folders,
        parentID: previous.id,
        req,
      })
      expect(oldFolder?.totalDocs).toBe(0)
    },
  )

  test.options(
    'should count and page visible mixed documents through folder and tag memberships',
    {
      db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter),
    },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        overrideAccess: true,
        collection: folders,
        data: { name: 'Editorial' },
      })
      const tag = await payload.create({
        overrideAccess: true,
        collection: tags,
        data: { name: 'Featured' },
      })
      const otherTag = await payload.create({
        overrideAccess: true,
        collection: tags,
        data: { name: 'Other' },
      })
      const topic = await payload.create({
        overrideAccess: true,
        collection: topics,
        data: { name: 'Education' },
      })

      const limit = DEFAULT_HIERARCHY_LIST_LIMIT
      const visibleTitles = Array.from({ length: limit + 1 }, (_, index) => `Visible ${index}`)
      const createDocument = (title: string, minute: number, scope = 'public', visible = true) => {
        const timestamp = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString()
        return payload.create({
          overrideAccess: true,
          collection: minute % 2 === 0 ? pages : media,
          data: {
            '_h_joined-folders': folder.id,
            '_h_joined-tags': [tag.id, otherTag.id],
            createdAt: timestamp,
            scope,
            title,
            topicParent: [topic.id],
            updatedAt: timestamp,
            visible,
          },
        })
      }

      for (const [index, title] of visibleTitles.entries()) {
        await createDocument(title, index)
      }
      await createDocument('Excluded by Admin', 40, 'private')
      await createDocument('Excluded by read access', 41, 'public', false)
      const trashed = await createDocument('Excluded by trash', 42)
      await payload.update({
        collection: pages,
        id: trashed.id,
        data: { deletedAt: new Date().toISOString() },
        overrideAccess: true,
      })
      await payload.create({
        overrideAccess: true,
        collection: media,
        data: {
          '_h_joined-tags': [otherTag.id],
          scope: 'public',
          title: 'Other tag',
          visible: true,
        },
      })

      for (const [collectionSlug, parentID] of [
        [folders, folder.id],
        [tags, tag.id],
        [topics, topic.id],
      ] as const) {
        const first = await getJoinedHierarchyDocuments({ collectionSlug, parentID, req })
        const second = await getJoinedHierarchyDocuments({ collectionSlug, page: 2, parentID, req })
        const expected = [...visibleTitles].reverse()

        expect(first?.docs.map((doc) => doc.title)).toEqual(expected.slice(0, limit))
        expect(second?.docs.map((doc) => doc.title)).toEqual(expected.slice(limit))
        expect([first?.totalDocs, second?.totalDocs]).toEqual([limit + 1, limit + 1])
        expect([first?.hasNextPage, second?.hasNextPage]).toEqual([true, false])

        const filtered = await getJoinedHierarchyDocuments({
          collectionSlug,
          parentID,
          req,
          search: 'Visible 1',
          typeFilter: [pages],
        })

        expect(filtered?.docs.map((doc) => doc.title)).toEqual([
          'Visible 18',
          'Visible 16',
          'Visible 14',
          'Visible 12',
          'Visible 10',
        ])
        expect(filtered?.totalDocs).toBe(5)
      }
    },
  )

  for (const canRead of [true, false]) {
    test.options(
      `should ${canRead ? 'allow' : 'reject'} joined reads when the relationship read callback ${canRead ? 'allows' : 'denies'} access`,
      { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
      async ({ payload }) => {
        const req = await createRequest(payload)
        const folder = await payload.create({
          collection: folders,
          data: { name: 'Campaigns' },
          overrideAccess: true,
        })
        const document = await payload.create({
          collection: pages,
          data: {
            '_h_joined-folders': folder.id,
            scope: 'public',
            title: 'Campaign',
            visible: true,
          },
          overrideAccess: true,
        })
        const joinOnField = payload.collections[pages].config.flattenedFields.find(
          (field) => field.name === '_h_joined-folders',
        )
        if (!joinOnField) {
          throw new Error('Missing joined folder relationship field')
        }

        const originalAccess = joinOnField.access
        joinOnField.access = { ...originalAccess, read: () => canRead }

        try {
          const result = getJoinedHierarchyDocuments({
            collectionSlug: folders,
            parentID: folder.id,
            req,
          })

          if (canRead) {
            await expect(result).resolves.toMatchObject({
              docs: [{ id: document.id }],
              totalDocs: 1,
            })
          } else {
            await expect(result).rejects.toThrow(QueryError)
          }
        } finally {
          joinOnField.access = originalAccess
        }
      },
    )
  }

  test.options(
    'should resolve custom and disabled document URLs from readable document fields',
    { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        collection: folders,
        data: { name: 'Campaigns' },
        overrideAccess: true,
      })
      payload.collections[pages].config.admin.formatDocURL = ({ defaultURL, doc, viewType }) => {
        if (doc.summary === 'disabled') {
          return null
        }
        return viewType === 'hierarchy' && doc.scope === 'public'
          ? `/campaigns/${String(doc.summary)}`
          : defaultURL
      }

      for (const summary of ['spring', 'disabled']) {
        await payload.create({
          collection: pages,
          data: {
            '_h_joined-folders': folder.id,
            scope: 'public',
            summary,
            title: summary,
            visible: true,
          },
          overrideAccess: true,
        })
      }
      const defaultDocument = await payload.create({
        collection: media,
        data: {
          '_h_joined-folders': folder.id,
          scope: 'public',
          title: 'Default URL',
          visible: true,
        },
        overrideAccess: true,
      })

      const result = await getJoinedHierarchyDocuments({
        collectionSlug: folders,
        parentID: folder.id,
        req,
      })

      expect(result?.totalDocs).toBe(3)
      expect(
        Object.fromEntries(result?.docs.map((doc) => [doc.title, doc._documentURL]) ?? []),
      ).toEqual({
        'Default URL': `/admin/collections/${media}/${defaultDocument.id}`,
        disabled: null,
        spring: '/campaigns/spring',
      })
      expect(result?.docs.some((doc) => 'summary' in doc || 'scope' in doc)).toBe(false)
    },
  )

  for (const titleField of ['id', 'rank', 'localizedTitle', 'privateTitle']) {
    test.options(
      `should browse documents using ${titleField} without requiring readable plain-text titles`,
      { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
      async ({ payload }) => {
        const req = await createRequest(payload)
        const folder = await payload.create({
          collection: folders,
          data: { name: 'Campaigns' },
          overrideAccess: true,
        })
        const document = await payload.create({
          collection: pages,
          data: {
            '_h_joined-folders': folder.id,
            localizedTitle: 'English campaign',
            privateTitle: 'Confidential campaign',
            rank: 42,
            scope: 'public',
            title: 'Campaign',
            visible: true,
          },
          overrideAccess: true,
        })
        await payload.update({
          collection: pages,
          id: document.id,
          data: { localizedTitle: 'Campaña de verano' },
          locale: 'es',
          overrideAccess: true,
        })
        for (const slug of [pages, media]) {
          payload.collections[slug].config.admin.useAsTitle = titleField
        }
        req.locale = 'es'

        const result = await getJoinedHierarchyDocuments({
          collectionSlug: folders,
          parentID: folder.id,
          req,
        })

        expect(result?.totalDocs).toBe(1)
        expect(result?.docs[0]?.id).toBe(document.id)
        const expectedTitles: Record<string, unknown> = {
          id: document.id,
          localizedTitle: 'Campaña de verano',
          privateTitle: undefined,
          rank: 42,
        }
        expect(result?.docs[0]?.[titleField]).toBe(expectedTitles[titleField])

        if (titleField === 'id' || titleField === 'rank') {
          const searched = await getJoinedHierarchyDocuments({
            collectionSlug: folders,
            parentID: folder.id,
            req,
            search: titleField === 'id' ? String(document.id) : '42',
          })

          expect(searched?.docs.map((doc) => doc.id)).toEqual([document.id])
          expect(searched?.totalDocs).toBe(1)
        } else if (titleField === 'privateTitle') {
          await expect(
            getJoinedHierarchyDocuments({
              collectionSlug: folders,
              parentID: folder.id,
              req,
              search: 'Confidential',
            }),
          ).rejects.toThrow(QueryError)
        }
      },
    )
  }

  for (const { search, titleField } of [
    { search: 'Campaign', titleField: 'title' },
    { search: 'Brief', titleField: 'summary' },
    { search: 'Campaña', titleField: 'localizedTitle' },
  ]) {
    test.options(
      `should search stored ${titleField} titles before counting joined documents`,
      { db: (adapter) => !databasesWithoutJoinAggregations.includes(adapter) },
      async ({ payload }) => {
        const req = await createRequest(payload)
        const folder = await payload.create({
          collection: folders,
          data: { name: 'Campaigns' },
          overrideAccess: true,
        })
        const matchingDocument = await payload.create({
          collection: pages,
          data: {
            '_h_joined-folders': folder.id,
            localizedTitle: 'English campaign',
            scope: 'public',
            summary: 'Brief for launch',
            title: 'Campaign launch',
            visible: true,
          },
          overrideAccess: true,
        })
        await payload.update({
          collection: pages,
          id: matchingDocument.id,
          data: { localizedTitle: 'Campaña de verano' },
          locale: 'es',
          overrideAccess: true,
        })
        await payload.create({
          collection: media,
          data: {
            '_h_joined-folders': folder.id,
            localizedTitle: 'Unrelated',
            scope: 'public',
            summary: 'Unrelated',
            title: 'Unrelated',
            visible: true,
          },
          overrideAccess: true,
        })
        for (const slug of [pages, media]) {
          payload.collections[slug].config.admin.useAsTitle = titleField
        }
        req.locale = 'es'

        const result = await getJoinedHierarchyDocuments({
          collectionSlug: folders,
          parentID: folder.id,
          req,
          search,
        })

        expect(result?.docs.map((doc) => doc.id)).toEqual([matchingDocument.id])
        expect(result?.totalDocs).toBe(1)
        expect(result?.hasNextPage).toBe(false)
      },
    )
  }

  test.options(
    'should fall back when the adapter disables join aggregation',
    {
      db: (adapter) => databasesWithoutJoinAggregations.includes(adapter),
    },
    async ({ payload }) => {
      const req = await createRequest(payload)
      const folder = await payload.create({
        collection: folders,
        data: { name: 'Editorial' },
        overrideAccess: true,
      })

      await expect(
        getJoinedHierarchyDocuments({ collectionSlug: folders, parentID: folder.id, req }),
      ).resolves.toBeUndefined()
    },
  )

  test('should keep unrestricted child folders visible when filtering by type', async ({
    payload,
  }) => {
    const req = await createRequest(payload)
    const { config } = payload.collections[folders]
    const parent = await payload.create({
      overrideAccess: true,
      collection: folders,
      data: { name: 'Editorial' },
    })
    await payload.create({
      overrideAccess: true,
      collection: folders,
      data: { '_h_joined-folders': parent.id, name: 'Unrestricted' },
    })
    await payload.create({
      overrideAccess: true,
      collection: folders,
      data: { '_h_joined-folders': parent.id, hierarchyType: [media], name: 'Media only' },
    })
    await payload.create({
      overrideAccess: true,
      collection: folders,
      data: { '_h_joined-folders': parent.id, hierarchyType: [pages], name: 'Pages only' },
    })

    const result = await handleHierarchy({
      collectionConfig: config,
      collectionSlug: folders,
      parentId: parent.id,
      req,
      typeFilter: [media],
      user: req.user,
    })

    expect(result.childrenData.docs.map((doc) => doc.name).sort()).toEqual([
      'Media only',
      'Unrestricted',
    ])
  })
})

async function createRequest(payload: Payload) {
  const user = await payload.create({
    overrideAccess: true,
    collection: 'users',
    data: { email: 'editor@example.com', password: 'password' },
  })
  return createPayloadRequest({ payload, user: { ...user, collection: 'users' } })
}
