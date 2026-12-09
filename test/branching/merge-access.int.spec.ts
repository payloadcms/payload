import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { branchChangesSlug, branchesSlug, postsSlug } from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: merge-access', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
  })

  test.describe('Merge branch action access', () => {
    const branchName = 'merge-action-access'
    let mainDocID: number | string

    const pendingChanges = () =>
      payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branchName } },
      })

    test.beforeEach(async () => {
      await payload.create({
        collection: branchesSlug,
        data: { name: branchName },
        user,
      })
      const mainDoc = await payload.create({
        collection: postsSlug,
        data: { title: 'original on main' },
        user,
      })

      mainDocID = mainDoc.id

      await payload.update({
        id: mainDocID,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'edited on branch' },
        user,
      })
    })

    test.afterEach(async () => {
      delete payload.config.branching.access!.mergeBranch

      const branches = await payload.find({
        collection: branchesSlug,
        pagination: false,
        user,
        where: { name: { equals: branchName } },
      })

      for (const branch of branches.docs) {
        await payload.delete({ id: branch.id, collection: branchesSlug, user })
      }

      const posts = await payload.find({
        branch: false,
        collection: postsSlug,
        pagination: false,
        user,
      })

      for (const post of posts.docs) {
        await payload.delete({ id: post.id, branch: false, collection: postsSlug, user })
      }
    })

    test('should require a signed-in user to preview a merge', async () => {
      await expect(
        payload.branches.merge({ branch: branchName, dryRun: true }),
      ).rejects.toMatchObject({
        status: 403,
      })

      const preview = await payload.branches.merge({ branch: branchName, dryRun: true, user })

      expect(preview.canMerge).toBe(true)
      expect(preview.mergeable).toHaveLength(1)
    })

    test('should deny a Local API dry run when mergeBranch returns false', async () => {
      payload.config.branching.access!.mergeBranch = () => false

      await expect(
        payload.branches.merge({
          branch: branchName,
          dryRun: true,
          user,
        }),
      ).rejects.toMatchObject({ status: 403 })

      const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })

      expect(onMain.title).toBe('original on main')
      expect((await pendingChanges()).docs).toHaveLength(1)
    })

    test('should deny a Local API merge when mergeBranch returns a non-matching query', async () => {
      payload.config.branching.access!.mergeBranch = () => ({ name: { equals: 'another-branch' } })

      await expect(
        payload.branches.merge({
          branch: branchName,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow()

      const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })

      expect(onMain.title).toBe('original on main')
      expect((await pendingChanges()).docs).toHaveLength(1)
    })

    test('should allow a dry run when mergeBranch returns a matching query', async () => {
      payload.config.branching.access!.mergeBranch = () => ({ name: { equals: branchName } })

      const result = await payload.branches.merge({
        branch: branchName,
        dryRun: true,
        overrideAccess: false,
        user,
      })

      expect(result.canMerge).toBe(true)
      expect(result.mergeable).toHaveLength(1)
      expect((await pendingChanges()).docs).toHaveLength(1)
    })

    test('should bypass mergeBranch when overrideAccess is true', async () => {
      payload.config.branching.access!.mergeBranch = () => false

      await payload.branches.merge({ branch: branchName, overrideAccess: true })

      const onMain = await payload.findByID({ id: mainDocID, collection: postsSlug, user })

      expect(onMain.title).toBe('edited on branch')
      expect((await pendingChanges()).docs).toHaveLength(0)
    })
  })
})
