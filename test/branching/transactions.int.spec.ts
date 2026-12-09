import type { Payload, User } from 'payload'

import { createPayloadRequest } from 'payload'
import { assert, expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { mongooseList } from '../__helpers/shared/isMongoose.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import {
  branchChangesSlug,
  branchesSlug,
  branchMergesSlug,
  pagesSlug,
  postsSlug,
} from './shared.js'

let payload: Payload
let user: User

const transactionCapableMongooseAdapters = new Set(
  mongooseList.filter((adapter) => databaseAdapterSupportsTransactions({ adapter })),
)

const findBranchChanges = ({ branch }: { branch: string }) =>
  payload.find({
    collection: branchChangesSlug,
    overrideAccess: true,
    pagination: false,
    where: { branch: { equals: branch } },
  })

test.suite('Branching: transactions', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
  })

  /**
   * Both merge and discard walk several changes in a loop and must apply either
   * all of them or none of them. A `req` supplied by an HTTP handler must not
   * change that: the transaction is owned by the operation, not by whoever
   * happens to have created the request object.
   */
  test.describe('Transactional integrity', () => {
    let branchName: string
    let deleteOneSpy: ReturnType<typeof vi.spyOn> | undefined

    test.afterEach(async () => {
      hookSpy.beforeChange = undefined
      hookSpy.headerBeforeOperation = undefined
      deleteOneSpy?.mockRestore()
      deleteOneSpy = undefined

      for (const collection of [pagesSlug, postsSlug]) {
        const rows = await payload.find({ branch: false, collection, pagination: false, user })

        for (const row of rows.docs) {
          await payload.delete({ id: row.id, branch: false, collection, user })
        }
      }

      for (const collection of [branchChangesSlug, branchMergesSlug, branchesSlug]) {
        const found = await payload.find({
          collection,
          overrideAccess: true,
          pagination: false,
          where: { [collection === branchesSlug ? 'name' : 'branch']: { equals: branchName } },
        })

        for (const row of found.docs) {
          await payload.delete({ id: row.id, collection, overrideAccess: true })
        }
      }
    })

    test.options(
      'should roll back every change in a non-streaming merge when a later change fails',
      { db: (adapter) => transactionCapableMongooseAdapters.has(adapter) },
      async () => {
        branchName = 'txnmerge'

        await payload.create({
          collection: branchesSlug,
          data: { name: branchName },
          user,
        })

        const a = await payload.create({
          collection: postsSlug,
          data: { title: 'A original' },
          user,
        })
        const b = await payload.create({
          collection: postsSlug,
          data: { title: 'B original' },
          user,
        })
        const c = await payload.create({
          collection: postsSlug,
          data: { title: 'C original' },
          user,
        })

        await payload.update({
          id: a.id,
          branch: branchName,
          collection: postsSlug,
          data: { title: 'A edited' },
          user,
        })
        await payload.update({
          id: b.id,
          branch: branchName,
          collection: postsSlug,
          data: { title: 'B edited' },
          user,
        })
        await payload.update({
          id: c.id,
          branch: branchName,
          collection: postsSlug,
          data: { title: 'C edited' },
          user,
        })

        hookSpy.beforeChange = ({
          data,
          operation,
        }: {
          data: Record<string, unknown>
          operation: string
        }) => {
          if (operation === 'validate') {
            return
          }

          if (data.title === 'B edited') {
            throw new Error('Simulated validation failure')
          }
        }

        const req = await createPayloadRequest({ payload, user })

        await expect(payload.branches.merge({ branch: branchName, req })).rejects.toThrow(
          'Simulated validation failure',
        )

        hookSpy.beforeChange = undefined

        const onMainA = await payload.findByID({ id: a.id, collection: postsSlug, user })
        const onMainB = await payload.findByID({ id: b.id, collection: postsSlug, user })
        const onMainC = await payload.findByID({ id: c.id, collection: postsSlug, user })

        // Not "B was rejected but A and C went through" — the batch is one unit.
        expect(onMainA.title).toBe('A original')
        expect(onMainB.title).toBe('B original')
        expect(onMainC.title).toBe('C original')

        const remainingChanges = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: 'txnmerge' } },
        })
        const mergeEvents = await payload.find({
          collection: branchMergesSlug,
          pagination: false,
          user,
          where: { branch: { equals: 'txnmerge' } },
        })
        const mergeEvent = mergeEvents.docs[0] as unknown as {
          changes: { applicationOutcome: string }[]
          status: string
        }

        expect(remainingChanges.docs).toHaveLength(3)
        expect(mergeEvents.docs).toHaveLength(1)
        expect(mergeEvent.status).toBe('failed')
        expect(mergeEvent.changes.map(({ applicationOutcome }) => applicationOutcome)).toEqual([
          'rolledBack',
          'failed',
          'unattempted',
        ])
      },
    )

    test.options(
      'should roll back every change in a discard when a later change fails',
      { db: (adapter) => transactionCapableMongooseAdapters.has(adapter) },
      async () => {
        branchName = 'txndiscard'

        await payload.create({
          collection: branchesSlug,
          data: { name: branchName },
          user,
        })

        const a = await payload.create({
          collection: postsSlug,
          data: { title: 'A original' },
          user,
        })
        const b = await payload.create({
          collection: postsSlug,
          data: { title: 'B original' },
          user,
        })
        const c = await payload.create({
          collection: postsSlug,
          data: { title: 'C original' },
          user,
        })

        await payload.update({
          id: a.id,
          branch: branchName,
          collection: postsSlug,
          data: { title: 'A edited' },
          user,
        })
        await payload.update({
          id: b.id,
          branch: branchName,
          collection: postsSlug,
          data: { title: 'B edited' },
          user,
        })
        await payload.update({
          id: c.id,
          branch: branchName,
          collection: postsSlug,
          data: { title: 'C edited' },
          user,
        })

        const shadowRows = await payload.find({
          branch: false,
          collection: postsSlug,
          overrideAccess: true,
          pagination: false,
          showHiddenFields: true,
          where: { _branch: { equals: branchName } },
        })

        const bShadow = shadowRows.docs.find((row) => String(row._branchDocID) === String(b.id))!

        const originalDeleteOne = payload.db.deleteOne.bind(payload.db)

        deleteOneSpy = vi.spyOn(payload.db, 'deleteOne').mockImplementation(async (args: any) => {
          if (args?.where?.id?.equals === bShadow.id) {
            throw new Error('Simulated database failure')
          }

          return originalDeleteOne(args)
        })

        const req = await createPayloadRequest({ payload, user })

        await expect(payload.branches.discard({ branch: branchName, req })).rejects.toThrow(
          'Simulated database failure',
        )

        // A's shadow row was already dropped by the time B failed — the whole
        // batch is one transaction, so that drop must be undone too.
        const onBranchA = await payload.findByID({
          id: a.id,
          branch: branchName,
          collection: postsSlug,
          user,
        })

        expect(onBranchA.title).toBe('A edited')

        const remainingChanges = await findBranchChanges({ branch: branchName })

        expect(remainingChanges.docs).toHaveLength(3)
      },
    )
  })
})
