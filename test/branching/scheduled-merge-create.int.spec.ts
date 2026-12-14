import type { Payload, RequiredDataFromCollectionSlug } from 'payload'

import { revalidatePath } from 'next/cache.js'
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external.js'
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external.js'
import { createPayloadRequest } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import { branchChangesSlug, branchesSlug, branchMergesSlug, postsSlug } from './shared.js'

test.suite('Branching: scheduled merge of a new post', { config: './config.ts' }, () => {
  test.afterEach(() => {
    delete hookSpy.afterChange
    vi.restoreAllMocks()
  })

  test('should merge a new post in a background job with a website revalidation hook', async ({
    payload,
  }) => {
    const { branch, job, post } = await schedulePost({ payload })
    const req = await createPayloadRequest({ payload })

    // A timer registered while rendering the Admin can inherit that render's async storage.
    installRevalidationHook({ phase: 'render' })

    await payload.jobs.runByID({ id: job.id, overrideAccess: true, req })

    expect(req.context.disableRevalidate).toBeUndefined()

    const history = await payload.find({
      collection: branchMergesSlug,
      overrideAccess: true,
      where: { branch: { equals: branch.name } },
    })

    expect(history.docs).toMatchObject([
      {
        changes: [{ docID: String(post.id), docTitle: 'Bread', operation: 'create' }],
        mergedAt: expect.any(String),
        status: 'succeeded',
      },
    ])
    expect(
      await payload.findByID({ id: branch.id, collection: branchesSlug, overrideAccess: true }),
    ).toMatchObject({ status: 'merged' })
    expect(
      await payload.findByID({ id: post.id, collection: postsSlug, overrideAccess: true }),
    ).toMatchObject({ title: 'Bread' })
    expect(
      await payload.count({
        collection: branchChangesSlug,
        overrideAccess: true,
        where: { branch: { equals: branch.name } },
      }),
    ).toMatchObject({ totalDocs: 0 })
  })

  test('should still revalidate the post when the jobs endpoint runs the merge', async ({
    payload,
    restClient,
  }) => {
    const { branch } = await schedulePost({ payload })
    const { token } = await restClient
      .POST('/users/login', {
        body: JSON.stringify({ email: devUser.email, password: devUser.password }),
      })
      .then((res) => res.json())
    const store = installRevalidationHook({ phase: 'action' })

    const response = await restClient.GET('/payload-jobs/run?silent=true', {
      headers: { Authorization: `JWT ${token}` },
    })

    expect(response.status).toBe(200)
    expect(
      await payload.findByID({ id: branch.id, collection: branchesSlug, overrideAccess: true }),
    ).toMatchObject({ status: 'merged' })
    expect(store.pendingRevalidatedTags).toContainEqual(
      expect.objectContaining({ tag: expect.stringContaining('/posts/bread') }),
    )
  })

  test('should respect an explicit request to revalidate from a local runner', async ({
    payload,
  }) => {
    const { job } = await schedulePost({ payload })
    const req = await createPayloadRequest({ context: { disableRevalidate: false }, payload })
    const store = installRevalidationHook({ phase: 'action' })

    await payload.jobs.runByID({ id: job.id, overrideAccess: true, req })

    expect(store.pendingRevalidatedTags).toContainEqual(
      expect.objectContaining({ tag: expect.stringContaining('/posts/bread') }),
    )
  })

  test('should leave the post pending and record a failed attempt when a hook rejects the merge', async ({
    payload,
  }) => {
    const { branch, job, post } = await schedulePost({ payload })

    hookSpy.afterChange = () => {
      throw new Error('Rejected by the post hook')
    }

    await payload.jobs.runByID({ id: job.id, overrideAccess: true, silent: true })

    const failed = await payload.findByID({
      id: job.id,
      collection: 'payload-jobs',
      overrideAccess: true,
    })
    const history = await payload.find({
      collection: branchMergesSlug,
      overrideAccess: true,
      where: { branch: { equals: branch.name } },
    })
    const current = await payload.findByID({
      id: branch.id,
      collection: branchesSlug,
      overrideAccess: true,
    })

    expect(failed.hasError).toBe(true)
    expect(history.docs).toMatchObject([{ status: 'failed', error: 'Rejected by the post hook' }])
    expect(current.status).toBe('open')
    expect(current.mergeProgress).toBeFalsy()
    expect(
      await payload.findByID({
        id: post.id,
        collection: postsSlug,
        overrideAccess: true,
        disableErrors: true,
      }),
    ).toBeNull()
    expect(
      await payload.findByID({
        id: post.id,
        branch: branch.name,
        collection: postsSlug,
        overrideAccess: true,
      }),
    ).toMatchObject({ title: 'Bread' })
    expect(
      await payload.count({
        collection: branchChangesSlug,
        overrideAccess: true,
        where: { branch: { equals: branch.name } },
      }),
    ).toMatchObject({ totalDocs: 1 })
  })
})

function installRevalidationHook({ phase }: { phase: 'action' | 'render' }) {
  const store = {
    incrementalCache: {},
    pendingRevalidatedTags: [],
    route: '/admin/[[...segments]]',
  }

  vi.spyOn(workAsyncStorage, 'getStore').mockReturnValue(
    store as unknown as ReturnType<typeof workAsyncStorage.getStore>,
  )
  vi.spyOn(workUnitAsyncStorage, 'getStore').mockReturnValue({
    phase,
    type: 'request',
  } as ReturnType<typeof workUnitAsyncStorage.getStore>)

  // Mirrors the published-post hook in the website template.
  hookSpy.afterChange = ({ req }) => {
    if (!req.context.disableRevalidate) {
      revalidatePath('/posts/bread')
    }
  }

  return store
}

async function schedulePost({ payload }: { payload: Payload }) {
  const user = (
    await payload.find({
      collection: 'users',
      overrideAccess: true,
      where: { email: { equals: devUser.email } },
    })
  ).docs[0]!
  const branch = await payload.create({
    collection: branchesSlug,
    data: { name: 'bread' },
    overrideAccess: true,
  })
  const post = await payload.create({
    branch: branch.name,
    collection: postsSlug,
    data: { title: 'Bread' } as RequiredDataFromCollectionSlug<typeof postsSlug>,
    overrideAccess: true,
  })
  const job = await payload.jobs.queue({
    input: { branch: branch.name, user: { relationTo: 'users', value: user.id } },
    overrideAccess: true,
    task: 'scheduleMerge',
    waitUntil: new Date(Date.now() - 60_000),
  })

  return { branch, job, post }
}
