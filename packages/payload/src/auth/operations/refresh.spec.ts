import type { Collection } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'

import { describe, expect, it, vi } from 'vitest'

vi.mock('../../collections/operations/utilities/buildBeforeOperation.js', () => ({
  buildBeforeOperation: async ({ args }: { args: unknown }) => args,
}))

vi.mock('../../utilities/initTransaction.js', () => ({
  initTransaction: vi.fn().mockResolvedValue(false),
}))

vi.mock('../../utilities/commitTransaction.js', () => ({
  commitTransaction: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../utilities/killTransaction.js', () => ({
  killTransaction: vi.fn().mockResolvedValue(undefined),
}))

const { Forbidden } = await import('../../errors/index.js')
const { refreshOperation } = await import('./refresh.js')

describe('refreshOperation', () => {
  it('throws Forbidden when the session was removed before the user is read', async () => {
    const collection = {
      config: {
        slug: 'users',
        auth: {
          depth: 0,
          disableLocalStrategy: false,
          tokenExpiration: 7200,
          useSessions: true,
        },
        routes: {
          graphQL: '/api/graphql',
        },
      },
    } as unknown as Collection

    const updateOne = vi.fn()
    const req = {
      payload: {
        config: { routes: { graphQL: '/api/graphql' }, secret: 'test-secret' },
        db: {
          findOne: vi.fn().mockResolvedValue({
            id: 'user-1',
            sessions: [{ expiresAt: new Date(), id: 'other-session' }],
          }),
          updateOne,
        },
      },
      t: (key: string) => key,
      url: 'http://localhost:3000/api/users/refresh-token',
      user: {
        _sid: 'removed-session',
        collection: 'users',
        id: 'user-1',
      },
    } as unknown as PayloadRequest

    await expect(refreshOperation({ collection, req })).rejects.toBeInstanceOf(Forbidden)
    expect(updateOne).not.toHaveBeenCalled()
  })
})
