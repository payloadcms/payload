import type { Payload, PayloadRequest } from 'payload'

import {
  createPayloadRequest,
  defaultBranchMergeValidation,
  Forbidden,
  getAccessResults,
} from 'payload'
import { getEntityPermissions } from 'payload/internal'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import { branchChangesSlug, excludedSlug, headerGlobalSlug, postsSlug } from './shared.js'

const branch = 'Halloween Updates'

test.suite('Branching: scheduled merge lock', { config: './config.ts' }, () => {
  test.afterEach(() => {
    hookSpy.afterChange = undefined
    hookSpy.beforeChange = undefined
    hookSpy.beforeMerge = undefined
    hookSpy.branchValidation = undefined
  })

  test('should allow independent edits on an unscheduled branch', async ({ payload }) => {
    const user = await getDevUser({ payload })
    const first = await createPost({ payload })
    const second = await createPost({ payload })

    hookSpy.beforeChange = async () => {
      hookSpy.beforeChange = undefined
      await payload.update({
        id: second.id,
        branch,
        collection: postsSlug,
        data: { title: 'Second edit' },
        user,
      })
    }

    const updated = await payload.update({
      id: first.id,
      branch,
      collection: postsSlug,
      data: { title: 'First edit' },
      user,
    })

    expect(updated.title).toBe('First edit')
    await expect(
      payload.findByID({ id: second.id, branch, collection: postsSlug, user }),
    ).resolves.toMatchObject({ title: 'Second edit' })
  })

  test('should prevent an in-progress update from changing a post after scheduling succeeds', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })
    const post = await createPost({ payload })
    const schedulingReq = await createPayloadRequest({ payload, user })
    let scheduledJobID: number | string | undefined

    // Use a separate request so the job commits independently of the paused update.
    hookSpy.beforeChange = async () => {
      hookSpy.beforeChange = undefined
      const job = await queueMerge({
        payload,
        req: schedulingReq,
        waitUntil: new Date(Date.now() - 60_000),
      })

      scheduledJobID = job.id
    }

    await expect
      .soft(
        payload.update({
          id: post.id,
          branch,
          collection: postsSlug,
          data: { title: 'Late edit' },
          user,
        }),
      )
      .rejects.toMatchObject({ status: expect.toBeOneOf([403, 409]) })

    expect(scheduledJobID).toBeDefined()
    await payload.jobs.runByID({ id: scheduledJobID!, overrideAccess: true })

    const onMain = await payload.findByID({
      id: post.id,
      branch: 'main',
      collection: postsSlug,
      user,
    })

    expect(onMain.title).toBe('Scheduled post')
  })

  test.options(
    'should roll back an edit when a schedule commits during an afterChange hook',
    { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
    async ({ payload }) => {
      const user = await getDevUser({ payload })
      const post = await createPost({ payload })
      const schedulingReq = await createPayloadRequest({ payload, user })

      hookSpy.afterChange = async () => {
        hookSpy.afterChange = undefined
        await queueMerge({ payload, req: schedulingReq })
      }

      await expect(
        payload.update({
          id: post.id,
          branch,
          collection: postsSlug,
          data: { title: 'Uncommitted edit' },
          user,
        }),
      ).rejects.toBeInstanceOf(Forbidden)
      await expect(
        payload.findByID({ id: post.id, branch, collection: postsSlug, user }),
      ).resolves.toMatchObject({ title: 'Scheduled post' })
    },
  )

  test('should prevent an immediate merge when a schedule is accepted during validation', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })
    const post = await createPost({ payload })
    const schedulingReq = await createPayloadRequest({ payload, user })

    hookSpy.branchValidation = async (args) => {
      hookSpy.branchValidation = undefined
      const validation = await defaultBranchMergeValidation(args)

      await queueMerge({ payload, req: schedulingReq })

      return validation
    }

    await expect.soft(payload.branches.merge({ branch, user })).rejects.toMatchObject({
      status: expect.toBeOneOf([403, 409]),
    })

    const jobs = await payload.count({
      collection: 'payload-jobs',
      overrideAccess: true,
      where: { taskSlug: { equals: 'scheduleMerge' } },
    })
    const onMain = await payload.findByID({
      id: post.id,
      branch: 'main',
      collection: postsSlug,
      disableErrors: true,
      user,
    })

    expect(jobs.totalDocs).toBe(1)
    expect(onMain).toBeNull()
  })

  test('should refuse to queue a merge once an immediate merge has started', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })
    const post = await createPost({ payload })
    const schedulingReq = await createPayloadRequest({ payload, user })

    hookSpy.beforeMerge = async () => {
      await expect(queueMerge({ payload, req: schedulingReq })).rejects.toMatchObject({
        status: 409,
      })
    }

    await payload.branches.merge({ branch, user })

    const jobs = await payload.count({
      collection: 'payload-jobs',
      overrideAccess: true,
      where: { taskSlug: { equals: 'scheduleMerge' } },
    })
    const onMain = await payload.findByID({ id: post.id, collection: postsSlug, user })

    expect(jobs.totalDocs).toBe(0)
    expect(onMain.title).toBe('Scheduled post')
  })

  test('should revoke write permissions after scheduling on the same request', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })
    const req = await createPayloadRequest({ branch, payload, user })
    const before = await getAccessResults({ req })

    expect(before.collections?.[postsSlug]?.update).toBe(true)
    await queueMerge({ payload, req })

    const after = await getAccessResults({ req })

    expect(after.collections?.[postsSlug]?.update).toBeFalsy()
  })

  test('should restore write permissions after canceling on the same request', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })
    const req = await createPayloadRequest({ branch, payload, user })
    const job = await queueMerge({ payload, req })
    const before = await getAccessResults({ req })

    expect(before.collections?.[postsSlug]?.update).toBeFalsy()
    await payload.jobs.cancelByID({ id: job.id, req })

    const after = await getAccessResults({ req })

    expect(after.collections?.[postsSlug]?.update).toBe(true)
  })

  test('should prevent changes to every document even when only one change is scheduled', async ({
    payload,
  }) => {
    const post = await createPost({ payload })
    const selected = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      where: { branch: { equals: branch } },
    })
    const other = await createPost({ payload })

    await queueMerge({ changes: [String(selected.docs[0]!.id)], payload })

    await expect(
      payload.update({
        id: other.id,
        branch,
        collection: postsSlug,
        data: { title: 'Changed' },
        overrideAccess: true,
      }),
    ).rejects.toBeInstanceOf(Forbidden)
    await expect(
      payload.findByID({
        id: post.id,
        branch,
        collection: postsSlug,
        overrideAccess: true,
      }),
    ).resolves.toMatchObject({ title: 'Scheduled post' })
  })

  test('should reject new documents until the last schedule is canceled', async ({ payload }) => {
    const first = await queueMerge({ payload })
    const last = await queueMerge({ payload })

    await payload.delete({ id: first.id, collection: 'payload-jobs', overrideAccess: true })
    await expect(createPost({ payload })).rejects.toBeInstanceOf(Forbidden)

    await payload.delete({ id: last.id, collection: 'payload-jobs', overrideAccess: true })
    await expect(createPost({ payload })).resolves.toHaveProperty('id')
  })

  test('should recheck a schedule after permissions were read on the same request', async ({
    payload,
  }) => {
    const req = await createPayloadRequest({ branch, payload })

    await getAccessResults({ req })
    await queueMerge({ payload })
    await expect(
      payload.updateGlobal({
        slug: headerGlobalSlug,
        branch,
        data: { navLabel: 'Updated' },
        overrideAccess: true,
        req,
      }),
    ).rejects.toBeInstanceOf(Forbidden)
  })

  test('should deny create and delete when permissions are checked without update', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })

    await queueMerge({ payload })

    const permissions = await getEntityPermissions({
      blockReferencesPermissions: {} as Parameters<
        typeof getEntityPermissions
      >[0]['blockReferencesPermissions'],
      entity: payload.collections[postsSlug].config,
      entityType: 'collection',
      fetchData: false,
      operations: ['create', 'delete'],
      req: await createPayloadRequest({ branch, payload, user }),
    })

    expect(permissions.create?.permission).toBe(false)
    expect(permissions.delete?.permission).toBe(false)
  })

  test('should prevent deletion on a scheduled branch', async ({ payload }) => {
    const post = await createPost({ payload })

    await queueMerge({ payload })
    await expect(
      payload.delete({
        id: post.id,
        branch,
        collection: postsSlug,
        overrideAccess: true,
      }),
    ).rejects.toBeInstanceOf(Forbidden)
  })

  test('should keep globals read-only when the merge is due but has not run', async ({
    payload,
  }) => {
    await queueMerge({ payload, waitUntil: new Date(Date.now() - 60_000) })

    await expect(
      payload.updateGlobal({
        slug: headerGlobalSlug,
        branch,
        data: { navLabel: 'Updated' },
        overrideAccess: true,
      }),
    ).rejects.toBeInstanceOf(Forbidden)
  })

  test('should prevent discarding pending changes on a scheduled branch', async ({ payload }) => {
    await createPost({ payload })
    await queueMerge({ payload })
    await expect(payload.branches.discard({ branch, overrideAccess: true })).rejects.toBeInstanceOf(
      Forbidden,
    )
  })

  test('should permit a preview but prevent an immediate merge on a scheduled branch', async ({
    payload,
  }) => {
    await createPost({ payload })
    await queueMerge({ payload })

    await expect(
      payload.branches.merge({ branch, dryRun: true, overrideAccess: true }),
    ).resolves.toMatchObject({ canMerge: true })
    await expect(payload.branches.merge({ branch, overrideAccess: true })).rejects.toBeInstanceOf(
      Forbidden,
    )
  })

  test('should limit write permissions only for content on the scheduled branch', async ({
    payload,
  }) => {
    const user = await getDevUser({ payload })

    await queueMerge({ payload })

    const req = await createPayloadRequest({ branch, payload, user })
    const permissions = await getAccessResults({ req })
    const posts = permissions.collections?.[postsSlug]

    expect(posts?.read).toBe(true)
    expect(posts?.create).toBeFalsy()
    expect(posts?.update).toBeFalsy()
    expect(posts?.delete).toBeFalsy()
    expect(permissions.globals?.[headerGlobalSlug]?.read).toBe(true)
    expect(permissions.globals?.[headerGlobalSlug]?.update).toBeFalsy()
    expect(permissions.collections?.[excludedSlug]?.update).toBe(true)
    for (const name of ['main', 'Q4 Campaign']) {
      await expect(
        payload.create({
          branch: name,
          collection: postsSlug,
          data: { _branch: name, title: 'Unscheduled' },
          user,
        }),
      ).resolves.toHaveProperty('id')
    }
  })

  for (const [outcome, state] of [
    ['fails permanently', { hasError: true }],
    ['completes', { completedAt: new Date().toISOString() }],
  ] as const) {
    test(`should release the lock when a job ${outcome}`, async ({ payload }) => {
      const job = await queueMerge({ payload })

      await payload.update({
        id: job.id,
        collection: 'payload-jobs',
        data: state,
        overrideAccess: true,
      })
      await expect(createPost({ payload })).resolves.toHaveProperty('id')
    })
  }
})

function createPost({ payload }: { payload: Payload }) {
  return payload.create({
    branch,
    collection: postsSlug,
    data: { _branch: branch, title: 'Scheduled post' },
    overrideAccess: true,
  })
}

async function getDevUser({ payload }: { payload: Payload }) {
  const { docs } = await payload.find({
    collection: 'users',
    overrideAccess: true,
    where: { email: { equals: devUser.email } },
  })

  return { ...docs[0]!, collection: 'users' } as const
}

function queueMerge({
  changes,
  payload,
  req,
  waitUntil = new Date('2030-12-31'),
}: {
  changes?: string[]
  payload: Payload
  req?: PayloadRequest
  waitUntil?: Date
}) {
  return payload.jobs.queue({
    input: {
      branch,
      changes,
      user: req?.user ? { relationTo: req.user.collection, value: req.user.id } : undefined,
    },
    overrideAccess: !req,
    req,
    task: 'scheduleMerge',
    waitUntil,
  })
}
