import type { Payload } from 'payload'

import { stringify } from 'qs-esm'
import { expect } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { searchSlug } from './search.config.js'
import { branchesSlug, excludedSlug, postsSlug } from './shared.js'

async function createReleaseBranch({ payload }: { payload: Payload }) {
  const editor = await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  const user = { ...editor, collection: 'users' } as const
  const branch = 'release'
  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  return { branch, user }
}

async function readSearchEntries({ restClient }: { restClient: RESTClient }) {
  const response = await restClient.GET(`/${searchSlug}`, { query: { depth: 0 } })
  expect(response.status).toBe(200)
  return (await response.json()).docs
}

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
    restClient,
  }) => {
    const { branch, user } = await createReleaseBranch({ payload })
    const post = await payload.create({
      branch,
      collection: postsSlug,
      data: { _branch: branch, title: 'Release notes' },
      user,
    })

    expect(await readSearchEntries({ restClient })).toEqual([])

    const preview = await payload.branches.merge({ branch, dryRun: true, user })
    expect(preview.blocked).toEqual([])
    expect(preview.canMerge).toBe(true)
    expect(preview.mergeable).toMatchObject([{ collectionSlug: postsSlug, docID: post.id }])
  })

  test('should merge an edit to an existing post without merging its search entry', async ({
    payload,
    restClient,
  }) => {
    const { branch, user } = await createReleaseBranch({ payload })
    const post = await payload.create({
      collection: postsSlug,
      data: { _branch: 'main', title: 'Release notes' },
      user,
    })
    await payload.update({
      id: post.id,
      branch,
      collection: postsSlug,
      data: { title: 'Updated release notes' },
      user,
    })

    expect(await readSearchEntries({ restClient })).toMatchObject([{ title: 'Release notes' }])

    const result = await payload.branches.merge({ branch, user })
    expect(result.mergeable).toMatchObject([{ collectionSlug: postsSlug, docID: post.id }])
    expect(await payload.findByID({ id: post.id, collection: postsSlug, user })).toMatchObject({
      title: 'Updated release notes',
    })
    expect(await readSearchEntries({ restClient })).toMatchObject([
      { title: 'Updated release notes' },
    ])
  })

  test('should remove the shared result only after a branch deletion merges into main', async ({
    payload,
    restClient,
  }) => {
    const { branch, user } = await createReleaseBranch({ payload })
    const post = await payload.create({
      collection: postsSlug,
      data: { _branch: 'main', title: 'Release notes' },
      user,
    })
    await payload.delete({ id: post.id, branch, collection: postsSlug, user })
    expect(await readSearchEntries({ restClient })).toMatchObject([{ title: 'Release notes' }])

    const result = await payload.branches.merge({ branch, user })
    expect(result.canMerge).toBe(true)
    expect(await readSearchEntries({ restClient })).toEqual([])
  })

  test('should index main writes to an excluded source even when the request names a branch', async ({
    payload,
    restClient,
  }) => {
    const { branch, user } = await createReleaseBranch({ payload })
    const source = await payload.create({ branch, collection: excludedSlug, data: {}, user })
    expect(await readSearchEntries({ restClient })).toMatchObject([
      { doc: { relationTo: excludedSlug, value: source.id } },
    ])

    await payload.delete({ id: source.id, branch, collection: excludedSlug, user })
    expect(await readSearchEntries({ restClient })).toEqual([])
  })

  test('should reject a reindex using branch content before it replaces shared entries', async ({
    payload,
    restClient,
  }) => {
    const { branch, user } = await createReleaseBranch({ payload })
    await payload.create({
      collection: postsSlug,
      data: { _branch: 'main', title: 'Release notes' },
      user,
    })
    await restClient.login({ slug: 'users' })
    const entries = await readSearchEntries({ restClient })
    expect(entries).toMatchObject([{ title: 'Release notes' }])

    const query = stringify({ branch }, { addQueryPrefix: true })
    const response = await restClient.POST(`/${searchSlug}/reindex${query}`, {
      auth: true,
      body: JSON.stringify({ collections: [postsSlug] }),
    })
    expect(response.status).toBe(400)
    expect(await readSearchEntries({ restClient })).toEqual(entries)
  })
})
