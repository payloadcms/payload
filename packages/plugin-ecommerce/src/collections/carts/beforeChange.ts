import type { CollectionBeforeChangeHook } from 'payload'

import crypto from 'crypto'
import { APIError } from 'payload'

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

      let subtotal = 0

      for (const item of data.items) {
        const reference = item.variant || item.product
        const id = typeof reference === 'object' ? reference.id : reference
        const doc = await req.payload.findByID({
          id,
          collection: item.variant ? variantsSlug : productsSlug,
          depth: 0,
          select: { [priceField]: true },
        })
        const price = doc[priceField]

        if (!Number.isFinite(price)) {
          // @ts-expect-error - translations are not typed in plugins yet
          throw new APIError(req.t('plugin-ecommerce:priceNotSet'), 400, {
            code: MissingPrice,
            codes: [id, data.currency],
          })
        }

        subtotal += price * item.quantity
      }

      data.subtotal = subtotal
    } else {
      data.subtotal = 0
    }
  }
