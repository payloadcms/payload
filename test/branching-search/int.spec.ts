import type { Payload } from 'payload'

import { Forbidden } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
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
        data: { _branch: 'main', doc: { relationTo: postsSlug, value: post.id } },
        user,
      }),
    ).rejects.toBeInstanceOf(Forbidden)
  })

  test('should index a post when only the source documents are selected', async ({ payload }) => {
    const { post, user } = await createIndexedPostOnBranch({ payload })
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

  test('should replace a pending index record from an older branch with the committed post', async ({
    payload,
  }) => {
    const { branchDoc, post, user } = await createIndexedPostOnBranch({ payload })
    await payload.create({
      branch,
      collection: 'search',
      data: {
        _branch: branch,
        doc: { relationTo: postsSlug, value: post.id },
        title: 'Old branch index',
      },
      overrideAccess: true,
    })
    expect((await payload.find({ branch, collection: 'search', user })).docs).toEqual([])
    const { docs: indexChanges } = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      where: { and: [{ branch: { equals: branch } }, { collectionSlug: { equals: 'search' } }] },
    })
    expect(indexChanges).toHaveLength(1)
    const indexOnly = await payload.branches.merge({
      branch,
      changes: indexChanges.map(({ id }) => id),
      dryRun: true,
      user,
    })
    expect(indexOnly).toMatchObject({
      blocked: [{ collectionSlug: 'search', reason: 'access' }],
      canMerge: false,
    })
    const preview = await payload.branches.merge({ branch, dryRun: true, user })
    expect(preview).toMatchObject({ blocked: [], canMerge: true })
    const result = await payload.branches.merge({ branch, closeBranch: true, user })
    expect(result).toMatchObject({ blocked: [], canMerge: true })
    const index = await payload.find({ collection: 'search', depth: 0, user })
    expect(index.docs).toMatchObject([
      { doc: { relationTo: postsSlug, value: post.id }, title: 'Index: News' },
    ])
    expect(
      await payload.findByID({ id: branchDoc.id, collection: branchesSlug, user }),
    ).toMatchObject({ status: 'closed' })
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
