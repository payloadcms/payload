import type { PayloadRequest } from 'payload'

import { createHash } from 'node:crypto'
import { scheduleAfterTransactionCommit } from 'payload'
import Stripe from 'stripe'

import type { StripePluginConfig, SyncConfig } from '../types.js'

import { getSyncedFields } from '../utilities/deepen.js'

/**
 * Defer Stripe writes until the merge commits because rolling back the
 * database transaction cannot undo a Stripe request.
 */
export const syncAfterMerge = async ({
  id,
  pluginConfig,
  req,
  syncConfig,
}: {
  id: number | string
  pluginConfig: StripePluginConfig
  req: PayloadRequest
  syncConfig: SyncConfig
}) => {
  if (process.env.NODE_ENV === 'test') {
    return
  }
  const { payload } = req
  const { collection, fields, stripeResourceType } = syncConfig

  await scheduleAfterTransactionCommit({
    callback: async () => {
      // Read the committed main row, including its live ID. A merge may write
      // several locales or a draft before reaching its final published state.
      const doc = await payload.db.findOne<{
        _status?: string
        createdAt?: string
        id: number | string
        stripeID?: null | string
        updatedAt?: string
      }>({ collection, where: { id: { equals: id } } })
      if (!doc || doc._status === 'draft') {
        return
      }
      const stripe = new Stripe(pluginConfig.stripeSecretKey, {
        apiVersion: '2022-08-01',
        maxNetworkRetries: 2,
      })
      const resource = stripe[stripeResourceType]
      const data = getSyncedFields({ data: doc, fields, source: 'payload' })
      // A retried create must address the same resource even if saving its
      // generated ID failed. Updates identify the committed revision instead.
      const identity = doc.stripeID
        ? [collection, id, doc.stripeID, doc.updatedAt, data]
        : [collection, id, doc.createdAt]
      const idempotencyKey = createHash('sha256').update(JSON.stringify(identity)).digest('hex')

      if (doc.stripeID) {
        await resource.update(doc.stripeID, data, { idempotencyKey })
      } else {
        // @ts-expect-error The required Stripe parameters depend on the configured field mappings.
        const created = await resource.create(data, { idempotencyKey })
        // Only the plugin owns this field. Avoid another write lifecycle and
        // never replace an ID already attached by a concurrent webhook.
        await payload.db.updateOne({
          collection,
          data: { stripeID: created.id },
          where: { and: [{ id: { equals: id } }, { stripeID: { exists: false } }] },
        })
      }
    },
    req,
  })
}
