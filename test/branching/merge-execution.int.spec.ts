import type { Payload, User } from 'payload'

import { createPayloadRequest } from 'payload'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import { branchChangesSlug, branchesSlug, postsSlug } from './shared.js'

let payload: Payload
let user: User

test.suite(
  'Branching: merge-execution',
  { config: './config.ts', resetBetweenTests: false },
  () => {
    test.beforeAll(async ({ payloadInstance }) => {
      payload = payloadInstance

      const login = await payload.login({ collection: 'users', data: devUser })
      assert(login.user, 'Expected the seeded user to sign in.')

      user = { ...login.user, collection: 'users' }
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

      test('should fire afterChange hooks on merge with the right operation', async () => {
        const calls: { operation: string; title: unknown }[] = []

        hookSpy.afterChange = (args) => {
          calls.push({ operation: args.operation, title: args.doc.title })
        }

        await payload.branches.merge({ branch: 'mergeme', user })

        hookSpy.afterChange = undefined

        expect(calls.some((c) => c.operation === 'create' && c.title === 'created on branch')).toBe(
          true,
        )
        expect(calls.some((c) => c.operation === 'update' && c.title === 'edited on branch')).toBe(
          true,
        )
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
