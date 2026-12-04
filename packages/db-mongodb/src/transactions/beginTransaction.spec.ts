import { describe, expect, it, vi } from 'vitest'

import type { MongooseAdapter } from '../index.js'

import { beginTransaction } from './beginTransaction.js'

const createAdapter = ({ findOne }: { findOne: ReturnType<typeof vi.fn> }) => {
  const calls: string[] = []
  const session = {
    abortTransaction: vi.fn().mockResolvedValue(undefined),
    endSession: vi.fn().mockResolvedValue(undefined),
    inTransaction: vi.fn().mockReturnValue(false),
    startTransaction: vi.fn(() => calls.push('startTransaction')),
  }
  // Only the connection, the models, the sessions and the logger are used by beginTransaction.
  const adapter = {
    collections: {
      'payload-migrations': {
        collection: {
          findOne: vi.fn((...args: unknown[]) => {
            calls.push('findOne')
            return findOne(...args)
          }),
        },
      },
    },
    connection: { getClient: () => ({ startSession: () => session }) },
    payload: { logger: { warn: vi.fn() } },
    sessions: {},
    transactionOptions: {},
  } as unknown as MongooseAdapter

  return { adapter, calls, session }
}

describe('beginTransaction', () => {
  it('should send a command in the new transaction and wait for it before returning', async () => {
    let finishRead: (value: null) => void = () => {}
    const findOne = vi.fn(() => new Promise<null>((resolve) => (finishRead = resolve)))
    const { adapter, calls, session } = createAdapter({ findOne })

    let returned = false
    const begun = beginTransaction.call(adapter, {}).then((id) => {
      returned = true
      return id
    })

    await vi.waitFor(() => expect(findOne).toHaveBeenCalled())
    await Promise.resolve()

    expect(returned).toBe(false)

    finishRead(null)
    const id = await begun

    expect(calls).toEqual(['startTransaction', 'findOne'])
    expect(findOne).toHaveBeenCalledWith({}, { projection: { _id: 1 }, session })
    expect(adapter.sessions[String(id)]).toBe(session)
  })

  it('should end the session when the first command fails', async () => {
    const failure = new Error('connection lost')
    const { adapter, session } = createAdapter({ findOne: vi.fn().mockRejectedValue(failure) })

    await expect(beginTransaction.call(adapter, {})).rejects.toBe(failure)

    expect(session.abortTransaction).toHaveBeenCalled()
    expect(session.endSession).toHaveBeenCalled()
    expect(Object.keys(adapter.sessions)).toHaveLength(0)
  })
})
