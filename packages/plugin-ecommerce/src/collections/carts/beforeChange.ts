import crypto from 'crypto'
import { APIError, type CollectionBeforeChangeHook } from 'payload'

import { MissingPrice } from '../../utilities/errorCodes.js'

type Props = {
  productsSlug: string
  variantsSlug: string
}

export const beforeChangeCart: (args: Props) => CollectionBeforeChangeHook =
  ({ productsSlug, variantsSlug }) =>
  async ({ data, operation, req }) => {
    // Generate a secret for guest cart access on creation
    if (operation === 'create' && !data.customer && !data.secret) {
      // Generate a cryptographically secure random string
      const secret = crypto.randomBytes(20).toString('hex')
      data.secret = secret

      // Store in context so afterRead hook can include it in the creation response
      if (!req.context) {
        req.context = {}
      }
      req.context.newCartSecret = secret
    }

    // Update subtotal based on items in the cart
    if (data.items && Array.isArray(data.items)) {
      const priceField = `priceIn${data.currency}`
      const isMissingPrice = (value: unknown): boolean =>
        typeof value !== 'number' || Number.isNaN(value)

      let subtotal = 0

      for (const item of data.items) {
        if (item.variant) {
          const id = typeof item.variant === 'object' ? item.variant.id : item.variant

          const variant = await req.payload.findByID({
            id,
            collection: variantsSlug,
            depth: 0,
            select: {
              [priceField]: true,
            },
          })

          const price = variant[priceField]
          if (isMissingPrice(price)) {
            throw new APIError(
              `Variant with ID ${variant.id} does not have a price in ${data.currency}.`,
              400,
              { code: MissingPrice, codes: [variant.id, data.currency] },
            )
          }

          subtotal += price * item.quantity
        } else {
          const id = typeof item.product === 'object' ? item.product.id : item.product

          const product = await req.payload.findByID({
            id,
            collection: productsSlug,
            depth: 0,
            select: {
              [priceField]: true,
            },
          })

          const price = product[priceField]
          if (isMissingPrice(price)) {
            throw new APIError(
              `Product with ID ${product.id} does not have a price in ${data.currency}.`,
              400,
              { code: MissingPrice, codes: [product.id, data.currency] },
            )
          }

          subtotal += price * item.quantity
        }
      }

      data.subtotal = subtotal
    } else {
      data.subtotal = 0
    }
  }
