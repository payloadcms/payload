import type { SanitizedStripePluginConfig, StripeWebhookHandler } from '../types.js'

type HandleDeleted = (
  args: {
    resourceType: string
    syncConfig: SanitizedStripePluginConfig['sync'][0]
  } & Parameters<StripeWebhookHandler>[0],
) => Promise<void>

export const handleDeleted: HandleDeleted = async (args) => {
  const { event, payload, pluginConfig, resourceType, syncConfig } = args

  const { logs } = pluginConfig || {}

  const collectionSlug = syncConfig?.collection

  const {
    id: stripeID,
    object: eventObject, // use this to determine if this is a nested field
  }: any = event?.data?.object || {}

  // if the event object and resource type don't match, this deletion was not top-level
  const isNestedDelete = eventObject !== resourceType

  if (isNestedDelete) {
    if (logs) {
      payload.logger.info(
        `- This deletion occurred on a nested field of ${resourceType}. Nested fields are not yet supported.`,
      )
    }
  }

  if (!isNestedDelete) {
    if (logs) {
      payload.logger.info(
        `- A '${resourceType}' resource was deleted in Stripe, now deleting '${collectionSlug}' document in Payload with Stripe ID: '${stripeID}'...`,
      )
    }

    try {
      const payloadQuery = await payload.find({
        collection: collectionSlug,
        limit: 1,
        pagination: false,
        where: {
          stripeID: {
            equals: stripeID,
          },
        },
      })

      const foundDoc = payloadQuery.docs[0] as any

      if (!foundDoc) {
        if (logs) {
          payload.logger.info(
            `- Nothing to delete, no existing document found with Stripe ID: '${stripeID}'.`,
          )
        }
      }

      if (foundDoc) {
        if (logs) {
          payload.logger.info(`- Deleting Payload document with ID: '${foundDoc.id}'...`)
        }

        try {
          await payload.delete({
            id: foundDoc.id,
            collection: collectionSlug,
            context: {
              stripeDeletedCollection: collectionSlug,
              stripeDeletedDocumentID: foundDoc.id,
            },
          })

          if (logs) {
            payload.logger.info(
              `- ✅ Successfully deleted Payload document with ID: '${foundDoc.id}'.`,
            )
          }
        } catch (error: unknown) {
          const msg = error instanceof Error ? error.message : String(error)
          // Stripe has already been acknowledged, so keep the event ID even when sync logs are off.
          payload.logger.error(
            `Error deleting '${collectionSlug}' document '${foundDoc.id}' for Stripe event '${event.id}': ${msg}`,
          )
        }
      }
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : error
      if (logs) {
        payload.logger.error(`Error deleting document: ${msg}`)
      }
    }
  }
}
