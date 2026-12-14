import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { searchSlug } from './search.config.js'
import { branchesSlug, excludedSlug, postsSlug } from './shared.js'

test.suite('Search with content branching', { config: './search.config.ts' }, () => {
  test('should exclude the configured search slug and preserve existing exclusions', ({
    config,
  }) => {
    const { branchableCollections } = config.branching

    expect(branchableCollections.has(postsSlug)).toBe(true)
    expect(branchableCollections.has(excludedSlug)).toBe(false)
    expect(branchableCollections.has(searchSlug)).toBe(false)
  })

  test('should preview a new indexed post without requiring search create access', async ({
    payload,
  }) => {
    const editor = await payload.create({
      collection: 'users',
      data: devUser,
      overrideAccess: true,
    })
    const user = { ...editor, collection: 'users' } as const
    const branch = 'release'
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const post = await payload.create({
      branch,
      collection: postsSlug,
      data: { _branch: branch, title: 'Release notes' },
      user,
    })

    const preview = await payload.branches.merge({ branch, dryRun: true, user })
    expect(preview.blocked).toEqual([])
    expect(preview.canMerge).toBe(true)
    expect(preview.mergeable).toMatchObject([{ collectionSlug: postsSlug, docID: post.id }])
  })

  test('should merge an edit to an existing post without merging its search entry', async ({
    payload,
  }) => {
    const editor = await payload.create({
      collection: 'users',
      data: devUser,
      overrideAccess: true,
    })
    const user = { ...editor, collection: 'users' } as const
    const post = await payload.create({
      collection: postsSlug,
      data: { _branch: 'main', title: 'Release notes' },
      user,
    })
    const branch = 'release'
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    await payload.update({
      id: post.id,
      branch,
      collection: postsSlug,
      data: { title: 'Updated release notes' },
      user,
    })

    const result = await payload.branches.merge({ branch, user })
    expect(result.mergeable).toMatchObject([{ collectionSlug: postsSlug, docID: post.id }])
    expect(await payload.findByID({ id: post.id, collection: postsSlug, user })).toMatchObject({
      title: 'Updated release notes',
    })
  })
})
