import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { branchChangesSlug, branchesSlug, branchMergesSlug, postsSlug } from './shared.js'

let payload: Payload
let user: User

let restClient: RESTClient

let token: string

test.suite('Branching: discard', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance, restClientInstance }) => {
    payload = payloadInstance
    restClient = restClientInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user && login.token)
    user = login.user
    token = login.token
  })

  /**
   * Discard is merge's mirror: every operation reduces to dropping the branch's own
   * row, because that row *is* the change.
   */
  test.describe('Discarding changes', () => {
    const pendingChanges = async () =>
      payload.find({
        collection: branchChangesSlug,
        pagination: false,
        where: { branch: { equals: 'discardwork' } },
        overrideAccess: true,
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
          pagination: false,
          where: { [collection === branchesSlug ? 'name' : 'branch']: { equals: 'discardwork' } },
          overrideAccess: true,
        })

        for (const row of found.docs) {
          await payload.delete({ id: row.id, collection, overrideAccess: true })
        }
      }
    })

    test('should discard through the REST endpoint', async () => {
      const branchDoc = (
        await payload.find({
          collection: branchesSlug,
          pagination: false,
          where: { name: { equals: 'discardwork' } },
          user,
        })
      ).docs[0]!

      const res = await restClient.POST(`/${branchesSlug}/${branchDoc.id}/discard`, {
        body: JSON.stringify({}),
        headers: { Authorization: `JWT ${token}` },
      })
      const data = await res.json()

      expect(res.status).toBe(200)
      expect(data.discarded).toHaveLength(2)
      expect((await pendingChanges()).docs).toHaveLength(0)
    })

    test('should reject an unauthenticated discard', async () => {
      const branchDoc = (
        await payload.find({
          collection: branchesSlug,
          pagination: false,
          where: { name: { equals: 'discardwork' } },
          user,
        })
      ).docs[0]!

      const res = await restClient.POST(`/${branchesSlug}/${branchDoc.id}/discard`, {
        auth: false,
        body: JSON.stringify({}),
      })

      expect([401, 403]).toContain(res.status)
      expect((await pendingChanges()).docs).toHaveLength(2)
    })

    test('should deny a REST discard when discardBranch returns false', async () => {
      payload.config.branching.access!.discardBranch = () => false

      const branchDoc = (
        await payload.find({
          collection: branchesSlug,
          pagination: false,
          where: { name: { equals: 'discardwork' } },
          user,
        })
      ).docs[0]!
      const res = await restClient.POST(`/${branchesSlug}/${branchDoc.id}/discard`, {
        body: JSON.stringify({}),
        headers: { Authorization: `JWT ${token}` },
      })

      expect(res.status).toBe(403)
      expect((await pendingChanges()).docs).toHaveLength(2)
    })
  })
})
