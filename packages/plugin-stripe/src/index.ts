import type { Endpoint } from 'payload'

import { definePlugin, MAIN_BRANCH, resolveBranch, scheduleAfterTransactionCommit } from 'payload'

import type { SanitizedStripePluginConfig, StripePluginConfig } from './types.js'

import { getFields } from './fields/getFields.js'
import { createNewInStripe } from './hooks/createNewInStripe.js'
import { deleteFromStripe } from './hooks/deleteFromStripe.js'
import { syncAfterMerge } from './hooks/syncAfterMerge.js'
import { syncExistingWithStripe } from './hooks/syncExistingWithStripe.js'
import { stripeREST } from './routes/rest.js'
import { stripeWebhooks } from './routes/webhooks.js'
import { sanitizeStripeRESTConfig } from './utilities/sanitizeStripeRESTConfig.js'

export { stripeProxy } from './utilities/stripeProxy.js'

export const stripePlugin = definePlugin<StripePluginConfig>({
  slug: '@payloadcms/plugin-stripe',
  plugin: ({ config, options: incomingStripeConfig }) => {
    const { collections } = config

    // set config defaults here
    const pluginConfig: SanitizedStripePluginConfig = {
      ...incomingStripeConfig,
      rest: sanitizeStripeRESTConfig({ rest: incomingStripeConfig?.rest }),
      sync: incomingStripeConfig?.sync || [],
    }

    // NOTE: env variables are never passed to the client, but we need to know if `stripeSecretKey` is a test key
    // unfortunately we must set the 'isTestKey' property on the config instead of using the following code:
    // const isTestKey = stripeConfig.stripeSecretKey?.startsWith('sk_test_');

    const endpoints: Endpoint[] = [
      ...(config?.endpoints || []),
      {
        handler: async (req) => {
          const res = await stripeWebhooks({
            config,
            pluginConfig,
            req,
          })

          return res
        },
        method: 'post',
        path: '/stripe/webhooks',
      },
    ]

    if (pluginConfig.rest) {
      endpoints.push({
        handler: async (req) => {
          const res = await stripeREST({
            pluginConfig,
            req,
          })

          return res
        },
        method: 'post',
        path: '/stripe/rest',
      })
    }

    for (const collection of collections!) {
      const { hooks: existingHooks } = collection

      const syncConfig = pluginConfig.sync?.find((sync) => sync.collection === collection.slug)

      if (!syncConfig) {
        continue
      }
      const fields = getFields({
        collection,
        pluginConfig,
        syncConfig,
      })
      collection.fields = fields

      if (!collection.hooks) {
        collection.hooks = {}
      }

      if (config.branching) {
        collection.hooks.afterChange = [
          ...(existingHooks?.afterChange || []),
          ({ doc, draft, merge, req }) => {
            if (merge && !draft) {
              return syncAfterMerge({ id: doc.id, pluginConfig, req, syncConfig })
            }
          },
        ]
      }
      collection.hooks.afterDelete = [
        ...(existingHooks?.afterDelete || []),
        (args) => {
          if (resolveBranch({ req: args.req }) !== MAIN_BRANCH || !args.doc.stripeID) {
            return
          }
          const remove = () => deleteFromStripe({ ...args, collection, pluginConfig })
          return args.merge
            ? scheduleAfterTransactionCommit({ callback: remove, req: args.req })
            : remove()
        },
      ]
      collection.hooks.beforeChange = [
        ...(existingHooks?.beforeChange || []),
        async (args) => {
          if (args.merge) {
            // Keep the live ID on update. A promoted row has no trusted remote identity.
            if (args.operation === 'create') {
              args.data.stripeID = null
              args.data.skipSync = false
            } else if (args.draft) {
              // A draft is a full snapshot. An omitted ID could cause a second create on publish.
              const live = await args.req.payload.db.findOne<{
                id: number | string
                stripeID?: null | string
              }>({
                collection: collection.slug,
                req: args.req,
                where: { id: { equals: args.originalDoc.id } },
              })
              args.data.stripeID = live?.stripeID ?? null
              args.data.skipSync = false
            } else {
              delete args.data.stripeID
              delete args.data.skipSync
            }
            return args.data
          }
          if (args.operation === 'validate' || resolveBranch({ req: args.req }) !== MAIN_BRANCH) {
            return
          }
          return syncExistingWithStripe({ ...args, collection, pluginConfig })
        },
      ]
      collection.hooks.beforeValidate = [
        ...(existingHooks?.beforeValidate || []),
        (args) => {
          if (
            args.merge ||
            args.operation === 'validate' ||
            resolveBranch({ req: args.req }) !== MAIN_BRANCH
          ) {
            return
          }
          return createNewInStripe({ ...args, collection, pluginConfig })
        },
      ]
    }

    config.endpoints = endpoints

    return config
  },
})
