import type { Config, PayloadRequest } from 'payload'

import { MAIN_BRANCH, resolveBranch } from 'payload'
import { createMainBranchRequest } from 'payload/internal'

import type { SanitizedSearchPluginConfig } from '../types.js'

import { syncDocAsSearchIndex } from './syncDocAsSearchIndex.js'

export function getMainIndexRequest({ req }: { req: PayloadRequest }) {
  return resolveBranch({ req }) === MAIN_BRANCH ? req : createMainBranchRequest({ req })
}

/** A write to an excluded collection is a main write even when the request names a branch. */
export function isBranchContent({ collection, req }: { collection: string; req: PayloadRequest }) {
  return (
    req.payload.config.branching?.branchableCollections.has(collection) &&
    resolveBranch({ req }) !== MAIN_BRANCH
  )
}

export function getSearchMergeHooks({
  branching,
  collections,
  pluginConfig,
}: {
  branching: Config['branching']
  collections: Set<string>
  pluginConfig: SanitizedSearchPluginConfig
}) {
  const options = typeof branching === 'object' ? branching : {}
  const contextKey = Symbol('searchPluginMergeCreates')

  function isMergingCreate({
    id,
    collection,
    req,
  }: {
    collection: string
    id: number | string
    req: PayloadRequest
  }) {
    const creates: Set<string> | undefined = Reflect.get(req.context, contextKey)
    return creates?.has(`${collection}:${id}`)
  }

  const config: Config['branching'] = branching && {
    ...options,
    derivedCollections: {
      ...options.derivedCollections,
      [pluginConfig.searchOverrides?.slug || 'search']: 'doc',
    },
    hooks: {
      ...options.hooks,
      afterMerge: async (args) => {
        // A promoted document can still be invisible to main reads during its afterChange hook.
        // Read the committed document in each locale so beforeSync sees the same data as a main write.
        const { req } = args
        const { payload } = req
        const locales = payload.config.localization
          ? payload.config.localization.localeCodes
          : [undefined]
        for (const { collectionSlug: collection, docID: id, operation } of args.results) {
          if (
            operation !== 'create' ||
            !collection ||
            !collections.has(collection) ||
            id === undefined
          ) {
            continue
          }
          for (const locale of locales) {
            const mainReq = createMainBranchRequest({ req })
            const doc = await payload.findByID({
              id,
              collection,
              depth: 0,
              disableErrors: true,
              draft: pluginConfig.syncDrafts,
              locale,
              overrideAccess: true,
              req: mainReq,
            })
            if (doc) {
              await syncDocAsSearchIndex({
                collection,
                data: doc,
                doc,
                locale,
                operation: 'update',
                pluginConfig,
                req: mainReq,
              })
            }
          }
        }
        await options.hooks?.afterMerge?.(args)
      },
      beforeMerge: async (args) => {
        await options.hooks?.beforeMerge?.(args)
        const creates = args.changes.filter(
          ({ collectionSlug, operation }) =>
            collectionSlug && collections.has(collectionSlug) && operation === 'create',
        )
        Reflect.set(
          args.req.context,
          contextKey,
          new Set(creates.map(({ collectionSlug, docID }) => `${collectionSlug}:${docID}`)),
        )
      },
    },
  }
  return { config, isMergingCreate }
}
