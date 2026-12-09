import type { Payload } from 'payload'

import { assert } from 'vitest'

import { devUser } from '../credentials.js'

export async function loginBranchUser({ payload }: { payload: Payload }) {
  const { user } = await payload.login({ collection: 'users', data: devUser })
  assert(user?.id, 'Expected the seeded user to sign in.')
  return user
}
