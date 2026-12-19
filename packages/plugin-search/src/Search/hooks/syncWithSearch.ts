import type { CollectionSlug, TypedLocale } from 'payload'

import { isBranchProjectionActive, scheduleAfterTransactionCommit } from 'payload'
import { createMainBranchRequest, isCreatingDocumentFromBranch } from 'payload/internal'

import type { SyncWithSearch } from '../../types.js'

import { syncDocAsSearchIndex } from '../../utilities/syncDocAsSearchIndex.js'

export const syncWithSearch: SyncWithSearch = async (args) => {
  const { collection, doc, operation, pluginConfig, req } = args
  if (isBranchProjectionActive({ collectionSlug: collection, req })) {
    return doc
  }

  if (!isCreatingDocumentFromBranch({ id: doc.id, collectionSlug: collection, req })) {
    return syncDocAsSearchIndex(args)
  }

  // A merge can apply several locales and a later draft before the new document
  // becomes available on main. Index the final state once those writes succeed.
  if (operation !== 'create') {
    return doc
  }

  const { id } = doc
  await scheduleAfterTransactionCommit({
    callback: async () => {
      const { payload } = req
      const indexReq = createMainBranchRequest({ req })
      const locales = payload.config.localization
        ? (payload.config.localization.localeCodes as NonNullable<TypedLocale>[])
        : [undefined]

      for (const locale of locales) {
        try {
          const mergedDoc = await payload.findByID({
            id,
            collection: collection as CollectionSlug,
            depth: 0,
            disableErrors: true,
            draft: pluginConfig.syncDrafts,
            locale,
            overrideAccess: true,
            req: indexReq,
          })
          if (
            !mergedDoc ||
            (!pluginConfig.syncDrafts && '_status' in mergedDoc && mergedDoc._status === 'draft')
          ) {
            continue
          }

          await syncDocAsSearchIndex({
            collection,
            data: mergedDoc,
            doc: mergedDoc,
            locale,
            operation: 'update',
            pluginConfig,
            req: indexReq,
          })
        } catch (err) {
          payload.logger.error({
            err,
            msg: `Error indexing merged ${collection} document ${id} for locale ${locale}.`,
          })
        }
      }
    },
    req,
  })

  return doc
}
