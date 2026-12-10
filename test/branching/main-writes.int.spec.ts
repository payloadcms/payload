import type { Payload, User } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { loginBranchUser } from './loginBranchUser.js'
import { postsSlug, uniqueSlug } from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: main-writes', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    user = await loginBranchUser({ payload })
  })

  test.describe('Writes on main', () => {
    const createdIDs: (number | string)[] = []

    test.afterAll(async () => {
      for (const id of createdIDs) {
        await payload.delete({ id, collection: postsSlug, user })
      }
      createdIDs.length = 0
    })

    test('should stamp documents created without a branch as main', async () => {
      const doc = await payload.create({
        collection: postsSlug,
        data: { title: 'on main' },
        user,
      })
      createdIDs.push(doc.id)

      const raw = await payload.db.findOne({
        collection: postsSlug,
        where: { id: { equals: doc.id } },
      })

      expect(raw?._branch).toBe('main')
    })

    test('should still enforce uniqueness within a branch after the index rewrite', async () => {
      const first = await payload.create({
        collection: uniqueSlug,
        data: { slug: 'about' },
        user,
      })

      await expect(
        payload.create({ collection: uniqueSlug, data: { slug: 'about' }, user }),
      ).rejects.toThrow()

      await payload.delete({ id: first.id, collection: uniqueSlug, user })
    })

    test('should allow several documents without an optional unique value', async () => {
      const first = await payload.create({ collection: uniqueSlug, data: {}, user })
      const second = await payload.create({ collection: uniqueSlug, data: {}, user })

      expect(first.id).not.toBe(second.id)

      await payload.delete({ id: first.id, collection: uniqueSlug, user })
      await payload.delete({ id: second.id, collection: uniqueSlug, user })
    })
  })
})
