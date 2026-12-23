import type { SQLiteAdapter } from './types.js'

import { describe, expect, it, vi } from 'vitest'

import { destroy } from './destroy.js'

const createAdapter = () => {
  const client = { close: vi.fn() }
  const adapter = {
    client,
    drizzle: {},
    enums: {},
    fieldConstraints: {},
    initializing: Promise.resolve(),
    relations: {},
    schema: {},
    tables: {},
  } as unknown as SQLiteAdapter
  return { adapter, client }
}

describe('db-sqlite destroy', () => {
  it('closes the client and clears it on a full destroy', async () => {
    const { adapter, client } = createAdapter()

    await destroy.call(adapter)

    expect(client.close).toHaveBeenCalledTimes(1)
    expect(adapter.client).toBeUndefined()
    expect(adapter.drizzle).toBeUndefined()
  })

  it('keeps the client during a hot reload', async () => {
    const { adapter, client } = createAdapter()

    await destroy.call(adapter, { hotReload: true })

    expect(client.close).not.toHaveBeenCalled()
    expect(adapter.client).toBe(client)
  })
})
