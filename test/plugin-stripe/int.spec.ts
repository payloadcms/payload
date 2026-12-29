import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser, regularUser } from '../credentials.js'

const stripeMocks = vi.hoisted(() => {
  const customersList = vi.fn()
  const productsCreate = vi.fn()
  const productsDelete = vi.fn()
  const productsRetrieve = vi.fn()
  const productsUpdate = vi.fn()
  const Stripe = vi.fn(function Stripe() {
    return {
      customers: {
        list: customersList,
      },
      products: {
        create: productsCreate,
        del: productsDelete,
        retrieve: productsRetrieve,
        update: productsUpdate,
      },
    }
  })

  return { customersList, productsCreate, productsDelete, productsRetrieve, productsUpdate, Stripe }
})

// The integration test workspace does not declare Stripe, so resolve the same module through the plugin.
vi.mock('../../packages/plugin-stripe/node_modules/stripe', () => ({
  default: stripeMocks.Stripe,
}))

const stripeCustomerList = {
  data: [],
  has_more: false,
  object: 'list',
  url: '/v1/customers',
}

test.suite('Stripe Plugin', { config: './config.ts' }, () => {
  test.beforeEach(() => {
    stripeMocks.Stripe.mockClear()
    stripeMocks.customersList.mockReset()
    stripeMocks.customersList.mockResolvedValue(stripeCustomerList)
    stripeMocks.productsCreate.mockReset()
    stripeMocks.productsCreate.mockResolvedValue({ id: 'product_generated' })
    stripeMocks.productsDelete.mockReset()
    stripeMocks.productsRetrieve.mockReset().mockResolvedValue({ id: 'product_generated' })
    stripeMocks.productsUpdate.mockReset()
    stripeMocks.productsUpdate.mockResolvedValue({ id: 'product_existing' })
  })

  test('content branching syncs only committed changes and protects Stripe IDs', async ({
    payload,
  }) => {
    const branch = 'stripe-release'
    const { user } = await payload.login({ collection: 'users', data: devUser })
    const options = { branch, overrideAccess: false, user }
    const collection = 'products'
    await payload.create({ collection: 'payload-branches', data: { name: branch }, user })
    const hooks = payload.collections.products.config.hooks.afterChange
    vi.stubEnv('NODE_ENV', 'development')
    try {
      const staged = await payload.create({
        ...options,
        collection,
        data: { name: 'Staged', skipSync: true, stripeID: 'forged' },
      })
      expect(staged.stripeID).toBeFalsy()
      // Simulate an imported snapshot with a remote ID and sync disabled.
      await payload.update({
        ...options,
        id: staged.id,
        collection,
        data: { skipSync: true, stripeID: 'imported' },
        overrideAccess: true,
      })
      const preview = await payload.branches.merge({ ...options, dryRun: true })
      expect(preview.blocked).toHaveLength(0)
      expect(stripeMocks.productsCreate).not.toHaveBeenCalled()

      // Fail after the sync hook has run, then retry the same merge.
      hooks.push(({ merge }) => {
        if (merge) {
          throw new Error('Abort Stripe merge')
        }
      })
      try {
        await expect(payload.branches.merge(options)).rejects.toThrow('Abort Stripe merge')
      } finally {
        hooks.pop()
      }
      expect(stripeMocks.productsCreate).not.toHaveBeenCalled()
      expect((await payload.branches.merge(options)).merged).toHaveLength(1)
      expect(stripeMocks.productsCreate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: 'Staged' }),
        expect.objectContaining({ idempotencyKey: expect.any(String) }),
      )
      const target = { id: staged.id, collection, user } as const
      expect(await payload.findByID(target)).toMatchObject({
        skipSync: false,
        stripeID: 'product_generated',
      })

      await payload.update({ ...target, ...options, data: { name: 'Changed' } })
      await payload.db.updateOne({ id: staged.id, collection, data: { stripeID: 'live' } })
      await payload.branches.merge({ ...options, dryRun: true })
      expect(stripeMocks.productsUpdate).not.toHaveBeenCalled()
      expect((await payload.branches.merge(options)).merged).toHaveLength(1)
      expect(stripeMocks.productsUpdate).toHaveBeenCalledExactlyOnceWith(
        'live',
        expect.objectContaining({ name: 'Changed' }),
        expect.any(Object),
      )
      await payload.delete({ ...target, ...options })
      await payload.branches.discard(options)
      expect(stripeMocks.productsDelete).not.toHaveBeenCalled()
      await payload.delete({ ...target, ...options })
      await payload.branches.merge(options)
      expect(stripeMocks.productsDelete).toHaveBeenCalledExactlyOnceWith('live')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('content branching keeps the live Stripe ID when a merged draft is published later', async ({
    payload,
  }) => {
    const branch = 'stripe-draft'
    const { user } = await payload.login({ collection: 'users', data: devUser })
    const options = { branch, overrideAccess: false, user }
    const collection = 'draft-products'
    await payload.create({ collection: 'payload-branches', data: { name: branch }, user })
    vi.stubEnv('NODE_ENV', 'development')
    try {
      const product = await payload.create({
        collection,
        user,
        overrideAccess: false,
        data: { name: 'Original', _status: 'published' },
      })
      expect(stripeMocks.productsCreate).toHaveBeenCalledTimes(1)
      const target = { id: product.id, collection, user, overrideAccess: false } as const
      await payload.update({
        ...target,
        branch,
        draft: true,
        data: { name: 'Draft', _status: 'draft' },
      })
      await payload.db.updateOne({ id: product.id, collection, data: { stripeID: 'live' } })
      expect((await payload.branches.merge(options)).merged).toHaveLength(1)
      expect(stripeMocks.productsUpdate).not.toHaveBeenCalled()
      expect(await payload.findByID({ ...target, draft: true })).toMatchObject({
        name: 'Draft',
        stripeID: 'live',
      })
      await payload.update({ ...target, data: { _status: 'published' } })
      expect(stripeMocks.productsCreate).toHaveBeenCalledTimes(1)
      expect(stripeMocks.productsUpdate).toHaveBeenCalledExactlyOnceWith(
        'live',
        expect.objectContaining({ name: 'Draft' }),
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('should create products', async ({ payload }) => {
    const product = await payload.create({
      collection: 'products',
      data: {
        name: 'Test Product',
      },
      overrideAccess: true,
    })

    expect(product).toHaveProperty('name', 'Test Product')
  })

  test.describe('REST API proxy', () => {
    test('should deny anonymous requests before invoking Stripe', async ({ restClient }) => {
      const response = await restClient.POST('/stripe/rest', {
        auth: false,
        body: JSON.stringify({ stripeArgs: [{ limit: 2 }], stripeMethod: 'customers.list' }),
      })

      expect(response.status).toBe(401)
      expect(stripeMocks.Stripe).not.toHaveBeenCalled()
      expect(stripeMocks.customersList).not.toHaveBeenCalled()
    })

    test('should deny regular authenticated users before invoking Stripe', async ({
      payload,
      restClient,
    }) => {
      await payload.create({
        collection: 'users',
        data: {
          ...regularUser,
          roles: ['user'],
        },
        overrideAccess: true,
      })
      const loginResult = await payload.login({
        collection: 'users',
        data: {
          email: regularUser.email,
          password: regularUser.password,
        },
        overrideAccess: true,
      })

      const response = await restClient.POST('/stripe/rest', {
        auth: false,
        body: JSON.stringify({ stripeArgs: [{ limit: 2 }], stripeMethod: 'customers.list' }),
        headers: {
          Authorization: `JWT ${loginResult.token}`,
        },
      })

      expect(response.status).toBe(403)
      expect(stripeMocks.Stripe).not.toHaveBeenCalled()
      expect(stripeMocks.customersList).not.toHaveBeenCalled()
    })

    test('should allow an admin to invoke an exactly listed Stripe method from a branch', async ({
      payload,
      restClient,
    }) => {
      const branch = 'stripe-proxy'
      const { user } = await payload.login({ collection: 'users', data: devUser })
      await payload.create({ collection: 'payload-branches', data: { name: branch }, user })
      await restClient.login({ slug: 'users', credentials: devUser })

      const response = await restClient.POST('/stripe/rest', {
        body: JSON.stringify({ stripeArgs: [{ limit: 2 }], stripeMethod: 'customers.list' }),
        query: { branch },
      })

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ data: stripeCustomerList, status: 200 })
      expect(stripeMocks.Stripe).toHaveBeenCalledExactlyOnceWith('sk_test_123', {
        apiVersion: '2022-08-01',
        appInfo: {
          name: 'Stripe Payload Plugin',
          url: 'https://payloadcms.com',
        },
      })
      expect(stripeMocks.customersList).toHaveBeenCalledExactlyOnceWith({ limit: 2 })
    })

    test('should reject an unlisted Stripe method before invoking Stripe', async ({
      restClient,
    }) => {
      await restClient.login({ slug: 'users', credentials: devUser })

      const response = await restClient.POST('/stripe/rest', {
        body: JSON.stringify({
          stripeArgs: [{ email: 'test@example.com' }],
          stripeMethod: 'customers.create',
        }),
      })

      expect(response.status).toBe(400)
      expect(stripeMocks.Stripe).not.toHaveBeenCalled()
      expect(stripeMocks.customersList).not.toHaveBeenCalled()
    })
  })

  test('should preserve Stripe-managed fields during API updates', async ({
    payload,
    restClient,
  }) => {
    await restClient.login({
      slug: 'users',
      credentials: devUser,
    })

    const product = await payload.create({
      collection: 'products',
      data: {
        name: 'Managed Product',
      },
      overrideAccess: true,
    })
    vi.stubEnv('NODE_ENV', 'development')

    try {
      const response = await restClient.PATCH(`/products/${product.id}`, {
        body: JSON.stringify({
          name: 'Updated Product',
          skipSync: true,
          stripeID: 'product_submitted',
        }),
      })
      const { doc } = await response.json()

      expect(response.status).toBe(200)
      expect(stripeMocks.productsUpdate).toHaveBeenCalledOnce()
      expect(doc.stripeID).toBe(product.stripeID)
      expect(doc.skipSync).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  test('should generate Stripe-managed fields during API creates', async ({ restClient }) => {
    await restClient.login({
      slug: 'users',
      credentials: devUser,
    })

    vi.stubEnv('NODE_ENV', 'development')

    try {
      const response = await restClient.POST('/products', {
        body: JSON.stringify({
          name: 'Managed Product',
          skipSync: true,
          stripeID: 'product_submitted',
        }),
      })
      const { doc } = await response.json()

      expect(response.status).toBe(201)
      expect(stripeMocks.productsCreate).toHaveBeenCalledOnce()
      expect(doc.stripeID).toBe('product_generated')
      expect(doc.skipSync).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  // Test various common API calls like `products.create`, etc.
  // Send the requests through the Payload->Stripe proxy
  // Query Stripe directly to ensure the data is as expected
  test.todo('should open REST API proxy')

  // Test various common webhook events like `product.created`, etc.
  // These could potentially be mocked
  test.todo('should handle incoming Stripe webhook events')

  // Test that the data is synced to Stripe automatically without the use of custom hooks/proxy
  // I.e. the `sync` config option
  test.todo('should auto-sync data based on config')
})
