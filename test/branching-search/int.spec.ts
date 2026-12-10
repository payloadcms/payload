import type { Payload } from 'payload'

import { Forbidden } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from '../branching/createBranchEditor.js'
import { loginBranchUser } from '../branching/loginBranchUser.js'
import { branchesSlug, categoriesSlug, postsSlug } from '../branching/shared.js'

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
      _status: 'published',
      category: category.id,
      title: { en: 'News', fr: 'Actualités', de: 'Nachrichten' },
    })
    const index = await payload.find({ collection: 'search', depth: 0, user })
    expect(index.docs).toMatchObject([{ doc: { relationTo: postsSlug, value: post.id } }])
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
