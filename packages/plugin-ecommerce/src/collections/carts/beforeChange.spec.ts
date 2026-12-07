import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { beforeChangeCart } from './beforeChange.js'

describe('beforeChangeCart', () => {
  it('forwards req to findByID when looking up product prices', async () => {
    const findByID = vi.fn(async () => ({
      id: 'prod-1',
      priceInUSD: 2500,
    }))
    const req = {
      context: {},
      payload: { findByID },
      transactionID: 'tx-123',
    } as unknown as PayloadRequest

    const hook = beforeChangeCart({
      productsSlug: 'products',
      variantsSlug: 'variants',
    })

    const data: Record<string, unknown> = {
      currency: 'USD',
      items: [
        { product: 'prod-1', quantity: 2 },
        { product: { id: 'prod-2' }, quantity: 1 },
      ],
    }

    await hook({
      collection: {} as never,
      context: {},
      data,
      operation: 'update',
      req,
    })

    expect(findByID).toHaveBeenCalledTimes(2)
    expect(findByID).toHaveBeenNthCalledWith(1, {
      id: 'prod-1',
      collection: 'products',
      depth: 0,
      overrideAccess: true,
      req,
      select: {
        priceInUSD: true,
      },
    })
    expect(findByID).toHaveBeenNthCalledWith(2, {
      id: 'prod-2',
      collection: 'products',
      depth: 0,
      overrideAccess: true,
      req,
      select: {
        priceInUSD: true,
      },
    })
    expect(data.subtotal).toBe(7500)
  })

  it('forwards req to findByID when looking up variant prices', async () => {
    const findByID = vi.fn(async () => ({
      id: 'var-1',
      priceInUSD: 3000,
    }))
    const req = {
      context: {},
      payload: { findByID },
      transactionID: 'tx-456',
    } as unknown as PayloadRequest

    const hook = beforeChangeCart({
      productsSlug: 'products',
      variantsSlug: 'variants',
    })

    const data: Record<string, unknown> = {
      currency: 'USD',
      items: [
        { product: 'prod-1', quantity: 1, variant: 'var-1' },
        { product: 'prod-1', quantity: 2, variant: { id: 'var-2' } },
      ],
    }

    await hook({
      collection: {} as never,
      context: {},
      data,
      operation: 'update',
      req,
    })

    expect(findByID).toHaveBeenCalledTimes(2)
    expect(findByID).toHaveBeenNthCalledWith(1, {
      id: 'var-1',
      collection: 'variants',
      depth: 0,
      overrideAccess: true,
      req,
      select: {
        priceInUSD: true,
      },
    })
    expect(findByID).toHaveBeenNthCalledWith(2, {
      id: 'var-2',
      collection: 'variants',
      depth: 0,
      overrideAccess: true,
      req,
      select: {
        priceInUSD: true,
      },
    })
    expect(data.subtotal).toBe(9000)
  })

  it('forwards the same req across mixed variant and product items in a transaction', async () => {
    const findByID = vi.fn(async ({ collection }: { collection: string }) => ({
      priceInEUR: collection === 'custom-variants' ? 1200 : 800,
    }))
    const req = {
      context: {},
      payload: { findByID },
      transactionID: 'tx-789',
    } as unknown as PayloadRequest

    const hook = beforeChangeCart({
      productsSlug: 'custom-products',
      variantsSlug: 'custom-variants',
    })

    const data: Record<string, unknown> = {
      currency: 'EUR',
      items: [
        { product: 'prod-1', quantity: 2, variant: 'var-1' },
        { product: 'prod-2', quantity: 3 },
      ],
    }

    await hook({
      collection: {} as never,
      context: {},
      data,
      operation: 'update',
      req,
    })

    expect(findByID).toHaveBeenCalledTimes(2)
    for (const [args] of findByID.mock.calls) {
      expect((args as { req?: PayloadRequest }).req).toBe(req)
    }
    expect(data.subtotal).toBe(4800)
  })

  it('sets subtotal to 0 when items are missing without querying findByID', async () => {
    const findByID = vi.fn()
    const req = {
      context: {},
      payload: { findByID },
      transactionID: 'tx-000',
    } as unknown as PayloadRequest

    const hook = beforeChangeCart({
      productsSlug: 'products',
      variantsSlug: 'variants',
    })

    const data: Record<string, unknown> = {
      currency: 'USD',
    }

    await hook({
      collection: {} as never,
      context: {},
      data,
      operation: 'update',
      req,
    })

    expect(findByID).not.toHaveBeenCalled()
    expect(data.subtotal).toBe(0)
  })
})
