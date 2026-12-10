import type { Payload } from 'payload'

import {
  commitTransaction,
  createPayloadRequest,
  Forbidden,
  initTransaction,
  killTransaction,
} from 'payload'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { createBranchEditor } from '../branching/createBranchEditor.js'
import { loginBranchUser } from '../branching/loginBranchUser.js'
import { branchChangesSlug, branchesSlug, categoriesSlug, postsSlug } from '../branching/shared.js'

const branch = 'indexed-post'

async function createIndexedPostOnBranch({ payload }: { payload: Payload }) {
  const user = await loginBranchUser({ payload })
  const branchDoc = await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const category = await payload.create({
    branch,
    collection: categoriesSlug,
    data: { _branch: branch, name: 'News' },
    user,
  })
  const post = await payload.create({
    branch,
    collection: postsSlug,
    data: { _branch: branch, _status: 'published', category: category.id, title: 'News' },
    locale: 'en',
    user,
  })

  for (const [locale, title] of [
    ['fr', 'Actualités'],
    ['de', 'Nachrichten'],
  ] as const) {
    await payload.update({
      id: post.id,
      branch,
      collection: postsSlug,
      data: { _status: 'published', title },
      locale,
      user,
    })
  }

  return { branchDoc, category, post, user }
}

test.suite('Branch merges with the Search plugin', { config: './config.ts' }, () => {
  test('should preview an indexed post without direct create access to search', async ({
    payload,
  }) => {
    const { post, user } = await createIndexedPostOnBranch({ payload })

    const preview = await payload.branches.merge({ branch, dryRun: true, user })

    expect(preview).toMatchObject({ blocked: [], canMerge: true, validationErrors: [] })
    expect(preview.mergeable).toContainEqual(
      expect.objectContaining({ collectionSlug: postsSlug, docID: post.id }),
    )
    expect((await payload.count({ collection: postsSlug, user })).totalDocs).toBe(0)
    expect((await payload.count({ collection: 'search', user })).totalDocs).toBe(0)
  })

  test('should merge the published post and index it once on main', async ({ payload }) => {
    const { branchDoc, category, post, user } = await createIndexedPostOnBranch({ payload })

    const result = await payload.branches.merge({ branch, closeBranch: true, user })

    expect(result).toMatchObject({ blocked: [], canMerge: true, validationErrors: [] })
    const mergedPost = await payload.findByID({
      id: post.id,
      collection: postsSlug,
      depth: 0,
      locale: 'all',
      user,
    })
    expect(mergedPost).toMatchObject({
      _status: { en: 'published', fr: 'published', de: 'published' },
      category: category.id,
      title: { en: 'News', fr: 'Actualités', de: 'Nachrichten' },
    })
    const index = await payload.find({ collection: 'search', depth: 0, locale: 'all', user })
    expect(index.docs).toMatchObject([
      {
        doc: { relationTo: postsSlug, value: post.id },
        title: { en: 'Index: News', fr: 'Index: Actualités', de: 'Index: Nachrichten' },
      },
    ])
    expect(
      await payload.findByID({ id: branchDoc.id, collection: branchesSlug, user }),
    ).toMatchObject({ status: 'closed' })

    await expect(
      payload.create({
        collection: 'search',
        data: { doc: { relationTo: postsSlug, value: post.id } },
        user,
      }),
    ).rejects.toBeInstanceOf(Forbidden)
  })

  test.options(
    'should index a merged post only after its caller commits',
    { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
    async ({ payload }) => {
      const { post, user } = await createIndexedPostOnBranch({ payload })
      const req = await createPayloadRequest({ payload, user })
      try {
        expect(await initTransaction(req)).toBe(true)
        await payload.branches.merge({ branch, req })
        expect((await payload.find({ collection: 'search', pagination: false, req })).docs).toEqual(
          [],
        )
        await killTransaction(req)
        expect((await payload.count({ collection: 'search', user })).totalDocs).toBe(0)

        expect(await initTransaction(req)).toBe(true)
        await payload.branches.merge({ branch, req })
        await commitTransaction(req)
        const index = await payload.find({ collection: 'search', depth: 0, user })
        expect(index.docs).toMatchObject([
          { doc: { relationTo: postsSlug, value: post.id }, title: 'Index: News' },
        ])
      } finally {
        if (req.transactionID) {
          await killTransaction(req)
        }
      }
    },
  )

  test('should index only the selected post in a partial merge', async ({ payload }) => {
    const { category, post, user } = await createIndexedPostOnBranch({ payload })
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      where: {
        and: [
          { branch: { equals: branch } },
          { collectionSlug: { in: [postsSlug, categoriesSlug] } },
        ],
      },
    })
    expect(changes.docs).toHaveLength(2)
    await payload.create({
      branch,
      collection: postsSlug,
      data: { _branch: branch, _status: 'published', category: category.id, title: 'Later' },
      user,
    })
    const result = await payload.branches.merge({
      branch,
      changes: changes.docs.map(({ id }) => id),
      user,
    })
    expect(result.canMerge).toBe(true)
    const index = await payload.find({ collection: 'search', depth: 0, user })
    expect(index.docs).toMatchObject([
      { doc: { relationTo: postsSlug, value: post.id }, title: 'Index: News' },
    ])
  })

  test('should share a search priority edit across branches', async ({ payload }) => {
    const { user } = await createIndexedPostOnBranch({ payload })
    await payload.branches.merge({ branch, user })
    const {
      docs: [index],
    } = await payload.find({ collection: 'search', user })
    assert.isDefined(index)

    const edit = 'priority-edit'
    await payload.create({ collection: branchesSlug, data: { name: edit }, user })
    await payload.update({
      id: index.id,
      branch: edit,
      collection: 'search',
      data: { priority: 10 },
      user,
    })

    expect(await payload.findByID({ id: index.id, collection: 'search', user })).toMatchObject({
      priority: 10,
    })
    const changes = await payload.count({
      collection: branchChangesSlug,
      overrideAccess: true,
      where: { branch: { equals: edit } },
    })
    expect(changes.totalDocs).toBe(0)
  })

  test('should keep branch creates, edits and deletes out of search until merge', async ({
    payload,
  }) => {
    const { post, user } = await createIndexedPostOnBranch({ payload })
    expect((await payload.find({ branch, collection: 'search', user })).docs).toEqual([])
    await payload.branches.merge({ branch, closeBranch: true, user })

    const edit = 'edit-indexed-post'
    await payload.create({ collection: branchesSlug, data: { name: edit }, user })
    await payload.update({
      branch: edit,
      collection: postsSlug,
      id: post.id,
      data: { title: 'Branch title' },
      user,
    })
    expect((await payload.find({ branch: edit, collection: 'search', user })).docs).toMatchObject([
      { title: 'Index: News' },
    ])
    await payload.branches.merge({ branch: edit, user })
    expect((await payload.find({ collection: 'search', user })).docs).toMatchObject([
      { title: 'Index: Branch title' },
    ])

    const removal = 'remove-indexed-post'
    await payload.create({ collection: branchesSlug, data: { name: removal }, user })
    await payload.delete({ branch: removal, collection: postsSlug, id: post.id, user })
    expect(
      (await payload.find({ branch: removal, collection: 'search', user })).docs,
    ).toMatchObject([{ title: 'Index: Branch title' }])
    await payload.branches.merge({ branch: removal, user })
    expect((await payload.find({ collection: 'search', user })).docs).toEqual([])
  })

  test('should reindex main content when the request names a branch', async ({
    payload,
    restClient,
  }) => {
    const { post, user } = await createIndexedPostOnBranch({ payload })
    await payload.branches.merge({ branch, user })
    const edit = 'reindex-edits'
    await payload.create({ collection: branchesSlug, data: { name: edit }, user })
    await payload.update({
      branch: edit,
      collection: postsSlug,
      id: post.id,
      data: { title: 'Branch title' },
      user,
    })
    await restClient.login({ slug: 'users' })
    const response = await restClient.POST('/search/reindex?branch=reindex-edits', {
      body: JSON.stringify({ collections: [postsSlug] }),
    })
    expect(response.status).toBe(200)
    expect((await payload.find({ branch: edit, collection: 'search', user })).docs).toMatchObject([
      { title: 'Index: News' },
    ])
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      where: { collectionSlug: { equals: 'search' } },
    })
    expect(changes.docs).toEqual([])
  })

  test('should deny the merge when the caller cannot create the source post', async ({
    payload,
  }) => {
    const { post } = await createIndexedPostOnBranch({ payload })
    const reviewer = await createBranchEditor({ payload })

    const result = await payload.branches.merge({ branch, closeBranch: true, user: reviewer })

    expect(result.canMerge).toBe(false)
    expect(result.blocked).toContainEqual(
      expect.objectContaining({
        collectionSlug: postsSlug,
        docID: post.id,
        operation: 'create',
        reason: 'access',
      }),
    )
    expect(result.merged).toEqual([])
    expect((await payload.count({ collection: postsSlug, user: reviewer })).totalDocs).toBe(0)
  })
})
