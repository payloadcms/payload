import type { Payload } from 'payload'

import { createPayloadRequest } from 'payload'
import { DEFAULT_HIERARCHY_LIST_LIMIT } from 'payload/shared'
import { expect } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports -- Verify the Admin read without exposing its implementation.
import { getJoinedHierarchyDocuments } from '../../packages/ui/src/views/Hierarchy/getJoinedHierarchyDocuments.js'
import { test } from '../__helpers/int/vitest.js'
import {
  joinedFolders as folders,
  joinedMedia as media,
  joinedPages as pages,
  joinedTags as tags,
  joinedTopics as topics,
} from './collections/joined.js'

const databasesWithoutJoinAggregations = ['cosmosdb', 'documentdb', 'firestore']

test.suite('Joined hierarchy documents', { config: './joined.config.ts' }, () => {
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
})

async function createRequest(payload: Payload) {
  const user = await payload.create({
    overrideAccess: true,
    collection: 'users',
    data: { email: 'editor@example.com', password: 'password' },
  })
  return createPayloadRequest({ payload, user: { ...user, collection: 'users' } })
}
