import type { CollectionAfterChangeHook, TypedLocale } from 'payload'

import { scheduleAfterTransactionCommit } from 'payload'
import { createMainBranchRequest } from 'payload/internal'

import type { SanitizedSearchPluginConfig } from '../../types.js'

import { getSearchRequest } from '../../utilities/getSearchRequest.js'
import { syncDocAsSearchIndex } from '../../utilities/syncDocAsSearchIndex.js'

export const syncWithSearch =
  (pluginConfig: SanitizedSearchPluginConfig): CollectionAfterChangeHook =>
  async (args) => {
    const {
      collection: { slug: collection },
      isBranchMergeCreate,
      req,
    } = args
    if (!isBranchMergeCreate) {
      const indexReq = getSearchRequest({
        collectionSlug: collection,
        req,
        searchSlug: pluginConfig.searchOverrides?.slug ?? 'search',
      })
      if (!indexReq) {
        return
      }
      await syncDocAsSearchIndex({
        ...args,
        collection,
        pluginConfig,
        req: indexReq,
      })
      return
    }

    // A merge promotes all locales at once. Without a transaction the create hook
    // runs before the document is visible on main.
    const { id } = args.doc
    await scheduleAfterTransactionCommit({
      callback: async () => {
        const { payload } = req
        const locales = payload.config.localization
          ? (payload.config.localization.localeCodes as NonNullable<TypedLocale>[])
          : [undefined]
        const indexReq = createMainBranchRequest({ req })
        for (const locale of locales) {
          const doc = await payload.findByID({
            id,
            collection,
            depth: 0,
            disableErrors: true,
            draft: pluginConfig.syncDrafts,
            locale,
            overrideAccess: true,
            req: indexReq,
          })
          if (doc) {
            await syncDocAsSearchIndex({
              collection,
              data: doc,
              doc,
              locale,
              operation: 'update',
              pluginConfig,
              req: indexReq,
            })
          }
        }
      },
      req,
    })
  }
