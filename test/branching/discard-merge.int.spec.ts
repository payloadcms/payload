import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import { branchChangesSlug, branchesSlug, branchMergesSlug, postsSlug } from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: discard-merge', { config: './config.ts', resetBetweenTests: false }, () => {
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

      await payload.update({
        id: doc.id,
        branch: 'discardwork',
        collection: postsSlug,
        data: { order: 99, title: 'edited on branch' },
        user,
      })

      await payload.create({
        branch: 'discardwork',
        collection: postsSlug,
        data: { title: 'created on branch' },
        user,
      })
    })

    test.afterEach(async () => {
      hookSpy.discardBranchAccess = undefined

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

    test('should refuse to discard on a closed branch', async () => {
      await payload.branches.merge({ branch: 'discardwork', closeBranch: true, user })

      await expect(payload.branches.discard({ branch: 'discardwork', user })).rejects.toThrow()
    })
  })
})
