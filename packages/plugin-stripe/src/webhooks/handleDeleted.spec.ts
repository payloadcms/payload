import { describe, expect, it, vi } from 'vitest'

import { deleteFromStripe } from '../hooks/deleteFromStripe.js'
import { handleDeleted } from './handleDeleted.js'

describe('Stripe deletion webhook', () => {
  it('awaits the Payload deletion and skips the Stripe afterDelete hook', async () => {
    let finishDelete: (() => void) | undefined
    const deletion = new Promise<void>((resolve) => {
      finishDelete = resolve
    })
    const deleteDocument = vi.fn(() => deletion)
    const payload = {
      delete: deleteDocument,
      findOne: vi.fn(async () => ({ id: 'document-1' })),
      logger: { error: vi.fn(), info: vi.fn() },
    }
    const webhookArgs = {
      event: { data: { object: { id: 'customer-1', object: 'customer' } } },
      payload,
      pluginConfig: { logs: true },
      resourceType: 'customer',
      syncConfig: { collection: 'customers' },
    } as Parameters<typeof handleDeleted>[0]

    let completed = false
    const handling = handleDeleted(webhookArgs).then(() => {
      completed = true
    })
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(completed).toBe(false)
    expect(deleteDocument).toHaveBeenCalledWith({
      collection: 'customers',
      context: { skipStripeDelete: true },
      id: 'document-1',
      overrideAccess: true,
    })
    expect(payload.logger.info).not.toHaveBeenCalledWith(
      expect.stringContaining('Successfully deleted'),
    )

    finishDelete!()
    await handling
    expect(payload.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Successfully deleted'),
    )
  })

  it('logs a rejected deletion without leaving an unhandled promise', async () => {
    const failure = new Error('database unavailable')
    const payload = {
      delete: vi.fn(() => Promise.reject(failure)),
      findOne: vi.fn(async () => ({ id: 'document-1' })),
      logger: { error: vi.fn(), info: vi.fn() },
    }

    await handleDeleted({
      event: { data: { object: { id: 'customer-1', object: 'customer' } } },
      payload,
      pluginConfig: { logs: true },
      resourceType: 'customer',
      syncConfig: { collection: 'customers' },
    } as Parameters<typeof handleDeleted>[0])

    expect(payload.logger.error).toHaveBeenCalledWith(
      'Error deleting document: database unavailable',
    )
    expect(payload.logger.info).not.toHaveBeenCalledWith(
      expect.stringContaining('Successfully deleted'),
    )
  })

  it('does not delete from Stripe again for a Stripe-originated deletion', async () => {
    const logger = { info: vi.fn() }
    const args = {
      collection: { slug: 'customers' },
      doc: { id: 'document-1', stripeID: 'customer-1' },
      pluginConfig: { logs: true },
      req: { context: { skipStripeDelete: true }, payload: { logger } },
    } as Parameters<typeof deleteFromStripe>[0]

    await expect(deleteFromStripe(args)).resolves.toBeUndefined()
    expect(logger.info).not.toHaveBeenCalled()

    const ordinaryDelete = {
      ...args,
      req: { ...args.req, context: {} },
    } as Parameters<typeof deleteFromStripe>[0]

    await expect(deleteFromStripe(ordinaryDelete)).resolves.toBeUndefined()
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('has been deleted, deleting from Stripe'),
    )
  })
})
