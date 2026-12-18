/* eslint-disable payload/no-relative-monorepo-imports -- Exercise the admin handler against the real Payload fixture. */
import type { Payload } from 'payload'

import { createPayloadRequest, getAccessResults } from 'payload'
import { expect } from 'vitest'

import {
  getUpcomingBranchMergesHandler,
  scheduleMergeHandler,
} from '../../packages/ui/src/utilities/scheduleMergeHandler.js'
import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { branchesSlug } from './shared.js'

const branch = 'Halloween Updates'

test.suite('Branching: confirmed schedule cancellation', { config: './config.ts' }, () => {
  for (const state of ['without a date', 'with an expired processing lease'] as const) {
    test(`should list a queued merge ${state} for cancellation`, async ({ payload }) => {
      const job = await queuePendingMerge({ payload, state })
      const args = await getHandlerArgs({ payload })
      const { docs } = await payload.find({
        collection: branchesSlug,
        req: args.req,
        where: { name: { equals: branch } },
      })
      const upcoming = await getUpcomingBranchMergesHandler({
        ...args,
        branchID: docs[0]!.id,
      })

      expect(upcoming.map(({ id }) => id)).toContain(job.id)
    })

    test(`should cancel a queued merge ${state}`, async ({ payload }) => {
      const job = await queuePendingMerge({ payload, state })
      const args = await getHandlerArgs({ payload })
      const result = await scheduleMergeHandler({ ...args, deleteID: job.id })

      expect(result).toHaveProperty('message')
      await expect(
        payload.findByID({
          id: job.id,
          collection: 'payload-jobs',
          disableErrors: true,
          overrideAccess: true,
        }),
      ).resolves.toBeNull()
    })
  }

  for (const field of ['processingUntil', 'completedAt'] as const) {
    test(`should refuse cancellation after ${field} is set`, async ({ payload }) => {
      const job = await payload.jobs.queue({
        overrideAccess: true,
        task: 'scheduleMerge',
        input: { branch },
        waitUntil: new Date('2030-01-01'),
      })

      await payload.update({
        collection: 'payload-jobs',
        id: job.id,
        data: {
          [field]: new Date(Date.now() + (field === 'processingUntil' ? 60_000 : 0)).toISOString(),
        },
        overrideAccess: true,
      })
      const args = await getHandlerArgs({ payload })
      const result = await scheduleMergeHandler({ ...args, deleteID: job.id })
      const retained = await payload.findByID({
        collection: 'payload-jobs',
        id: job.id,
        overrideAccess: true,
      })

      expect(result).toHaveProperty('error')
      expect(retained.id).toBe(job.id)
    })
  }

  test('should confirm cancellation only when the queued job is deleted', async ({ payload }) => {
    const job = await payload.jobs.queue({
      overrideAccess: true,
      task: 'scheduleMerge',
      input: { branch },
      waitUntil: new Date('2030-01-01'),
    })
    const args = await getHandlerArgs({ payload })
    const result = await scheduleMergeHandler({ ...args, deleteID: job.id })
    const removed = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      disableErrors: true,
      overrideAccess: true,
    })

    expect(result).toHaveProperty('message')
    expect(result).not.toHaveProperty('error')
    expect(removed).toBeNull()
  })
})

async function queuePendingMerge({
  payload,
  state,
}: {
  payload: Payload
  state: 'with an expired processing lease' | 'without a date'
}) {
  const hasExpiredLease = state === 'with an expired processing lease'
  const job = await payload.jobs.queue({
    input: { branch },
    overrideAccess: true,
    task: 'scheduleMerge',
    waitUntil: hasExpiredLease ? new Date(Date.now() - 120_000) : undefined,
  })

  if (hasExpiredLease) {
    await payload.update({
      id: job.id,
      collection: 'payload-jobs',
      data: { processingUntil: new Date(Date.now() - 60_000).toISOString() },
      overrideAccess: true,
    })
  }

  return job
}

async function getHandlerArgs({ payload }: { payload: Payload }) {
  const { docs } = await payload.find({
    collection: 'users',
    where: { email: { equals: devUser.email } },
    overrideAccess: true,
  })

  const req = await createPayloadRequest({ payload, user: { ...docs[0]!, collection: 'users' } })

  return {
    cookies: new Map<string, string>(),
    importMap: payload.importMap,
    permissions: await getAccessResults({ req }),
    req,
    user: req.user,
  }
}
