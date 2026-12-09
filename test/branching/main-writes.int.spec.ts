import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { postsSlug, uniqueSlug } from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: main-writes', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user?.id, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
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
