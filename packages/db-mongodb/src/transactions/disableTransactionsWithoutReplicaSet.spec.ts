import { describe, expect, it, vi } from 'vitest'

import type { MongooseAdapter } from '../index.js'

import { disableTransactionsWithoutReplicaSet } from './disableTransactionsWithoutReplicaSet.js'

const createAdapter = ({
  replicaSet,
  transactionOptions,
}: {
  replicaSet?: string
  transactionOptions: MongooseAdapter['transactionOptions']
}) => {
  const warn = vi.fn()
  const beginTransaction = vi.fn()
  // Only the connection options, the logger and the transaction settings are read.
  const adapter = {
    beginTransaction,
    connection: { getClient: () => ({ options: { replicaSet } }) },
    payload: { logger: { warn } },
    transactionOptions,
  } as unknown as MongooseAdapter

  return { adapter, beginTransaction, warn }
}

describe('disableTransactionsWithoutReplicaSet', () => {
  it('should warn and turn transactions off without a replica set', () => {
    const { adapter, beginTransaction, warn } = createAdapter({ transactionOptions: {} })

    disableTransactionsWithoutReplicaSet(adapter)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain('replica set')
    expect(adapter.transactionOptions).toBe(false)
    expect(adapter.beginTransaction).not.toBe(beginTransaction)
  })

  it('should warn only once when it connects again', () => {
    const { adapter, warn } = createAdapter({ transactionOptions: {} })

    disableTransactionsWithoutReplicaSet(adapter)
    disableTransactionsWithoutReplicaSet(adapter)

    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('should not warn when transactions were turned off in the config', () => {
    // `transactionOptions: false` in the adapter args is stored as `undefined`.
    const { adapter, warn } = createAdapter({ transactionOptions: undefined })

    disableTransactionsWithoutReplicaSet(adapter)

    expect(warn).not.toHaveBeenCalled()
    expect(adapter.transactionOptions).toBe(false)
  })

  it('should keep transactions on a replica set', () => {
    const { adapter, beginTransaction, warn } = createAdapter({
      replicaSet: 'rs0',
      transactionOptions: {},
    })

    disableTransactionsWithoutReplicaSet(adapter)

    expect(warn).not.toHaveBeenCalled()
    expect(adapter.transactionOptions).toEqual({})
    expect(adapter.beginTransaction).toBe(beginTransaction)
  })
})
