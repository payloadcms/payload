import { createRequire } from 'node:module'
import { fileURLToPath } from 'url'
import { expect, vi } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'

const stripeMock = vi.hoisted(() => {
  const customers = new Map<string, { email: string; id: string; object: 'customer' }>()
  let paymentIntentSequence = 0
  const paymentIntents = new Map<
    string,
    {
      amount: number
      client_secret: string
      currency: string
      customer: string
      id: string
      metadata: Record<string, string>
      object: 'payment_intent'
      status: 'succeeded'
    }
  >()

  return {
    createCustomer: (email: string) => {
      const customer = {
        id: `cus_test_${customers.size + 1}`,
        email,
        object: 'customer' as const,
      }

      customers.set(email, customer)

      return customer
    },
    createPaymentIntent: ({
      amount,
      currency,
      customer,
      metadata,
    }: {
      amount: number
      currency: string
      customer: string
      metadata: Record<string, string>
    }) => {
      const id = `pi_test_${++paymentIntentSequence}`
      const paymentIntent = {
        id,
        amount,
        client_secret: `${id}_secret_test`,
        currency: currency.toLowerCase(),
        customer,
        metadata,
        object: 'payment_intent' as const,
        status: 'succeeded' as const,
      }

      paymentIntents.set(id, paymentIntent)

      return paymentIntent
    },
    paymentCount: () => paymentIntents.size,
    findCustomer: (email: string) => customers.get(email),
    findPaymentIntent: (id: string) => paymentIntents.get(id),
    reset: () => {
      customers.clear()
      paymentIntents.clear()
    },
  }
})

const stripeMockModule = () => ({
  default: class Stripe {
    customers = {
      create: ({ email }: { email: string }) => Promise.resolve(stripeMock.createCustomer(email)),
      list: ({ email }: { email: string }) =>
        Promise.resolve({
          data: stripeMock.findCustomer(email) ? [stripeMock.findCustomer(email)] : [],
          has_more: false,
          object: 'list',
          url: '/v1/customers',
        }),
    }

    paymentIntents = {
      create: (data: {
        amount: number
        currency: string
        customer: string
        metadata: Record<string, string>
      }) => Promise.resolve(stripeMock.createPaymentIntent(data)),
      retrieve: (id: string) => {
        const paymentIntent = stripeMock.findPaymentIntent(id)

        if (!paymentIntent) {
          return Promise.reject(new Error(`Unknown test PaymentIntent: ${id}`))
        }

        return Promise.resolve(paymentIntent)
      },
    }
  },
})

// The plugin imports the `stripe` package by bare specifier from its own source,
// so the test file cannot resolve it directly. Resolve it from the plugin package
// instead, then target stripe's ESM build (the entry Vitest loads for the plugin's
// `import Stripe from 'stripe'`) so the mock intercepts the real request.
const stripeEntry = createRequire(
  fileURLToPath(new URL('../../packages/plugin-ecommerce/package.json', import.meta.url)),
)
  .resolve('stripe')
  .replace(/\/cjs\/stripe\.cjs\.node\.js$/, '/esm/stripe.esm.node.js')

vi.doMock(stripeEntry, stripeMockModule)

const originalStripeSecretKey = process.env.STRIPE_SECRET_KEY
process.env.STRIPE_SECRET_KEY = 'sk_test_offline'

// Helper to create a guest cart with items
async function createGuestCartWithItems(client: RESTClient, productId: string, variantId?: string) {
  const createResponse = await client
    .POST('/carts', {
      auth: false,
      body: JSON.stringify({
        currency: 'USD',
        items: [],
      }),
    })
    .then((res) => res.json())

  const cartId = createResponse.doc.id
  const cartSecret = createResponse.doc.secret

  // Add an item using the add-item endpoint
  await client
    .POST(`/carts/${cartId}/add-item`, {
      auth: false,
      body: JSON.stringify({
        item: {
          product: productId,
          ...(variantId ? { variant: variantId } : {}),
        },
        quantity: 1,
        secret: cartSecret,
      }),
    })
    .then((res) => res.json())

  return { cartId, cartSecret }
}

test.suite('ecommerce', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeEach(() => {
    stripeMock.reset()
  })

  test.afterAll(() => {
    if (originalStripeSecretKey === undefined) {
      delete process.env.STRIPE_SECRET_KEY
    } else {
      process.env.STRIPE_SECRET_KEY = originalStripeSecretKey
    }
  })

  test('should add a variants collection', async ({ payload }) => {
    const variants = await payload.find({
      collection: 'variants',
      depth: 0,
      limit: 1,
      overrideAccess: true,
    })

    expect(variants).toBeTruthy()
  })

  test('should not inject authorship fields into ecommerce collections', ({ payload }) => {
    const ecommerceSlugs = [
      'products',
      'variants',
      'variantTypes',
      'variantOptions',
      'carts',
      'orders',
      'transactions',
      'addresses',
    ]

    const presentSlugs = ecommerceSlugs.filter((slug) => Boolean(payload.collections[slug]))
    expect(presentSlugs.length).toBeGreaterThan(0)

    for (const slug of presentSlugs) {
      const fields = payload.collections[slug].config.fields
      const names = fields.filter((f) => 'name' in f).map((f) => (f as { name: string }).name)
      expect(names).not.toContain('createdBy')
      expect(names).not.toContain('updatedBy')
    }
  })

  test('should only merge plugin translations for supportedLanguages', ({ payload }) => {
    // The shared test buildConfig defaults supportedLanguages to { de, en, es }.
    const supportedLangKeys = Object.keys(payload.config.i18n.supportedLanguages).sort()
    expect(supportedLangKeys).toEqual(['de', 'en', 'es'])

    for (const lang of supportedLangKeys) {
      expect(payload.config.i18n.translations[lang]).toHaveProperty('plugin-ecommerce')
    }

    // Plugin must not pollute non-supported languages (e.g. ar, fr).
    const arTranslations = payload.config.i18n.translations.ar as
      | Record<string, unknown>
      | undefined

    expect(arTranslations?.['plugin-ecommerce']).toBeUndefined()
  })

  test.describe('guest cart access', () => {
    test('should allow guest users to create carts', async ({ restClient }) => {
      // Create a cart without authentication
      const cartResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      expect(cartResponse).toBeTruthy()
      expect(cartResponse.doc.id).toBeTruthy()
      expect(cartResponse.doc.secret).toBeTruthy() // Secret should be returned on creation
    })

    test('should allow access to cart with valid secret', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id
      const cartSecret = createResponse.doc.secret

      // Read the cart with the secret
      const readResponse = await restClient
        .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
        .then((res) => res.json())

      expect(readResponse).toBeTruthy()
      expect(readResponse.id).toBe(cartId)
      expect(readResponse.secret).toBeUndefined() // Secret should NOT be returned on subsequent reads
    })

    test('should allow updating cart with valid secret', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id
      const cartSecret = createResponse.doc.secret

      // Update the cart with the secret
      const updateResponse = await restClient
        .PATCH(`/carts/${cartId}?secret=${cartSecret}`, {
          auth: false,
          body: JSON.stringify({
            purchasedAt: new Date().toISOString(),
          }),
        })
        .then((res) => res.json())

      expect(updateResponse).toBeTruthy()
      expect(updateResponse.doc.id).toBe(cartId)
      expect(updateResponse.doc.purchasedAt).toBeTruthy()
    })

    test('should allow deleting cart with valid secret', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id
      const cartSecret = createResponse.doc.secret

      // Delete the cart with the secret
      const deleteResponse = await restClient
        .DELETE(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
        .then((res) => res.json())

      expect(deleteResponse).toBeTruthy()
    })

    test('should deny access without valid secret', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id

      // Try to read the cart without the secret
      const readResponse = await restClient.GET(`/carts/${cartId}`, { auth: false })

      // Should return 403 Forbidden since access is denied
      expect(readResponse.status).toBe(403)
    })

    test('should deny access with incorrect secret', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id

      // Try to read the cart with an incorrect secret
      const readResponse = await restClient.GET(`/carts/${cartId}?secret=incorrect-secret`, {
        auth: false,
      })

      expect(readResponse.status).toBe(404)
    })

    test('should not expose secret field directly', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id
      const cartSecret = createResponse.doc.secret

      // Try to read only the secret field
      const readResponse = await restClient
        .GET(`/carts/${cartId}?select=secret&secret=${cartSecret}`, { auth: false })
        .then((res) => res.json())

      // Secret should not be included even with select query
      expect(readResponse.secret).toBeUndefined()
    })

    test('should deny creating cart with custom secret', async ({ restClient }) => {
      // Try to create a cart with a custom secret
      const createResponse = await restClient.POST('/carts', {
        auth: false,
        body: JSON.stringify({
          items: [],
          secret: 'custom-secret',
        }),
      })

      const result = await createResponse.json()

      // The custom secret should be rejected by field access control
      expect(result.doc.secret).not.toBe('custom-secret')
    })

    test('should deny updating secret field', async ({ restClient }) => {
      // Create a cart without authentication
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = createResponse.doc.id
      const cartSecret = createResponse.doc.secret

      // Try to update the secret
      const updateResponse = await restClient
        .PATCH(`/carts/${cartId}?secret=${cartSecret}`, {
          auth: false,
          body: JSON.stringify({
            secret: 'new-secret',
          }),
        })
        .then((res) => res.json())

      // Secret should not have been updated
      expect(updateResponse.doc.secret).toBeUndefined()

      // Verify cart is still accessible with original secret
      const verifyResponse = await restClient
        .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
        .then((res) => res.json())

      expect(verifyResponse.id).toBe(cartId)
    })
  })

  test.describe('cart item endpoints', () => {
    let productId: string
    let variantId: string

    test.beforeAll(async ({ payloadInstance: payload }) => {
      // Get an existing product and variant from seed data
      const products = await payload.find({
        collection: 'products',
        limit: 1,
        overrideAccess: true,
      })
      productId = products.docs[0]?.id as string

      const variants = await payload.find({
        collection: 'variants',
        limit: 1,
        overrideAccess: true,
      })
      variantId = variants.docs[0]?.id as string
    })

    test.describe('add-item endpoint', () => {
      test('should add an item to a guest cart', async ({ restClient }) => {
        // Create a cart without authentication
        const createResponse = await restClient
          .POST('/carts', {
            auth: false,
            body: JSON.stringify({
              currency: 'USD',
              items: [],
            }),
          })
          .then((res) => res.json())

        const cartId = createResponse.doc.id
        const cartSecret = createResponse.doc.secret

        // Add an item using the endpoint
        const addItemResponse = await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: {
                product: productId,
              },
              quantity: 2,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(addItemResponse.success).toBe(true)
        expect(addItemResponse.message).toBeTruthy()

        // Verify item was added
        const cartResponse = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartResponse.items).toHaveLength(1)
        expect(cartResponse.items[0].quantity).toBe(2)
      })

      test('should add item with variant to cart', async ({ restClient }) => {
        const createResponse = await restClient
          .POST('/carts', {
            auth: false,
            body: JSON.stringify({
              currency: 'USD',
              items: [],
            }),
          })
          .then((res) => res.json())

        const cartId = createResponse.doc.id
        const cartSecret = createResponse.doc.secret

        const addItemResponse = await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: {
                product: productId,
                variant: variantId,
              },
              quantity: 1,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(addItemResponse.success).toBe(true)

        const cartResponse = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartResponse.items).toHaveLength(1)
        expect(cartResponse.items[0].variant).toBeTruthy()
      })

      test('should increment quantity when adding same item', async ({ restClient }) => {
        const createResponse = await restClient
          .POST('/carts', {
            auth: false,
            body: JSON.stringify({
              currency: 'USD',
              items: [],
            }),
          })
          .then((res) => res.json())

        const cartId = createResponse.doc.id
        const cartSecret = createResponse.doc.secret

        // Add item first time
        await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: { product: productId },
              quantity: 2,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        // Add same item again
        await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: { product: productId },
              quantity: 3,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        const cartResponse = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        // Should have single item with combined quantity
        expect(cartResponse.items).toHaveLength(1)
        expect(cartResponse.items[0].quantity).toBe(5)
      })

      test('should require cart ID to add item', async ({ restClient }) => {
        const addItemResponse = await restClient.POST(`/carts/nonexistent-cart-id/add-item`, {
          auth: false,
          body: JSON.stringify({
            item: { product: productId },
            quantity: 1,
            secret: 'any-secret',
          }),
        })

        // Should return 404 or error when cart doesn't exist
        expect(addItemResponse.status).not.toBe(200)
      })

      test('should require product in add item request', async ({ restClient }) => {
        const createResponse = await restClient
          .POST('/carts', {
            auth: false,
            body: JSON.stringify({
              currency: 'USD',
              items: [],
            }),
          })
          .then((res) => res.json())

        const cartId = createResponse.doc.id
        const cartSecret = createResponse.doc.secret

        const addItemResponse = await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              quantity: 1,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(addItemResponse.success).toBe(false)
      })
    })

    test.describe('remove-item endpoint', () => {
      test('should remove an item from cart', async ({ restClient }) => {
        const { cartId, cartSecret } = await createGuestCartWithItems(restClient, productId)

        // Get cart to find item ID
        const cartBefore = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartBefore.items).toHaveLength(1)
        const itemId = cartBefore.items[0].id

        // Remove the item
        const removeResponse = await restClient
          .POST(`/carts/${cartId}/remove-item`, {
            auth: false,
            body: JSON.stringify({
              itemID: itemId,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(removeResponse.success).toBe(true)

        // Verify item was removed
        const cartAfter = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartAfter.items).toHaveLength(0)
      })

      test('should fail to remove nonexistent item', async ({ restClient }) => {
        const { cartId, cartSecret } = await createGuestCartWithItems(restClient, productId)

        const removeResponse = await restClient
          .POST(`/carts/${cartId}/remove-item`, {
            auth: false,
            body: JSON.stringify({
              itemID: 'nonexistent-item-id',
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(removeResponse.success).toBe(false)
      })
    })

    test.describe('update-item endpoint', () => {
      test('should update item quantity directly', async ({ restClient }) => {
        const { cartId, cartSecret } = await createGuestCartWithItems(restClient, productId)

        const cartBefore = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        const itemId = cartBefore.items[0].id

        // Set quantity to 5
        const updateResponse = await restClient
          .POST(`/carts/${cartId}/update-item`, {
            auth: false,
            body: JSON.stringify({
              itemID: itemId,
              quantity: 5,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(updateResponse.success).toBe(true)

        const cartAfter = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartAfter.items[0].quantity).toBe(5)
      })

      test('should increment item quantity with $inc operator', async ({ restClient }) => {
        const { cartId, cartSecret } = await createGuestCartWithItems(restClient, productId)

        const cartBefore = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        const itemId = cartBefore.items[0].id
        const initialQuantity = cartBefore.items[0].quantity

        // Increment by 3
        const updateResponse = await restClient
          .POST(`/carts/${cartId}/update-item`, {
            auth: false,
            body: JSON.stringify({
              itemID: itemId,
              quantity: { $inc: 3 },
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(updateResponse.success).toBe(true)

        const cartAfter = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartAfter.items[0].quantity).toBe(initialQuantity + 3)
      })

      test('should decrement item quantity with $inc operator', async ({ restClient }) => {
        // First create a cart with quantity > 1
        const createResponse = await restClient
          .POST('/carts', {
            auth: false,
            body: JSON.stringify({
              currency: 'USD',
              items: [],
            }),
          })
          .then((res) => res.json())

        const cartId = createResponse.doc.id
        const cartSecret = createResponse.doc.secret

        // Add item with quantity 5
        await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: { product: productId },
              quantity: 5,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        const cartBefore = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        const itemId = cartBefore.items[0].id

        // Decrement by 2
        const updateResponse = await restClient
          .POST(`/carts/${cartId}/update-item`, {
            auth: false,
            body: JSON.stringify({
              itemID: itemId,
              quantity: { $inc: -2 },
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(updateResponse.success).toBe(true)

        const cartAfter = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartAfter.items[0].quantity).toBe(3)
      })

      test('should remove item when quantity reaches zero', async ({ restClient }) => {
        const { cartId, cartSecret } = await createGuestCartWithItems(restClient, productId)

        const cartBefore = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        const itemId = cartBefore.items[0].id

        // Set quantity to 0
        await restClient
          .POST(`/carts/${cartId}/update-item`, {
            auth: false,
            body: JSON.stringify({
              itemID: itemId,
              quantity: 0,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        const cartAfter = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartAfter.items).toHaveLength(0)
      })
    })

    test.describe('clear endpoint', () => {
      test('should clear all items from cart', async ({ restClient }) => {
        // Create cart with multiple items
        const createResponse = await restClient
          .POST('/carts', {
            auth: false,
            body: JSON.stringify({
              currency: 'USD',
              items: [],
            }),
          })
          .then((res) => res.json())

        const cartId = createResponse.doc.id
        const cartSecret = createResponse.doc.secret

        // Add multiple items
        await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: { product: productId },
              quantity: 2,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        await restClient
          .POST(`/carts/${cartId}/add-item`, {
            auth: false,
            body: JSON.stringify({
              item: { product: productId, variant: variantId },
              quantity: 1,
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        // Verify items exist
        const cartBefore = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartBefore.items.length).toBeGreaterThan(0)

        // Clear the cart
        const clearResponse = await restClient
          .POST(`/carts/${cartId}/clear`, {
            auth: false,
            body: JSON.stringify({
              secret: cartSecret,
            }),
          })
          .then((res) => res.json())

        expect(clearResponse.success).toBe(true)

        // Verify cart is empty
        const cartAfter = await restClient
          .GET(`/carts/${cartId}?secret=${cartSecret}`, { auth: false })
          .then((res) => res.json())

        expect(cartAfter.items).toHaveLength(0)
      })

      test('should fail to clear nonexistent cart', async ({ restClient }) => {
        const clearResponse = await restClient.POST(`/carts/nonexistent-cart-id/clear`, {
          auth: false,
          body: JSON.stringify({
            secret: 'any-secret',
          }),
        })

        expect(clearResponse.status).not.toBe(200)
      })
    })
  })

  test.describe('cart merge endpoint', () => {
    let productId: string
    let variantId: string

    test.beforeAll(async ({ payloadInstance: payload }) => {
      const products = await payload.find({
        collection: 'products',
        limit: 1,
        overrideAccess: true,
      })
      productId = products.docs[0]?.id as string

      const variants = await payload.find({
        collection: 'variants',
        limit: 1,
        overrideAccess: true,
      })
      variantId = variants.docs[0]?.id as string
    })

    test('should merge guest cart into user cart', async ({ payload, restClient }) => {
      // Create a guest cart with items
      const { cartId: guestCartId, cartSecret } = await createGuestCartWithItems(
        restClient,
        productId,
      )

      // Create a user and log in
      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `merge-test-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      // Create a cart for the user with different items
      const userCartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      const userCartId = userCartResponse.doc.id

      // Add different item to user's cart
      await restClient
        .POST(`/carts/${userCartId}/add-item`, {
          body: JSON.stringify({
            item: { product: productId, variant: variantId },
            quantity: 2,
          }),
        })
        .then((res) => res.json())

      // Merge guest cart into user cart
      const mergeResponse = await restClient
        .POST(`/carts/${userCartId}/merge`, {
          body: JSON.stringify({
            sourceCartID: guestCartId,
            sourceSecret: cartSecret,
          }),
        })
        .then((res) => res.json())

      expect(mergeResponse.success).toBe(true)

      // Verify merged cart has all items
      const mergedCart = await restClient.GET(`/carts/${userCartId}`).then((res) => res.json())

      // Should have items from both carts
      expect(mergedCart.items.length).toBeGreaterThanOrEqual(1)
    })

    test('should combine quantities when merging same items', async ({ payload, restClient }) => {
      // Create guest cart with product (quantity 3)
      const createResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            currency: 'USD',
            items: [],
          }),
        })
        .then((res) => res.json())

      const guestCartId = createResponse.doc.id
      const cartSecret = createResponse.doc.secret

      await restClient
        .POST(`/carts/${guestCartId}/add-item`, {
          auth: false,
          body: JSON.stringify({
            item: { product: productId },
            quantity: 3,
            secret: cartSecret,
          }),
        })
        .then((res) => res.json())

      // Create a user and log in
      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `merge-combine-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      // Create user cart with same product (quantity 2)
      const userCartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      const userCartId = userCartResponse.doc.id

      await restClient
        .POST(`/carts/${userCartId}/add-item`, {
          body: JSON.stringify({
            item: { product: productId },
            quantity: 2,
          }),
        })
        .then((res) => res.json())

      // Merge
      await restClient
        .POST(`/carts/${userCartId}/merge`, {
          body: JSON.stringify({
            sourceCartID: guestCartId,
            sourceSecret: cartSecret,
          }),
        })
        .then((res) => res.json())

      // Verify quantities were combined
      const mergedCart = await restClient.GET(`/carts/${userCartId}`).then((res) => res.json())

      const mergedItem = mergedCart.items.find(
        (item: { product: string }) =>
          item.product === productId || (item.product as { id: string })?.id === productId,
      )
      expect(mergedItem.quantity).toBe(5) // 3 + 2
    })

    test('should delete source cart after merge', async ({ payload, restClient }) => {
      const { cartId: guestCartId, cartSecret } = await createGuestCartWithItems(
        restClient,
        productId,
      )

      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `merge-delete-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      const userCartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      await restClient
        .POST(`/carts/${userCartResponse.doc.id}/merge`, {
          body: JSON.stringify({
            sourceCartID: guestCartId,
            sourceSecret: cartSecret,
          }),
        })
        .then((res) => res.json())

      // Try to access guest cart - should fail
      const guestCartResponse = await restClient.GET(`/carts/${guestCartId}?secret=${cartSecret}`, {
        auth: false,
      })

      expect(guestCartResponse.status).toBe(404)
    })

    test('should require authentication for merge', async ({ restClient }) => {
      const { cartId: guestCartId, cartSecret } = await createGuestCartWithItems(
        restClient,
        productId,
      )

      // Create another guest cart to try to merge into
      const targetCartResponse = await restClient
        .POST('/carts', {
          auth: false,
          body: JSON.stringify({
            currency: 'USD',
            items: [],
          }),
        })
        .then((res) => res.json())

      const targetCartId = targetCartResponse.doc.id

      // Try to merge without authentication
      const mergeResponse = await restClient
        .POST(`/carts/${targetCartId}/merge`, {
          auth: false,
          body: JSON.stringify({
            sourceCartID: guestCartId,
            sourceSecret: cartSecret,
          }),
        })
        .then((res) => res.json())

      expect(mergeResponse.success).toBe(false)
      expect(mergeResponse.message).toContain('Authentication required')
    })

    test('should fail merge with invalid source secret', async ({ payload, restClient }) => {
      const { cartId: guestCartId } = await createGuestCartWithItems(restClient, productId)

      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `merge-invalid-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      const userCartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      const mergeResponse = await restClient
        .POST(`/carts/${userCartResponse.doc.id}/merge`, {
          body: JSON.stringify({
            sourceCartID: guestCartId,
            sourceSecret: 'invalid-secret',
          }),
        })
        .then((res) => res.json())

      expect(mergeResponse.success).toBe(false)
    })
  })

  test.describe('authenticated user cart operations', () => {
    let productId: string

    test.beforeAll(async ({ payloadInstance: payload }) => {
      const products = await payload.find({
        collection: 'products',
        limit: 1,
        overrideAccess: true,
      })
      productId = products.docs[0]?.id as string
    })

    test('should allow authenticated users to access their cart without secret', async ({
      payload,
      restClient,
    }) => {
      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `auth-cart-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      // Create cart for user
      const cartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = cartResponse.doc.id

      // Access cart without secret (authenticated)
      const getResponse = await restClient.GET(`/carts/${cartId}`).then((res) => res.json())

      expect(getResponse.id).toBe(cartId)
    })

    test('should allow authenticated users to add items without secret', async ({
      payload,
      restClient,
    }) => {
      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `auth-add-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      const cartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      const cartId = cartResponse.doc.id

      // Add item without secret
      const addItemResponse = await restClient
        .POST(`/carts/${cartId}/add-item`, {
          body: JSON.stringify({
            item: { product: productId },
            quantity: 1,
          }),
        })
        .then((res) => res.json())

      expect(addItemResponse.success).toBe(true)
    })

    test('should not generate secret for authenticated user carts', async ({
      payload,
      restClient,
    }) => {
      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `auth-nosecret-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      const cartResponse = await restClient
        .POST('/carts', {
          body: JSON.stringify({
            currency: 'USD',
            customer: testUser.id,
            items: [],
          }),
        })
        .then((res) => res.json())

      // Secret should not be returned for authenticated user carts
      expect(cartResponse.doc.secret).toBeUndefined()
    })
  })

  test.describe('cart transfer to user', () => {
    let productId: string

    test.beforeAll(async ({ payloadInstance: payload }) => {
      const products = await payload.find({
        collection: 'products',
        limit: 1,
        overrideAccess: true,
      })
      productId = products.docs[0]?.id as string
    })

    test('should allow transferring guest cart to user by updating customer field', async ({
      payload,
      restClient,
    }) => {
      // Create guest cart with items
      const { cartId: guestCartId, cartSecret } = await createGuestCartWithItems(
        restClient,
        productId,
      )

      // Create a user
      const testUser = await payload.create({
        collection: 'users',
        data: {
          email: `transfer-${Date.now()}@test.com`,
          password: 'test123',
        },
        overrideAccess: true,
      })

      // Login as the user
      await restClient.login({
        slug: 'users',
        credentials: {
          email: testUser.email,
          password: 'test123',
        },
      })

      // Transfer the cart by updating customer field
      // Using the secret to access the guest cart for update
      const transferResponse = await restClient
        .PATCH(`/carts/${guestCartId}?secret=${cartSecret}`, {
          auth: false,
          body: JSON.stringify({
            customer: testUser.id,
          }),
        })
        .then((res) => res.json())

      // Customer field may be populated (object) or just ID depending on depth
      const customerId =
        typeof transferResponse.doc.customer === 'object'
          ? transferResponse.doc.customer.id
          : transferResponse.doc.customer
      expect(customerId).toBe(testUser.id)

      // User should now be able to access cart without secret
      const userCartResponse = await restClient
        .GET(`/carts/${guestCartId}`)
        .then((res) => res.json())

      expect(userCartResponse.id).toBe(guestCartId)
      expect(userCartResponse.items).toHaveLength(1)
    })
  })

  for (const collection of ['products', 'variants'] as const) {
    test(`content branching prices ${collection} on the selected branch and checks live stock`, async ({
      payload,
      restClient,
    }) => {
      const { user } = await payload.login({ collection: 'users', data: devUser })
      const branch = 'checkout'
      const release = await payload.create({
        collection: 'payload-branches',
        data: { name: branch },
        user,
      })
      const item =
        collection === 'products'
          ? await payload.findOne({ collection, user, where: { name: { equals: 'Hat' } } })
          : await payload.findOne({
              collection,
              depth: 0,
              user,
              where: { inventory: { equals: 10 } },
            })
      if (!item) {
        throw new Error('Missing checkout fixture')
      }
      const target = { id: item.id, collection, user }
      const parent = 'product' in item ? item.product : item.id
      const productID = typeof parent === 'object' ? parent.id : parent
      await payload.update({
        ...target,
        data: { _status: 'published', inventory: 10, priceInUSD: 10000 },
      })
      const { cartId, cartSecret } = await createGuestCartWithItems(
        restClient,
        productID,
        collection === 'variants' ? item.id : undefined,
      )
      try {
        await payload.update({
          ...target,
          branch,
          data: { _status: 'published', priceInUSD: 5000 },
        })
        const body = JSON.stringify({
          cartID: cartId,
          customerEmail: 'checkout@example.com',
          secret: cartSecret,
        })
        const denied = await restClient.POST('/payments/stripe/initiate', {
          auth: false,
          body,
          query: { branch },
        })
        expect(denied.status).toBe(403)
        expect(stripeMock.paymentCount()).toBe(0)
        await restClient.login({ slug: 'users' })
        const initiate = (selected?: string) =>
          restClient.POST('/payments/stripe/initiate', { body, query: { branch: selected } })
        let branchPaymentID: string | undefined
        for (const [selected, amount] of [
          [branch, 5000],
          [undefined, 10000],
        ] as const) {
          const response = await initiate(selected)
          expect(response.status).toBe(200)
          const { paymentIntentID } = await response.json()
          expect(stripeMock.findPaymentIntent(paymentIntentID)?.amount).toBe(amount)
          if (selected) {
            branchPaymentID = paymentIntentID
          }
        }
        expect((await payload.findByID({ id: cartId, collection: 'carts', user })).subtotal).toBe(
          10000,
        )
        // A sale after staging must block a new payment even though the branch still has stock.
        await payload.db.updateOne({ id: target.id, collection, data: { inventory: 0 } })
        expect((await initiate(branch)).status).toBe(400)
        expect(stripeMock.paymentCount()).toBe(2)
        await payload.db.updateOne({ id: target.id, collection, data: { inventory: 10 } })

        const confirmation = await restClient.POST('/payments/stripe/confirm-order', {
          body: JSON.stringify({
            cartID: cartId,
            paymentIntentID: branchPaymentID,
            secret: cartSecret,
          }),
          query: { branch },
        })
        expect(confirmation.status).toBe(200)
        expect((await payload.findByID(target)).inventory).toBe(9)
        for (const slug of ['addresses', 'carts', 'orders', 'transactions'] as const) {
          expect(payload.config.branching.branchableCollections.has(slug)).toBe(false)
        }
      } finally {
        await payload.delete({ id: cartId, branch, collection: 'carts', user })
        await payload.delete({ id: release.id, collection: 'payload-branches', user })
        await payload.update({
          ...target,
          data: { inventory: item.inventory, priceInUSD: item.priceInUSD },
        })
      }
      expect(
        (await payload.count({ collection: 'carts', where: { id: { equals: cartId } }, user }))
          .totalDocs,
      ).toBe(0)
    })
  }

  test('content branching preserves live product and variant inventory after a sale', async ({
    payload,
  }) => {
    const { user } = await payload.login({ collection: 'users', data: devUser })
    const branch = 'pricing'
    const release = await payload.create({
      collection: 'payload-branches',
      data: { name: branch },
      user,
    })
    for (const collection of ['products', 'variants'] as const) {
      const {
        docs: [item],
      } = await payload.find({
        collection,
        depth: 0,
        limit: 1,
        user,
        where:
          collection === 'products' ? { name: { equals: 'Hat' } } : { inventory: { equals: 10 } },
      })
      const target = { id: item!.id, collection, user }
      await payload.update({
        ...target,
        data: { _status: 'published', inventory: 10, priceInUSD: 1200 },
      })
      await payload.update({ ...target, branch, data: { _status: 'published', priceInUSD: 1500 } })
      await payload.branches.merge({ branch, dryRun: true, user })
      await payload.db.updateOne({ id: item!.id, collection, data: { inventory: { $inc: -1 } } })
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
      expect(await payload.findByID(target)).toMatchObject({ inventory: 9, priceInUSD: 1500 })
      await payload.update({
        ...target,
        branch,
        draft: true,
        data: { _status: 'draft', priceInUSD: 1800 },
      })
      await payload.db.updateOne({ id: item!.id, collection, data: { inventory: { $inc: -1 } } })
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
      expect(await payload.findByID({ ...target, draft: true })).toMatchObject({
        inventory: 8,
        priceInUSD: 1800,
      })
      expect(await payload.findByID(target)).toMatchObject({ inventory: 8, priceInUSD: 1500 })
      await payload.update({ ...target, data: { _status: 'published' } })
      expect(await payload.findByID(target)).toMatchObject({ inventory: 8, priceInUSD: 1800 })
      await payload.update({
        ...target,
        data: { inventory: item!.inventory, priceInUSD: item!.priceInUSD },
      })
    }
    const product = await payload.create({
      branch,
      collection: 'products',
      data: { name: 'New product', _status: 'published', inventory: 20 },
      user,
    })
    expect(product.inventory).not.toBe(20)
    // Even trusted writers that bypass field access cannot seed live stock.
    await payload.update({
      id: product.id,
      branch,
      collection: 'products',
      data: { inventory: 20 },
      overrideAccess: true,
      user,
    })
    expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
    const target = { id: product.id, collection: 'products', user } as const
    expect((await payload.findByID(target)).inventory).toBe(0)
    await payload.delete({ ...target, trash: false })
    await payload.delete({ id: release.id, collection: 'payload-branches', user })
  })

  test.describe('Stripe payment settlement', () => {
    test.for([
      { concurrent: true, requestOrder: 'simultaneous' },
      { concurrent: false, requestOrder: 'sequential replay' },
    ])(
      'should settle $requestOrder confirmation requests only once',
      async ({ concurrent }, { payload, restClient }) => {
        const customerEmail = 'stripe-replay@example.com'
        const products = await payload.find({
          collection: 'products',
          limit: 1,
          overrideAccess: true,
          where: {
            name: {
              equals: 'Hat',
            },
          },
        })
        const product = products.docs[0]!

        await payload.update({
          id: product.id,
          collection: 'products',
          data: {
            inventory: 10,
          },
          overrideAccess: true,
        })

        const productBefore = await payload.findByID({
          id: product.id,
          collection: 'products',
          depth: 0,
          overrideAccess: true,
        })
        const startingInventory = productBefore.inventory!
        const { cartId, cartSecret } = await createGuestCartWithItems(restClient, product.id)
        const initiateResponse = await restClient.POST('/payments/stripe/initiate', {
          auth: false,
          body: JSON.stringify({
            cartID: cartId,
            customerEmail,
            secret: cartSecret,
          }),
        })
        const initiateBody = await initiateResponse.json()

        expect(initiateResponse.status).toBe(200)

        const paymentIntentID = initiateBody.paymentIntentID as string
        const confirmationRequest = () =>
          restClient.POST('/payments/stripe/confirm-order', {
            auth: false,
            body: JSON.stringify({
              cartID: cartId,
              customerEmail,
              paymentIntentID,
              secret: cartSecret,
            }),
          })
        const [firstResponse, secondResponse] = concurrent
          ? await Promise.all([confirmationRequest(), confirmationRequest()])
          : [await confirmationRequest(), await confirmationRequest()]
        const [firstBody, secondBody] = await Promise.all([
          firstResponse.json(),
          secondResponse.json(),
        ])

        expect(firstResponse.status).toBe(200)
        expect(secondResponse.status).toBe(200)
        expect(firstBody).toEqual(secondBody)
        expect(firstBody.orderID).toBeTruthy()
        expect(firstBody.transactionID).toBeTruthy()
        expect(secondBody.transactionID).toBe(firstBody.transactionID)

        const transactions = await payload.find({
          collection: 'transactions',
          depth: 0,
          overrideAccess: true,
          where: {
            'stripe.paymentIntentID': {
              equals: paymentIntentID,
            },
          },
        })

        expect(transactions.totalDocs).toBe(1)
        expect(transactions.docs[0]?.cart).toBe(cartId)
        expect(transactions.docs[0]?.customerEmail).toBe(customerEmail)
        expect(transactions.docs[0]?.status).toBe('succeeded')
        expect(transactions.docs[0]?.order).toBe(firstBody.orderID)
        expect(transactions.docs[0]?.id).toBe(firstBody.transactionID)

        const canonicalOrders = await payload.find({
          collection: 'orders',
          depth: 0,
          overrideAccess: true,
          where: {
            transactions: {
              equals: transactions.docs[0]?.id,
            },
          },
        })

        expect(canonicalOrders.totalDocs).toBe(1)
        expect(canonicalOrders.docs[0]?.id).toBe(firstBody.orderID)
        expect(canonicalOrders.docs[0]?.transactions).toEqual([transactions.docs[0]?.id])

        const purchasedCart = await payload.findByID({
          id: cartId,
          collection: 'carts',
          depth: 0,
          overrideAccess: true,
        })

        expect(purchasedCart.purchasedAt).toBeTruthy()
        expect(purchasedCart.status).toBe('purchased')

        const productAfter = await payload.findByID({
          id: product.id,
          collection: 'products',
          depth: 0,
          overrideAccess: true,
        })

        expect(productAfter.inventory).toBe(startingInventory - 1)
      },
    )
  })
})
