import type { Payload, PayloadRequest, RequestContext } from 'payload'

import { setImmediate } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { StripePluginConfig } from '../types.js'

import { deleteFromStripe } from '../hooks/deleteFromStripe.js'
import { handleWebhooks } from './index.js'

const customers = vi.hoisted(() => ({
  del: vi.fn(),
  retrieve: vi.fn().mockResolvedValue({}),
}))

vi.mock('stripe', () => ({
  default: class Stripe {
    customers = customers
  },
}))

const pluginConfig: StripePluginConfig = {
  stripeSecretKey: 'sk_test_example',
  sync: ['customers', 'members'].map((collection) => ({
    collection,
    fields: [],
    stripeResourceType: 'customers',
    stripeResourceTypeSingular: 'customer',
  })),
}

const createWebhook = (logs = true) => {
  const payload = {
    delete: vi.fn<(args: { context: RequestContext }) => Promise<void>>(),
    find: vi.fn().mockResolvedValue({ docs: [{ id: 'document-1' }] }),
    logger: { error: vi.fn(), info: vi.fn() },
  }
  const handle = () =>
    handleWebhooks({
      event: {
        id: 'evt_1',
        type: 'customer.deleted',
        data: { object: { id: 'cus_1', object: 'customer' } },
      },
      // The webhook only needs the lookup, delete and logger methods from Payload.
      payload: payload as unknown as Payload,
      pluginConfig: { ...pluginConfig, logs },
    } as Parameters<typeof handleWebhooks>[0])

  return { handle, payload }
}

describe('Stripe deletion webhook', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it('should wait for the deletion before reporting success', async () => {
    const { handle, payload } = createWebhook()
    const deleted = vi.fn()
    payload.delete.mockImplementation(async () => {
      await setImmediate()
      deleted()
    })

    await handle()

    expect(deleted).toHaveBeenCalledOnce()
    expect(payload.logger.info).toHaveBeenLastCalledWith(
      expect.stringContaining('Successfully deleted'),
    )
    expect(deleted.mock.invocationCallOrder[0]).toBeLessThan(
      payload.logger.info.mock.invocationCallOrder.at(-1)!,
    )
  })

  it('should report a failed lookup even when sync logs are off', async () => {
    const { handle, payload } = createWebhook(false)
    payload.find.mockRejectedValue(new Error('lookup failed'))

    await handle()

    expect(payload.delete).not.toHaveBeenCalled()
    expect(payload.logger.error).toHaveBeenCalledWith(
      expect.stringContaining("Stripe event 'evt_1': lookup failed"),
    )
  })

  it.each([true, false])('should report a rejected deletion with logs=%s', async (logs) => {
    const { handle, payload } = createWebhook(logs)
    payload.delete.mockRejectedValue(new Error('database unavailable'))

    await handle()

    expect(payload.logger.error).toHaveBeenCalledWith(
      expect.stringContaining("Stripe event 'evt_1': database unavailable"),
    )
    expect(payload.logger.info).not.toHaveBeenCalledWith(
      expect.stringContaining('Successfully deleted'),
    )
  })

  it('should skip only the originating document when a hook reuses the request', async () => {
    const { handle, payload } = createWebhook()
    await handle()

    vi.stubEnv('NODE_ENV', 'development')
    expect(payload.delete).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'customers', id: 'document-1' }),
    )
    const context = payload.delete.mock.calls[0]![0].context
    const req = { context } as PayloadRequest
    const runHook = (slug: string, id: string, stripeID: string) =>
      deleteFromStripe({
        id,
        collection: { slug, fields: [] },
        context: req.context,
        doc: { id, stripeID },
        pluginConfig,
        req,
      })

    await runHook('customers', 'document-1', 'cus_1')
    expect(customers.retrieve).not.toHaveBeenCalled()
    expect(customers.del).not.toHaveBeenCalled()

    await runHook('customers', 'document-2', 'cus_2')
    await runHook('members', 'document-1', 'cus_3')
    // A replacement can reuse a custom document ID but have a different Stripe customer.
    await runHook('customers', 'document-1', 'cus_4')
    req.context = {}
    await runHook('customers', 'document-1', 'cus_1')

    expect(customers.retrieve.mock.calls).toEqual([['cus_2'], ['cus_3'], ['cus_4'], ['cus_1']])
    expect(customers.del.mock.calls).toEqual(customers.retrieve.mock.calls)
  })
})
