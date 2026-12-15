import type { Payload } from 'payload'

import { createPayloadRequest, Forbidden, getAccessResults } from 'payload'
import { getEntityPermissions } from 'payload/internal'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { branchChangesSlug, excludedSlug, headerGlobalSlug, postsSlug } from './shared.js'

const branch = 'Halloween Updates'

test.suite('Branching: scheduled merge lock', { config: './config.ts' }, () => {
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
  waitUntil = new Date('2030-12-31'),
}: {
  changes?: string[]
  payload: Payload
  waitUntil?: Date
}) {
  return payload.jobs.queue({
    input: { branch, changes },
    overrideAccess: true,
    task: 'scheduleMerge',
    waitUntil,
  })
}
