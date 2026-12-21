import type { Payload, User } from 'payload'

import { createPayloadRequest, scheduleAfterTransactionCommit } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import { hookSpy, writeContext } from './hookSpy.js'
import { loginBranchUser } from './loginBranchUser.js'
import { branchChangesSlug, branchesSlug, headerGlobalSlug, postsSlug } from './shared.js'

let payload: Payload
let user: User
let editor: User

test.suite(
  'Branching: merge-execution',
  { config: './config.ts', resetBetweenTests: false },
  () => {
    test.beforeAll(async ({ payloadInstance }) => {
      payload = payloadInstance

      user = await loginBranchUser({ payload })
      editor = await createBranchEditor({ payload })
    })

    test.describe('Merge', () => {
      let mainDocID: number | string
      let branchOnlyID: number | string
      const cleanup: (number | string)[] = []

      test.beforeEach(async () => {
        await payload.create({
          collection: branchesSlug,
          data: { name: 'mergeme' },
          user,
        })

        const main = await payload.create({
          collection: postsSlug,
          data: { order: 1, title: 'original on main' },
          user,
        })
        mainDocID = main.id
        cleanup.push(main.id)

        const created = await payload.create({
          branch: 'mergeme',
          collection: postsSlug,
          data: { order: 2, title: 'created on branch' },
          user,
        })
        branchOnlyID = created.id

        await payload.update({
          id: mainDocID,
          branch: 'mergeme',
          collection: postsSlug,
          data: { title: 'edited on branch' },
          user,
        })
      })

      test.afterEach(async () => {
        delete hookSpy.afterChange
        delete hookSpy.afterMerge
        delete hookSpy.beforeChange
        delete hookSpy.headerItemHooks
        delete hookSpy.headerAfterChange
        delete hookSpy.postAfterDelete
        delete hookSpy.postTitleAfterChange

        const rows = await payload.find({
          branch: false,
          collection: postsSlug,
          pagination: false,
          user,
        })

        for (const row of rows.docs) {
          await payload.delete({ id: row.id, branch: false, collection: postsSlug, user })
        }
        cleanup.length = 0

        for (const slug of ['mergeme']) {
          const changes = await payload.find({
            collection: branchChangesSlug,
            overrideAccess: true,
            pagination: false,
            where: { branch: { equals: slug } },
          })

          for (const change of changes.docs) {
            await payload.delete({
              id: change.id,
              collection: branchChangesSlug,
              overrideAccess: true,
            })
          }

          const branches = await payload.find({
            collection: branchesSlug,
            pagination: false,
            user,
            where: { name: { equals: slug } },
          })

          for (const branchDoc of branches.docs) {
            await payload.delete({ id: branchDoc.id, collection: branchesSlug, user })
          }
        }
      })

      test('should report pending changes without mutating anything on dryRun', async () => {
        const result = await payload.branches.merge({ branch: 'mergeme', dryRun: true, user })

        expect(result.mergeable).toHaveLength(2)

        const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })

        expect(onMain.title).toBe('original on main')
      })

      test('should apply every change and finalize the branch state', async () => {
        await payload.branches.merge({ branch: 'mergeme', user })

        const editedOnMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })
        const createdOnMain = await payload.findByID({
          id: branchOnlyID,
          collection: postsSlug,
          user,
        })
        const rows = await payload.find({
          branch: false,
          collection: postsSlug,
          pagination: false,
          showHiddenFields: true,
          user,
        })
        const changes = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: 'mergeme' } },
        })
        const branchDoc = await payload.find({
          collection: branchesSlug,
          pagination: false,
          user,
          where: { name: { equals: 'mergeme' } },
        })

        expect(editedOnMain.title).toBe('edited on branch')
        expect(createdOnMain.title).toBe('created on branch')
        expect(String(createdOnMain.id)).toBe(String(branchOnlyID))
        expect(rows.docs.every((doc) => doc._branch === 'main')).toBe(true)
        expect(changes.docs).toHaveLength(0)
        expect(branchDoc.docs[0]!.status).toBe('merged')
      })

      test('should reject an update change when its branch row is missing', async () => {
        const changes = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: {
            and: [
              { branch: { equals: 'mergeme' } },
              { collectionSlug: { equals: postsSlug } },
              { documentID: { equals: String(mainDocID) } },
            ],
          },
        })
        const change = changes.docs[0]!
        const shadow = await payload.db.findOne({
          branch: false,
          collection: postsSlug,
          req: await createPayloadRequest({ branch: false, payload }),
          where: {
            and: [{ _branch: { equals: 'mergeme' } }, { _branchDocID: { equals: mainDocID } }],
          },
        })

        await payload.db.deleteOne({
          branch: false,
          collection: postsSlug,
          req: await createPayloadRequest({ branch: false, payload }),
          where: { id: { equals: shadow!.id } },
        })

        await expect(
          payload.branches.merge({ branch: 'mergeme', changes: [change.id], user }),
        ).rejects.toMatchObject({ status: 409 })

        const remainingChanges = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: { id: { equals: change.id } },
        })
        const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })

        expect(remainingChanges.docs).toHaveLength(1)
        expect(onMain.title).toBe('original on main')
      })

      test('should apply only the selected changes and leave the rest on an open branch', async () => {
        const preflight = await payload.branches.merge({ branch: 'mergeme', dryRun: true, user })
        const editChange = preflight.mergeable.find(
          (change) => String(change.docID) === String(mainDocID),
        )

        await payload.branches.merge({ branch: 'mergeme', changes: [editChange!.changeID], user })

        const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })
        const remaining = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: 'mergeme' } },
        })
        const branchDoc = await payload.find({
          collection: branchesSlug,
          pagination: false,
          user,
          where: { name: { equals: 'mergeme' } },
        })

        expect(onMain.title).toBe('edited on branch')
        expect(remaining.docs).toHaveLength(1)
        expect(branchDoc.docs[0]!.status).toBe('open')
      })

      test('should refresh the caller request after merging a change', async () => {
        const req = await createPayloadRequest({ branch: 'mergeme', payload, user })
        const beforeMerge = await payload.findByID({ id: mainDocID, collection: postsSlug, req })
        const changes = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: {
            and: [
              { branch: { equals: 'mergeme' } },
              { collectionSlug: { equals: postsSlug } },
              { documentID: { equals: String(mainDocID) } },
            ],
          },
        })

        await payload.branches.merge({
          branch: 'mergeme',
          changes: [changes.docs[0]!.id],
          req,
        })

        const afterMerge = await payload.findByID({ id: mainDocID, collection: postsSlug, req })

        expect(beforeMerge.title).toBe('edited on branch')
        expect(afterMerge.title).toBe('edited on branch')
      })

      test('should apply a branch delete to main', async () => {
        await payload.delete({ id: mainDocID, branch: 'mergeme', collection: postsSlug, user })
        await payload.branches.merge({ branch: 'mergeme', user })

        const onMain = await payload.find({
          collection: postsSlug,
          pagination: false,
          user,
          where: { id: { equals: mainDocID } },
        })

        expect(onMain.docs).toHaveLength(0)
      })

      test('should warn when main moved after the document was branched', async () => {
        await payload.update({
          id: mainDocID,
          collection: postsSlug,
          data: { title: 'changed on main after fork' },
          user,
        })

        const result = await payload.branches.merge({ branch: 'mergeme', dryRun: true, user })
        const warning = result.warnings.find((each) => each.reason === 'main-moved')

        expect(warning).toBeDefined()
        expect(String(warning!.docID)).toBe(String(mainDocID))
      })

      test('should overwrite main even when main moved after the fork', async () => {
        await payload.update({
          id: mainDocID,
          collection: postsSlug,
          data: { title: 'changed on main after fork' },
          user,
        })

        await payload.branches.merge({ branch: 'mergeme', user })

        const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })

        expect(onMain.title).toBe('edited on branch')
      })

      test('should mark only selected merge writes and defer effects until commit', async () => {
        const branch = 'mergeme'
        const req = await createPayloadRequest({
          context: { trace: 'keep' },
          payload,
          user: editor,
        })
        const confirmOrder = vi
          .fn<(id: number | string) => Promise<void>>()
          .mockResolvedValue(undefined)
        const rebuild = vi.fn()
        const calls = vi.fn()
        const fieldHook = vi.fn()
        hookSpy.postTitleAfterChange = (args) => {
          fieldHook(writeContext(args))
        }
        hookSpy.afterChange = async (args) => {
          const { doc, operation, req } = args
          calls(writeContext(args))
          if (args.merge && operation === 'create') {
            await scheduleAfterTransactionCommit({
              callback: () => confirmOrder(doc.id),
              req,
            })
          }
        }
        hookSpy.afterMerge = ({ branch, results }) => rebuild(branch, results)
        const beforeChange = vi.fn()
        hookSpy.beforeChange = ({ merge, operation }) => {
          beforeChange(operation, merge)
        }

        const order = await payload.create({
          branch,
          collection: postsSlug,
          data: { title: 'order' },
          user,
        })
        expect(calls).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ merge: undefined, operation: 'create', target: branch }),
        )
        calls.mockClear()
        fieldHook.mockClear()
        beforeChange.mockClear()

        const preview = await payload.branches.merge({ branch, dryRun: true, req })
        expect(beforeChange).toHaveBeenCalledWith('validate', undefined)
        expect(beforeChange.mock.calls.every(([, merge]) => merge === undefined)).toBe(true)
        expect(calls).not.toHaveBeenCalled()
        expect(confirmOrder).not.toHaveBeenCalled()
        expect(rebuild).not.toHaveBeenCalled()

        const create = preview.mergeable.find((change) => change.docID === order.id)!
        await payload.branches.merge({ branch, changes: [create.changeID], req })

        const expected = {
          merge: { branch, changedBy: { relationTo: 'users', value: user.id } },
          operation: 'create',
          target: 'main',
          trace: 'keep',
          user: editor.id,
        }
        expect(beforeChange).toHaveBeenCalledWith('create', expected.merge)
        expect(calls).toHaveBeenCalledExactlyOnceWith(expected)
        expect(fieldHook).toHaveBeenCalledExactlyOnceWith(expected)
        expect(confirmOrder).toHaveBeenCalledExactlyOnceWith(order.id)
        expect(rebuild).toHaveBeenCalledExactlyOnceWith(branch, [create])

        await payload.branches.discard({ branch, user })
        expect(calls).toHaveBeenCalledTimes(1)
        expect(confirmOrder).toHaveBeenCalledTimes(1)
        expect(rebuild).toHaveBeenCalledTimes(1)

        await payload.create({ collection: postsSlug, data: { title: 'direct' }, req })
        expect(calls).toHaveBeenLastCalledWith({
          ...expected,
          merge: undefined,
        })
        expect(confirmOrder).toHaveBeenCalledTimes(1)
      })

      test('should preserve application context and keep merge metadata off nested writes', async () => {
        const branch = 'mergeme'
        const context = { branch: 7, changedBy: 'plugin', isMerge: 'custom', merge: 'application' }
        const req = await createPayloadRequest({ context, payload, user: editor })
        const writes = vi.fn()
        hookSpy.afterChange = async (args) => {
          expect(args.context).toMatchObject(context)
          expect(args.req.context).toMatchObject(context)
          writes(args.doc.title, args.merge)
          if (args.operation === 'create') {
            await args.req.payload.update({
              id: mainDocID,
              collection: postsSlug,
              data: { title: 'nested update' },
              overrideAccess: false,
              req: args.req,
            })
          }
        }

        const preview = await payload.branches.merge({ branch, dryRun: true, req })
        const create = preview.mergeable.find((change) => change.operation === 'create')!
        await payload.branches.merge({ branch, changes: [create.changeID], req })

        expect(writes.mock.calls).toEqual([
          ['created on branch', { branch, changedBy: { relationTo: 'users', value: user.id } }],
          ['nested update', undefined],
        ])
        expect(req.context).toMatchObject(context)
      })

      test('should attribute updates, deletes and globals to the last source editor', async () => {
        const branch = 'mergeme'
        await payload.update({
          id: mainDocID,
          branch,
          collection: postsSlug,
          data: { title: 'last edit' },
          user: editor,
        })
        const removed = await payload.create({
          collection: postsSlug,
          data: { title: 'remove' },
          user,
        })
        await payload.delete({ id: removed.id, branch, collection: postsSlug, user: editor })
        await payload.updateGlobal({
          slug: headerGlobalSlug,
          branch,
          data: { navItems: [{ label: 'menu' }], navLabel: 'edit' },
          user: editor,
        })

        const writes = vi.fn()
        hookSpy.afterChange = (args) => writes(args.doc.title, writeContext(args))
        hookSpy.postAfterDelete = (args) => writes('delete', writeContext(args))
        hookSpy.headerAfterChange = (args) => writes('global', writeContext(args))
        const nestedField = vi.fn()
        hookSpy.headerItemHooks = {
          afterChange: ({ merge }) => nestedField('afterChange', merge),
          beforeChange: ({ merge }) => nestedField('beforeChange', merge),
          beforeValidate: ({ merge }) => nestedField('beforeValidate', merge),
        }
        await payload.branches.merge({ branch, user })

        const expected = {
          merge: { branch, changedBy: { relationTo: 'users', value: editor.id } },
          operation: 'update',
          target: 'main',
          trace: undefined,
          user: user.id,
        }
        expect(writes).toHaveBeenCalledTimes(4)
        expect(writes).toHaveBeenCalledWith('last edit', expected)
        expect(writes).toHaveBeenCalledWith('delete', { ...expected, operation: undefined })
        expect(writes).toHaveBeenCalledWith('global', expected)
        for (const hook of ['beforeValidate', 'beforeChange', 'afterChange']) {
          expect(nestedField).toHaveBeenCalledWith(hook, expected.merge)
        }
        expect(writes).toHaveBeenCalledWith('created on branch', {
          ...expected,
          merge: { branch, changedBy: { relationTo: 'users', value: user.id } },
          operation: 'create',
        })
      })

      test('should re-run beforeChange hooks on merge', async () => {
        let ran = 0

        hookSpy.beforeChange = () => {
          ran += 1
        }

        await payload.branches.merge({ branch: 'mergeme', user })

        hookSpy.beforeChange = undefined

        expect(ran).toBeGreaterThan(0)
      })
    })
  },
)
