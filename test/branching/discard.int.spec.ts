import type { Payload, User } from 'payload'

import { createPayloadRequest } from 'payload'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  branchChangesSlug,
  branchesSlug,
  branchMergesSlug,
  postsSlug,
  restrictedSlug,
} from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: discard', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
  })

  /**
   * Discard is merge's mirror: every operation reduces to dropping the branch's own
   * row, because that row *is* the change.
   */
  test.describe('Discarding changes', () => {
    let mainDocID: number | string
    let createdOnBranchID: number | string

    const pendingChanges = async () =>
      payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: 'discardwork' } },
      })

    test.beforeEach(async () => {
      await payload.create({
        collection: branchesSlug,
        data: { name: 'discardwork' },
        user,
      })

      const doc = await payload.create({
        collection: postsSlug,
        data: { order: 1, title: 'original on main' },
        user,
      })

      mainDocID = doc.id

      await payload.update({
        id: mainDocID,
        branch: 'discardwork',
        collection: postsSlug,
        data: { order: 99, title: 'edited on branch' },
        user,
      })

      const created = await payload.create({
        branch: 'discardwork',
        collection: postsSlug,
        data: { title: 'created on branch' },
        user,
      })

      createdOnBranchID = created.id
    })

    test.afterEach(async () => {
      delete payload.config.branching.access!.discardBranch

      const rows = await payload.find({
        branch: false,
        collection: postsSlug,
        pagination: false,
        user,
      })

      for (const row of rows.docs) {
        await payload.delete({ id: row.id, branch: false, collection: postsSlug, user })
      }

      for (const collection of [branchChangesSlug, branchMergesSlug, branchesSlug]) {
        const found = await payload.find({
          collection,
          overrideAccess: true,
          pagination: false,
          where: { [collection === branchesSlug ? 'name' : 'branch']: { equals: 'discardwork' } },
        })

        for (const row of found.docs) {
          await payload.delete({ id: row.id, collection, overrideAccess: true })
        }
      }
    })

    test('should discard every change and restore an open, clean branch', async () => {
      await payload.branches.discard({ branch: 'discardwork', user })

      const onBranch = await payload.findByID({
        id: mainDocID,
        branch: 'discardwork',
        collection: postsSlug,
        user,
      })
      const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })
      const branchCreatedRows = await payload.find({
        branch: false,
        collection: postsSlug,
        pagination: false,
        user,
        where: { id: { equals: createdOnBranchID } },
      })
      const shadows = await payload.find({
        branch: false,
        collection: postsSlug,
        overrideAccess: true,
        pagination: false,
        showHiddenFields: true,
        where: { _branch: { not_equals: 'main' } },
      })
      const branch = (
        await payload.find({
          collection: branchesSlug,
          pagination: false,
          user,
          where: { name: { equals: 'discardwork' } },
        })
      ).docs[0]

      expect(onBranch.title).toBe('original on main')
      expect(onBranch.order).toBe(1)
      expect(onMain.title).toBe('original on main')
      expect(onMain.order).toBe(1)
      expect(branchCreatedRows.docs).toHaveLength(0)
      expect(shadows.docs).toHaveLength(0)
      expect((await pendingChanges()).docs).toHaveLength(0)
      expect(branch?.status).toBe('open')
    })

    test('should refresh the caller request after discarding a change', async () => {
      const req = await createPayloadRequest({ branch: 'discardwork', payload, user })
      const beforeDiscard = await payload.findByID({ id: mainDocID, collection: postsSlug, req })
      const changes = await pendingChanges()
      const updateChange = changes.docs.find((change) => change.operation === 'update')

      await payload.branches.discard({
        branch: 'discardwork',
        changes: [updateChange!.id],
        req,
      })

      const afterDiscard = await payload.findByID({ id: mainDocID, collection: postsSlug, req })

      expect(beforeDiscard.title).toBe('edited on branch')
      expect(afterDiscard.title).toBe('original on main')
    })

    test('should restore a document the branch had deleted', async () => {
      const doomed = await payload.create({
        collection: postsSlug,
        data: { title: 'doomed on main' },
        user,
      })

      await payload.delete({ id: doomed.id, branch: 'discardwork', collection: postsSlug, user })

      const hidden = await payload.find({
        branch: 'discardwork',
        collection: postsSlug,
        pagination: false,
        user,
        where: { id: { equals: doomed.id } },
      })

      expect(hidden.docs).toHaveLength(0)

      const changes = await pendingChanges()
      const deleteChange = changes.docs.find((change) => change.operation === 'delete')

      await payload.branches.discard({ branch: 'discardwork', changes: [deleteChange!.id], user })

      // Dropping the tombstone un-hides main's document on the branch.
      const restored = await payload.find({
        branch: 'discardwork',
        collection: postsSlug,
        pagination: false,
        user,
        where: { id: { equals: doomed.id } },
      })

      expect(restored.docs).toHaveLength(1)
      expect(restored.docs[0]!.title).toBe('doomed on main')
    })

    test('should discard only the selected changes', async () => {
      const changes = await pendingChanges()
      const updateChange = changes.docs.find((change) => change.operation === 'update')

      const result = await payload.branches.discard({
        branch: 'discardwork',
        changes: [updateChange!.id],
        user,
      })

      expect(result.discarded).toHaveLength(1)

      // The edit is reverted; the branch-created document is untouched.
      const reverted = await payload.findByID({
        id: mainDocID,
        branch: 'discardwork',
        collection: postsSlug,
        user,
      })
      const stillThere = await payload.findByID({
        id: createdOnBranchID,
        branch: 'discardwork',
        collection: postsSlug,
        user,
      })

      expect(reverted.title).toBe('original on main')
      expect(stillThere.title).toBe('created on branch')
      expect((await pendingChanges()).docs).toHaveLength(1)
    })

    test('should enforce branch delete access in the Local API by default', async () => {
      await expect(
        payload.branches.discard({
          branch: 'discardwork',
          user: {
            id: 'restricted-user',
            collection: 'users',
            email: 'restricted@example.com',
          } as never,
        }),
      ).rejects.toMatchObject({ status: 403 })

      expect((await pendingChanges()).docs).toHaveLength(2)
    })

    test('should deny a Local API discard when discardBranch returns false', async () => {
      payload.config.branching.access!.discardBranch = () => false

      await expect(
        payload.branches.discard({
          branch: 'discardwork',
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow()

      expect((await pendingChanges()).docs).toHaveLength(2)
    })

    test('should deny a discard when discardBranch returns a non-matching query', async () => {
      payload.config.branching.access!.discardBranch = () => ({
        name: { equals: 'another-branch' },
      })

      await expect(
        payload.branches.discard({
          branch: 'discardwork',
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow()

      expect((await pendingChanges()).docs).toHaveLength(2)
    })

    test('should allow a discard when discardBranch returns a matching query', async () => {
      payload.config.branching.access!.discardBranch = () => ({ name: { equals: 'discardwork' } })

      const result = await payload.branches.discard({
        branch: 'discardwork',
        overrideAccess: false,
        user: {
          id: 'restricted-user',
          collection: 'users',
          email: 'restricted@example.com',
        } as never,
      })

      expect(result.discarded).toHaveLength(2)
      expect((await pendingChanges()).docs).toHaveLength(0)
    })

    test('should discard changes when the user cannot edit the underlying content', async () => {
      const editor = await payload.create({
        collection: 'users',
        data: { email: 'editor@example.com', password: 'test' },
        user,
      })
      const restricted = await payload.create({
        collection: restrictedSlug,
        data: { title: 'restricted on main' },
        user,
      })
      const editorUser = { ...editor, collection: 'users' as const }

      await payload.update({
        id: restricted.id,
        branch: 'discardwork',
        collection: restrictedSlug,
        data: { title: 'edited on branch' },
        user,
      })

      await expect(
        payload.update({
          id: restricted.id,
          collection: restrictedSlug,
          data: { title: 'edited on branch' },
          overrideAccess: false,
          user: editorUser,
        }),
      ).rejects.toThrow()

      payload.config.branching.access!.discardBranch = () => true

      await payload.branches.discard({
        branch: 'discardwork',
        overrideAccess: false,
        user: editorUser,
      })

      const onMain = await payload.findByID({ id: restricted.id, collection: restrictedSlug, user })

      expect(onMain.title).toBe('restricted on main')
      expect((await pendingChanges()).docs).toHaveLength(0)

      await payload.delete({ id: restricted.id, collection: restrictedSlug, user })
      await payload.delete({ id: editor.id, collection: 'users', user })
    })

    test('should bypass discardBranch when overrideAccess is true', async () => {
      payload.config.branching.access!.discardBranch = () => false

      const result = await payload.branches.discard({
        branch: 'discardwork',
        overrideAccess: true,
      })

      expect(result.discarded).toHaveLength(2)
      expect((await pendingChanges()).docs).toHaveLength(0)
    })
  })
})
