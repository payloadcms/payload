import type { Payload, User } from 'payload'

import { createPayloadRequest, initTransaction, killTransaction } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { hookSpy } from './hookSpy.js'
import { loginBranchUser } from './loginBranchUser.js'
import {
  branchChangesSlug,
  branchesSlug,
  branchMergesSlug,
  pagesSlug,
  postsSlug,
} from './shared.js'

let payload: Payload
let user: User

const createBranchRecord = ({ name }: { name: string }) =>
  payload.create({ collection: branchesSlug, data: { name }, user })

test.suite(
  'Branching: transactions-discard',
  { config: './config.ts', resetBetweenTests: false },
  () => {
    test.beforeAll(async ({ payloadInstance }) => {
      payload = payloadInstance

      user = await loginBranchUser({ payload })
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
        'should leave a caller-owned transaction open when discard fails',
        { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
        async () => {
          branchName = 'caller-owned-discard'

          await createBranchRecord({ name: branchName })
          const mainDoc = await payload.create({
            collection: postsSlug,
            data: { title: 'Caller-owned original' },
            user,
          })

          await payload.update({
            id: mainDoc.id,
            branch: branchName,
            collection: postsSlug,
            data: { title: 'Caller-owned edited' },
            user,
          })

          const shadow = (
            await payload.find({
              branch: false,
              collection: postsSlug,
              overrideAccess: true,
              pagination: false,
              showHiddenFields: true,
              where: { _branch: { equals: branchName } },
            })
          ).docs[0]!
          const req = await createPayloadRequest({ branch: false, payload, user })
          expect(await initTransaction(req)).toBe(true)
          const transactionID = req.transactionID
          const originalDeleteOne = payload.db.deleteOne.bind(payload.db)

          deleteOneSpy = vi.spyOn(payload.db, 'deleteOne').mockImplementation(async (args: any) => {
            if (args?.where?.id?.equals === shadow.id) {
              throw new Error('Simulated caller-owned discard failure')
            }

            return originalDeleteOne(args)
          })

          const rollbackTransactionSpy = vi.spyOn(payload.db, 'rollbackTransaction')

          try {
            await expect(payload.branches.discard({ branch: branchName, req })).rejects.toThrow(
              'Simulated caller-owned discard failure',
            )

            expect(rollbackTransactionSpy).not.toHaveBeenCalled()
            expect(req.transactionID).toBe(transactionID)
          } finally {
            rollbackTransactionSpy.mockRestore()
            await killTransaction(req)
          }
        },
      )
    })
  },
)
