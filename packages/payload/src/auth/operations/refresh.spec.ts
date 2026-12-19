import { describe, expect, it, vi } from 'vitest'

import type { Collection } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'

import { Forbidden, NotFound } from '../../errors/index.js'
import { refreshOperation } from './refresh.js'

const sessionID = 'session-1'

const createCollection = (): Collection =>
  ({
    config: {
      slug: 'users',
      auth: {
        depth: 0,
        disableLocalStrategy: false,
        tokenExpiration: 7200,
        useSessions: true,
      },
      hooks: {
        afterOperation: [],
        beforeOperation: [],
        refresh: [],
      },
    },
  }) as unknown as Collection

const createRequest = (
  storedUser: Record<string, unknown>,
  secondRead: Record<string, unknown> | null = null,
) => {
  const findOne = vi.fn().mockResolvedValueOnce(storedUser).mockResolvedValueOnce(secondRead)
  const updateOne = vi.fn().mockResolvedValue(undefined)

  const req = {
    context: {},
    payload: {
      config: { routes: { graphQL: '/api/graphql' } },
      db: { findOne, updateOne },
      secret: 'secret',
    },
    t: (key: string) => key,
    url: 'http://localhost:3000/api/users/refresh-token',
    user: { id: 1, _sid: sessionID, collection: 'users' },
  } as unknown as PayloadRequest

  return { findOne, req, updateOne }
}

describe('refreshOperation', () => {
  it('should throw Forbidden when the session was removed after the request was authenticated', async () => {
    const { req, updateOne } = createRequest({ id: 1, sessions: [] })

    await expect(refreshOperation({ collection: createCollection(), req })).rejects.toBeInstanceOf(
      Forbidden,
    )
    expect(updateOne).not.toHaveBeenCalled()
  })

  it('should throw Forbidden when only other sessions are left on the user', async () => {
    const { req, updateOne } = createRequest({
      id: 1,
      sessions: [{ id: 'another-session', expiresAt: new Date(Date.now() + 60_000) }],
    })

    await expect(refreshOperation({ collection: createCollection(), req })).rejects.toBeInstanceOf(
      Forbidden,
    )
    expect(updateOne).not.toHaveBeenCalled()
  })

  it('should extend the session when it still exists', async () => {
    const expiresAt = new Date(Date.now() + 60_000)
    const { req, updateOne } = createRequest({ id: 1, sessions: [{ id: sessionID, expiresAt }] })

    // The user is not found on the second read, which ends the operation after the session update
    await expect(refreshOperation({ collection: createCollection(), req })).rejects.toBeInstanceOf(
      NotFound,
    )

    expect(updateOne).toHaveBeenCalledTimes(1)
    const [{ data }] = updateOne.mock.calls[0]
    expect(data.sessions).toHaveLength(1)
    expect(data.sessions[0].expiresAt.getTime()).toBeGreaterThan(expiresAt.getTime())
  })
})
