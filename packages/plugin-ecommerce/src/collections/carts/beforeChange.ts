import crypto from 'crypto'
import { APIError, type CollectionBeforeChangeHook } from 'payload'

import { MissingPrice } from '../../utilities/errorCodes.js'

type Props = {
  productsSlug: string
  variantsSlug: string
}

type CartItem = {
  product?: unknown
  quantity?: number
  variant?: unknown
}

const refID = (value: unknown): unknown => {
  if (typeof value === 'object' && value !== null && 'id' in value) {
    return (value as { id?: unknown }).id
  }
  return value
}

const itemKey = (item: CartItem): string =>
  `${String(refID(item.product))}:${String(refID(item.variant))}`

export const beforeChangeCart: (args: Props) => CollectionBeforeChangeHook =
  ({ productsSlug, variantsSlug }) =>
  async ({ data, operation, originalDoc, req }) => {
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
      const previousDoc = originalDoc as { currency?: string; items?: CartItem[] } | undefined
      const sameCurrency = previousDoc?.currency === data.currency
      const previousItems =
        sameCurrency && Array.isArray(previousDoc?.items) ? previousDoc.items : []
      const sameItems =
        operation === 'update' &&
        previousItems.length === data.items.length &&
        previousItems.every(
          (item, index) =>
            itemKey(item) === itemKey(data.items[index]) &&
            item.quantity === data.items[index].quantity,
        )

      // Metadata-only updates, such as order finalization, keep the saved prices.
      if (sameItems) {
        return
      }

      const previousQuantities = new Map<string, number>()
      for (const item of previousItems) {
        const key = itemKey(item)
        previousQuantities.set(key, (previousQuantities.get(key) ?? 0) + (item.quantity ?? 0))
      }
      const validateAll = operation === 'create' || !sameCurrency

      let subtotal = 0

      for (const item of data.items) {
        const key = itemKey(item as CartItem)
        const previousQuantity = validateAll ? 0 : (previousQuantities.get(key) ?? 0)
        const needsPrice = validateAll || (item.quantity ?? 0) > previousQuantity

        if (item.variant) {
          const id = refID(item.variant)

          const variant = await req.payload.findByID({
            id,
            collection: variantsSlug,
            depth: 0,
            select: {
              [priceField]: true,
            },
          })

          const price = variant[priceField]
          if (needsPrice && isMissingPrice(price)) {
            throw new APIError(
              `Variant with ID ${variant.id} does not have a price in ${data.currency}.`,
              400,
              { code: MissingPrice, codes: [variant.id, data.currency] },
            )
          }

          subtotal += (isMissingPrice(price) ? 0 : price) * item.quantity
        } else {
          const id = refID(item.product)

          const product = await req.payload.findByID({
            id,
            collection: productsSlug,
            depth: 0,
            select: {
              [priceField]: true,
            },
          })

          const price = product[priceField]
          if (needsPrice && isMissingPrice(price)) {
            throw new APIError(
              `Product with ID ${product.id} does not have a price in ${data.currency}.`,
              400,
              { code: MissingPrice, codes: [product.id, data.currency] },
            )
          }

          subtotal += (isMissingPrice(price) ? 0 : price) * item.quantity
        }
      }

      data.subtotal = subtotal
    } else {
      data.subtotal = 0
    }
  }
