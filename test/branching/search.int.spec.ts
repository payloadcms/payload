import type { Payload } from 'payload'

import { createPayloadRequest, initTransaction, killTransaction } from 'payload'
import { stringify } from 'qs-esm'
import { expect } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { devUser } from '../credentials.js'
import { searchSlug } from './search.config.js'
import { branchesSlug, excludedSlug, pagesSlug, postsSlug } from './shared.js'

async function createReleaseBranch({ payload }: { payload: Payload }) {
  const editor = await payload.create({ collection: 'users', data: devUser, overrideAccess: true })
  const user = { ...editor, collection: 'users' } as const
  const branch = 'release'
  const branchDoc = await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  return { branch, branchDoc, user }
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

  test('should preview and merge a new post and index each locale without search create access', async ({
    payload,
    restClient,
  }) => {
    const { branch, branchDoc, user } = await createReleaseBranch({ payload })
    const post = await payload.create({
      branch,
      collection: postsSlug,
      data: { _branch: branch, title: 'Release notes' },
      user,
    })

    await payload.update({
      id: post.id,
      branch,
      collection: postsSlug,
      data: { title: 'Notas de la versión' },
      locale: 'es',
      user,
    })
    expect(await readSearchEntries({ restClient })).toEqual([])

    await restClient.login({ slug: 'users' })
    const path = `/${branchesSlug}/${branchDoc.id}/merge` as const
    const previewResponse = await restClient.POST(path, {
      auth: true,
      body: JSON.stringify({ dryRun: true }),
    })
    expect(previewResponse.status).toBe(200)
    const preview = await previewResponse.json()
    expect(preview.blocked).toEqual([])
    expect(preview.canMerge).toBe(true)
    expect(preview.mergeable).toMatchObject([{ collectionSlug: postsSlug, docID: post.id }])
    expect(await readSearchEntries({ restClient })).toEqual([])

    const mergeResponse = await restClient.POST(path, { auth: true, body: '{}' })
    expect(mergeResponse.status).toBe(200)
    const result = await mergeResponse.json()
    expect(result.merged).toMatchObject([{ collectionSlug: postsSlug, docID: post.id }])
    const index = await restClient.GET(`/${searchSlug}`, { query: { depth: 0, locale: 'all' } })
    expect(index.status).toBe(200)
    expect((await index.json()).docs).toMatchObject([
      {
        doc: { relationTo: postsSlug, value: post.id },
        title: { en: 'Release notes', es: 'Notas de la versión' },
      },
    ])
  })

  test('should index the published title when a new page also has a later draft', async ({
    payload,
    restClient,
  }) => {
    const { branch, user } = await createReleaseBranch({ payload })
    const page = await payload.create({
      branch,
      collection: pagesSlug,
      data: { _branch: branch, _status: 'published', title: 'Published release' },
      user,
    })
    await payload.update({
      id: page.id,
      branch,
      collection: pagesSlug,
      data: { _status: 'draft', title: 'Next release' },
      draft: true,
      user,
    })

    await payload.branches.merge({ branch, user })
    expect(
      await payload.findByID({ id: page.id, collection: pagesSlug, draft: true, user }),
    ).toMatchObject({
      title: 'Next release',
    })
    expect(await readSearchEntries({ restClient })).toMatchObject([{ title: 'Published release' }])
  })

  test.options(
    'should leave search untouched when the caller rolls back a new post merge',
    { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
    async ({ payload, restClient }) => {
      const { branch, user } = await createReleaseBranch({ payload })
      await payload.create({
        branch,
        collection: postsSlug,
        data: { _branch: branch, title: 'Uncommitted release' },
        user,
      })
      const req = await createPayloadRequest({ payload, user })
      try {
        expect(await initTransaction(req)).toBe(true)
        const result = await payload.branches.merge({ branch, req })
        expect(result.merged).toHaveLength(1)
      } finally {
        await killTransaction(req)
      }
      expect(await readSearchEntries({ restClient })).toEqual([])
      expect((await payload.count({ collection: postsSlug, user })).totalDocs).toBe(0)
    },
  )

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
