import type { Payload, User } from 'payload'

import { createPayloadRequest } from 'payload'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  branchChangesSlug,
  branchesSlug,
  categoriesSlug,
  headerGlobalSlug,
  pagesSlug,
  postsSlug,
  publicSlug,
} from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: reads-merge', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user?.id, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
  })

  /**
   * The gaps a coverage audit turned up: behaviours that are implemented and load-bearing
   * but were never asserted, so a regression in any of them would have been silent.
   */
  test.describe('Audit gaps', () => {
    const branch = 'auditwork'

    test.beforeAll(async () => {
      const existing = await payload.find({
        collection: branchesSlug,
        pagination: false,
        user,
        where: { name: { equals: branch } },
      })

      if (!existing.docs.length) {
        await payload.create({
          collection: branchesSlug,
          data: { name: branch },
          user,
        })
      }
    })

    test.afterEach(async () => {
      for (const collection of [postsSlug, pagesSlug, categoriesSlug] as const) {
        const rows = await payload.find({ branch: false, collection, pagination: false, user })

        for (const row of rows.docs) {
          await payload.delete({ id: row.id, branch: false, collection, user }).catch(() => {})
        }
      }

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      for (const change of changes.docs) {
        await payload
          .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
          .catch(() => {})
      }
    })

    // The plan's own #1 risk. The merge-create promotion updates the shadow row in place
    // rather than recreating it *specifically* so inbound relationship rows survive —
    // deleting the row would cascade them away, and rebuilding it does not bring them
    // back. A regression here silently nulls relationships after a merge.
    test('should preserve inbound relationships when merging a branch-created document', async () => {
      const category = await payload.create({
        branch,
        collection: categoriesSlug,
        data: { name: 'branch category' },
        user,
      })

      const post = await payload.create({
        branch,
        collection: postsSlug,
        data: { category: category.id, title: 'points at branch category' },
        user,
      })

      const result = await payload.branches.merge({ branch, user })

      expect(result.blocked).toEqual([])
      expect(result.validationErrors).toEqual([])
      expect(result.merged).toHaveLength(2)

      const rawPost = await payload.db.findOne({
        branch: false,
        collection: postsSlug,
        req: await createPayloadRequest({ branch: false, payload, user }),
        where: { id: { equals: post.id } },
      })

      expect(rawPost).toMatchObject({ _branch: 'main' })

      const onMain = await payload.findByID({ id: post.id, collection: postsSlug, depth: 1, user })
      const related = onMain.category as { id?: number | string; name?: string } | null

      // Populated, not a bare ID and not null: the relationship row survived the merge.
      expect(related).toBeTruthy()
      expect(typeof related).toBe('object')
      expect(related?.name).toBe('branch category')
    })
  })

  /**
   * §12.5. The gate answers the one question a document's own access control cannot:
   * may this reader be looking at a proposal rather than production. Every case here
   * uses a collection whose read access is the canonical public-site rule, because a
   * branch's copy of a published document satisfies that rule too.
   */
  test.describe('Branch visibility', () => {
    let restrictedUser: User
    const privateBranch = 'private-visibility'

    test.beforeAll(async () => {
      const reader = await payload.create({
        collection: 'users',
        data: { email: 'restricted@example.com', password: 'test' },
        user,
      })
      restrictedUser = { ...reader, collection: 'users' }

      for (const branch of ['visibility', privateBranch]) {
        const existing = await payload.find({
          collection: branchesSlug,
          pagination: false,
          user,
          where: { name: { equals: branch } },
        })

        if (!existing.docs.length) {
          await payload.create({
            collection: branchesSlug,
            data: { name: branch },
            user,
          })
        }
      }
    })

    test.beforeEach(async () => {
      const doc = await payload.create({
        collection: publicSlug,
        data: { _status: 'published', title: 'live on main' },
        user,
      })

      await payload.update({
        id: doc.id,
        branch: 'visibility',
        collection: publicSlug,
        data: { _status: 'published', title: 'unreleased on branch' },
        user,
      })

      await payload.update({
        id: doc.id,
        branch: privateBranch,
        collection: publicSlug,
        data: { _status: 'published', title: 'private unreleased content' },
        user,
      })

      await payload.updateGlobal({
        slug: headerGlobalSlug,
        data: { navLabel: 'main navigation' },
        user,
      })
    })

    test.afterEach(async () => {
      const rows = await payload.find({
        branch: false,
        collection: publicSlug,
        pagination: false,
        user,
      })

      for (const row of rows.docs) {
        await payload
          .delete({ id: row.id, branch: false, collection: publicSlug, user })
          .catch(() => {})
      }

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { in: ['visibility', privateBranch] } },
      })

      for (const change of changes.docs) {
        await payload
          .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
          .catch(() => {})
      }
    })

    test('should enforce branch access for Local API merges by default', async () => {
      await expect(
        payload.branches.merge({
          branch: privateBranch,
          dryRun: true,
          user: restrictedUser,
        }),
      ).rejects.toThrow()
    })
  })
})
