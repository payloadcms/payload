import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload, PayloadRequest, User } from 'payload'

import { Types } from 'mongoose'
import {
  createPayloadRequest,
  defaultBranchMergeValidation,
  initTransaction,
  killTransaction,
  resolveBranch,
} from 'payload'
import { assert, expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import { branchChangesSlug, branchesSlug, nestedSlug, pagesSlug, uniqueSlug } from './shared.js'

let payload: Payload
let user: User

test.suite(
  'Branching: merge-validation',
  { config: './config.ts', resetBetweenTests: false },
  () => {
    test.beforeAll(async ({ payloadInstance }) => {
      payload = payloadInstance

      const login = await payload.login({ collection: 'users', data: devUser })
      assert(login.user, 'Expected the seeded user to sign in.')

      user = { ...login.user, collection: 'users' }
    })

    test.describe('Merge validation', () => {
      const branch = 'validation-work'
      let mainDocumentID: number | string

      const corruptBranchTitle = async () => {
        const req = await createPayloadRequest({ branch: false, payload })
        const shadow = await payload.db.findOne({
          branch: false,
          collection: pagesSlug,
          req,
          where: {
            and: [{ _branch: { equals: branch } }, { _branchDocID: { equals: mainDocumentID } }],
          },
        })

        await (payload.db as MongooseAdapter).collections[pagesSlug]!.collection.updateOne(
          { _id: new Types.ObjectId(String(shadow!.id)) },
          { $set: { title: { invalid: true } } },
        )
      }

      test.beforeEach(async () => {
        await payload.create({
          collection: branchesSlug,
          data: { name: branch },
          user,
        })

        const mainDocument = await payload.create({
          collection: pagesSlug,
          data: { _status: 'published', title: 'main validation title' },
          user,
        })

        mainDocumentID = mainDocument.id

        await payload.update({
          id: mainDocumentID,
          branch,
          collection: pagesSlug,
          data: { _status: 'published', title: 'branch validation title' },
          user,
        })
      })

      test.afterEach(async () => {
        hookSpy.beforeMerge = undefined
        hookSpy.branchValidation = undefined
        hookSpy.pageBeforeOperation = undefined

        for (const collection of [pagesSlug, uniqueSlug]) {
          const rows = await payload.find({ branch: false, collection, pagination: false, user })

          for (const row of rows.docs) {
            await payload.delete({ id: row.id, branch: false, collection, user })
          }
        }

        for (const collection of [branchChangesSlug, branchesSlug]) {
          const rows = await payload.find({
            collection,
            overrideAccess: true,
            pagination: false,
            where: { [collection === branchesSlug ? 'name' : 'branch']: { equals: branch } },
          })

          for (const row of rows.docs) {
            await payload.delete({ id: row.id, collection, overrideAccess: true })
          }
        }
      })

      test.options(
        'should apply native text coercion rather than the previous schema-only type check',
        { db: 'mongo' },
        async () => {
          await corruptBranchTitle()

          const result = await payload.branches.merge({ branch, dryRun: true, user })
          const onMain = await payload.findByID({ id: mainDocumentID, collection: pagesSlug, user })

          const native = await payload.validate({
            id: mainDocumentID,
            collection: pagesSlug,
            data: { title: { invalid: true } } as never,
            user,
          })

          expect(native.valid).toBe(true)
          expect(result.canMerge).toBe(true)
          expect(result.validationErrors).toEqual([])
          expect(onMain.title).toBe('main validation title')
        },
      )

      test('should pass the latest candidate to replacement validation in main context', async () => {
        await payload.update({
          id: mainDocumentID,
          branch,
          collection: pagesSlug,
          data: { title: 'latest validation draft' },
          draft: true,
          user,
        })

        const calls: Parameters<NonNullable<typeof hookSpy.branchValidation>>[0][] = []

        hookSpy.branchValidation = (args) => {
          calls.push(args)

          return { errors: [], valid: true }
        }

        await payload.branches.merge({ branch, dryRun: true, user })

        expect(calls).toHaveLength(1)
        expect(calls[0]?.target).toBe('main')
        expect(resolveBranch({ req: calls[0]!.req })).toBe('main')
        expect(calls[0]!.req.operation).toBe('validate')
        expect((calls[0]!.req.context as Record<string, unknown>)._branchBypass).toBeUndefined()
        expect(calls[0]?.candidates).toContainEqual(
          expect.objectContaining({
            collectionSlug: pagesSlug,
            data: expect.objectContaining({ title: 'latest validation draft' }),
            docID: mainDocumentID,
            draft: true,
            operation: 'update',
          }),
        )
      })

      test.options(
        'should let replacement validation replace only the precheck',
        { db: 'mongo' },
        async () => {
          await corruptBranchTitle()
          hookSpy.branchValidation = () => ({ errors: [], valid: true })

          const preview = await payload.branches.merge({ branch, dryRun: true, user })

          expect(preview.canMerge).toBe(true)
          expect(preview.validationErrors).toHaveLength(0)

          await expect(payload.branches.merge({ branch, user })).rejects.toThrow()

          const onMain = await payload.findByID({ id: mainDocumentID, collection: pagesSlug, user })

          expect(onMain.title).toBe('main validation title')
        },
      )

      test('should recheck replacement validation after beforeMerge changes policy', async () => {
        let validationCalls = 0

        hookSpy.branchValidation = () => {
          validationCalls += 1

          return {
            errors: [],
            valid: true,
          }
        }
        hookSpy.beforeMerge = () => {
          hookSpy.branchValidation = ({ candidates }) => ({
            errors: [
              {
                changeID: candidates[0]!.changeID,
                collectionSlug: candidates[0]!.collectionSlug,
                docID: candidates[0]!.docID,
                message: 'Policy changed before execution.',
              },
            ],
            valid: false,
          })
        }

        const result = await payload.branches.merge({ branch, user })
        const onMain = await payload.findByID({ id: mainDocumentID, collection: pagesSlug, user })

        expect(validationCalls).toBe(1)
        expect(result.canMerge).toBe(false)
        expect(result.validationErrors).toContainEqual(
          expect.objectContaining({ message: 'Policy changed before execution.' }),
        )
        expect(onMain.title).toBe('main validation title')
      })

      test('should propagate a replacement validation exception', async () => {
        hookSpy.branchValidation = () => {
          throw new Error('Replacement validation failed unexpectedly.')
        }

        await expect(payload.branches.merge({ branch, dryRun: true, user })).rejects.toThrow(
          'Replacement validation failed unexpectedly.',
        )
      })

      test('should validate known JSON, array, and block structures', async () => {
        const req = await createPayloadRequest({ branch: false, payload })
        const result = await defaultBranchMergeValidation({
          branch,
          candidates: [
            {
              changeID: 'structured-candidate',
              collectionSlug: nestedSlug,
              data: {
                items: { invalid: true },
                layout: [{ blockType: 'hero', heading: 42 }],
                metadata: { score: 'high' },
                unstructuredMetadata: { arbitrary: ['content', 42] },
              },

              draft: false,
              entityType: 'collection',
              operation: 'create',
            },
          ],
          req,
          target: 'main',
        })

        expect(result.valid).toBe(false)
        expect(result.errors.map(({ path }) => path)).toEqual(
          expect.arrayContaining(['data.items', 'data.metadata']),
        )
        expect(
          result.errors.some(({ path }) => path?.startsWith('data.unstructuredMetadata')),
        ).toBe(false)
      })

      test('should preserve the caller request and skip merge hooks during preview', async () => {
        const req = await createPayloadRequest({ branch, payload, user })
        const initialContext = req.context
        const didStartTransaction = await initTransaction(req)
        const initialTransactionID = req.transactionID
        const beforeMerge = vi.fn()

        hookSpy.beforeMerge = beforeMerge

        try {
          await payload.branches.merge({ branch, dryRun: true, req })

          expect(beforeMerge).not.toHaveBeenCalled()
          expect(req.context).toBe(initialContext)
          expect(req.transactionID ?? null).toBe(initialTransactionID ?? null)
          expect(resolveBranch({ req })).toBe(branch)
        } finally {
          if (didStartTransaction) {
            await killTransaction(req)
          }
        }
      })

      test('should reject writes made with the validation request', async () => {
        hookSpy.branchValidation = async ({ req }) => {
          await payload.update({
            id: mainDocumentID,
            collection: pagesSlug,
            data: { title: 'validation side effect' },
            req,
          })

          return { errors: [], valid: true }
        }

        await expect(payload.branches.merge({ branch, dryRun: true, user })).rejects.toThrow(
          'Content cannot be changed during branch merge validation.',
        )

        const onMain = await payload.findByID({ id: mainDocumentID, collection: pagesSlug, user })

        expect(onMain.title).toBe('main validation title')
      })

      test('should refuse a known main uniqueness conflict before applying changes', async () => {
        const mainUnique = await payload.create({
          collection: uniqueSlug,
          data: { slug: 'merge-conflict' },
          user,
        })
        const branchUnique = await payload.create({
          branch,
          collection: uniqueSlug,
          data: { slug: 'merge-conflict' },
          user,
        })
        const branchUniqueChange = (
          await payload.find({
            collection: branchChangesSlug,
            overrideAccess: true,
            pagination: false,
            where: {
              and: [{ branch: { equals: branch } }, { collectionSlug: { equals: uniqueSlug } }],
            },
          })
        ).docs.find((change) => String(change.doc?.value) === String(branchUnique.id))

        expect(branchUniqueChange).toBeDefined()

        const preview = await payload.branches.merge({
          branch,
          changes: [branchUniqueChange!.id],
          dryRun: true,
          user,
        })

        expect(preview.canMerge).toBe(false)
        expect(preview.validationErrors).toContainEqual(
          expect.objectContaining({ path: 'data.slug' }),
        )

        const result = await payload.branches.merge({
          branch,
          changes: [branchUniqueChange!.id],
          user,
        })

        expect(result.canMerge).toBe(false)
        expect(result.merged).toEqual([])

        const mainRows = await payload.find({
          collection: uniqueSlug,
          pagination: false,
          user,
          where: { slug: { equals: 'merge-conflict' } },
        })
        const pendingChange = await payload.findByID({
          id: branchUniqueChange!.id,
          collection: branchChangesSlug,
          disableErrors: true,
          overrideAccess: true,
        })

        expect(mainRows.docs.map(({ id }) => String(id))).toEqual([String(mainUnique.id)])
        expect(pendingChange).not.toBeNull()
      })

      test('should run target content hooks in main context', async () => {
        const hookRequests: PayloadRequest[] = []
        const branchReq = await createPayloadRequest({ branch, payload, user })

        hookSpy.pageBeforeOperation = ({ req }) => {
          hookRequests.push(req)
        }

        await payload.branches.merge({ branch, req: branchReq })

        expect(hookRequests.length).toBeGreaterThan(0)
        expect(hookRequests.every((req) => resolveBranch({ req }) === 'main')).toBe(true)
        expect(
          hookRequests.every(
            (req) => (req.context as Record<string, unknown>)._branchBypass === undefined,
          ),
        ).toBe(true)
        expect(resolveBranch({ req: branchReq })).toBe(branch)
      })
    })
  },
)
