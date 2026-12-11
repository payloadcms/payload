import type { PayloadHandler, Where } from 'payload'

import {
  addLocalesToRequestFromData,
  commitTransaction,
  getAccessResults,
  headersWithCors,
  initTransaction,
  isBranchProjectionActive,
  killTransaction,
  MAIN_BRANCH,
  resolveBranch,
} from 'payload'
import { createMainBranchRequest } from 'payload/internal'

import type { SanitizedSearchPluginConfig } from '../types.js'

import { deleteSearchIndexes } from './deleteSearchIndexes.js'
import { syncDocAsSearchIndex } from './syncDocAsSearchIndex.js'

type ValidationResult = {
  isValid: boolean
  message?: string
}

export const generateReindexHandler =
  (pluginConfig: SanitizedSearchPluginConfig): PayloadHandler =>
  async (incomingReq) => {
    const searchSlug = pluginConfig?.searchOverrides?.slug || 'search'
    const req =
      resolveBranch({ req: incomingReq }) !== MAIN_BRANCH &&
      !isBranchProjectionActive({ collectionSlug: searchSlug, req: incomingReq })
        ? createMainBranchRequest({ req: incomingReq })
        : incomingReq
    addLocalesToRequestFromData(req)
    if (!req.json) {
      return new Response('Req.json is undefined', { status: 400 })
    }
    const { collections = [] } = (await req.json()) as { collections: string[] }
    const t = req.t

    const searchCollections = pluginConfig?.collections || []

    async function validatePermissions(): Promise<ValidationResult> {
      const accessResults = await getAccessResults({ req })
      const searchAccessResults = accessResults.collections?.[searchSlug]
      if (!searchAccessResults) {
        return { isValid: false, message: t('error:notAllowedToPerformAction') }
      }

      const permissions = [searchAccessResults.delete, searchAccessResults.update]
      // plugin doesn't allow create by default:
      // if user provided, then add it to check
      if (pluginConfig.searchOverrides?.access?.create) {
        permissions.push(searchAccessResults.create)
      }
      // plugin allows reads by anyone by default:
      // so if user provided, then add to check
      if (pluginConfig.searchOverrides?.access?.read) {
        permissions.push(searchAccessResults.read)
      }
      return permissions.every(Boolean)
        ? { isValid: true }
        : { isValid: false, message: t('error:notAllowedToPerformAction') }
    }

    function validateCollections(): ValidationResult {
      const collectionsAreValid = collections.every((col) => searchCollections.includes(col))
      return collections.length && collectionsAreValid
        ? { isValid: true }
        : { isValid: false, message: t('error:invalidRequestArgs', { args: `'collections'` }) }
    }

    const headers = headersWithCors({
      headers: new Headers(),
      req,
    })

    const { isValid: hasPermissions, message: permissionError } = await validatePermissions()
    if (!hasPermissions) {
      return Response.json({ message: permissionError }, { headers, status: 401 })
    }

    const { isValid: validCollections, message: collectionError } = validateCollections()
    if (!validCollections) {
      return Response.json({ message: collectionError }, { headers, status: 400 })
    }

    const payload = req.payload
    const { reindexBatchSize: batchSize, syncDrafts } = pluginConfig

    const defaultLocale = payload.config.localization
      ? payload.config.localization.defaultLocale
      : req.locale

    const defaultLocalApiProps = {
      overrideAccess: false,
      req,
      user: req.user,
    }
    const whereStatusPublished: Where = {
      _status: {
        equals: 'published',
      },
    }
    async function countDocuments(collection: string, drafts?: boolean): Promise<number> {
      const { totalDocs } = await payload.count({
        collection,
        ...defaultLocalApiProps,
        locale: defaultLocale,
        where: drafts ? { id: { exists: true } } : whereStatusPublished,
      })
      return totalDocs
    }

    async function deleteIndexes(collection: string) {
      await deleteSearchIndexes({
        searchSlug,
        where: { 'doc.relationTo': { equals: collection } },
        ...defaultLocalApiProps,
      })
    }

    async function reindexCollection(
      collection: string,
    ): Promise<{ docs: number; docsWithDrafts: number; errors: number }> {
      const draftsEnabled = Boolean(payload.collections[collection]?.config.versions?.drafts)

      const totalDocsWithDrafts = await countDocuments(collection, true)
      const totalDocs =
        syncDrafts || !draftsEnabled
          ? totalDocsWithDrafts
          : await countDocuments(collection, !draftsEnabled)
      const totalBatches = Math.ceil(totalDocs / batchSize)

      let localErrors = 0

      // Loop through batches, then documents, then locales per document
      for (let i = 0; i < totalBatches; i++) {
        const { docs } = await payload.find({
          collection,
          depth: 0,
          limit: batchSize,
          locale: defaultLocale,
          page: i + 1,
          where: syncDrafts || !draftsEnabled ? undefined : whereStatusPublished,
          ...defaultLocalApiProps,
        })

        for (const doc of docs) {
          // Get all configured locales
          // If no localization, use [undefined] to sync once without a locale
          const allLocales = req.payload.config.localization
            ? req.payload.config.localization.localeCodes
            : [undefined]

          // Loop through all locales and check each one
          let firstAllowedLocale = true
          for (const localeToSync of allLocales) {
            // Check if we should skip this locale for this document
            let shouldSkip = false
            if (typeof pluginConfig.skipSync === 'function') {
              try {
                shouldSkip = await pluginConfig.skipSync({
                  collectionSlug: collection,
                  doc,
                  locale: localeToSync,
                  req,
                })
              } catch (err) {
                req.payload.logger.error({
                  err,
                  msg: 'Search plugin: Error executing skipSync. Proceeding with sync.',
                })
              }
            }

            if (shouldSkip) {
              continue // Skip this locale
            }

            // Sync this locale (create first index, then update with other locales accordingly)
            const operation = firstAllowedLocale ? 'create' : 'update'
            firstAllowedLocale = false

            await syncDocAsSearchIndex({
              collection,
              data: doc,
              doc,
              locale: localeToSync,
              onSyncError: () => operation === 'create' && localErrors++,
              operation,
              pluginConfig,
              req,
            })
          }
        }
      }

      return { docs: totalDocs, docsWithDrafts: totalDocsWithDrafts, errors: localErrors }
    }

    const shouldCommit = await initTransaction(req)

    // Collections are processed sequentially to avoid race conditions within the shared transaction.
    // Concurrent writes to the search collection interleave on the same DB connection and can cause
    // locale data to be missing non-deterministically.
    const results: Array<{ docs: number; docsWithDrafts: number; errors: number }> = []
    try {
      for (const collection of collections) {
        try {
          await deleteIndexes(collection)
          results.push(await reindexCollection(collection))
        } catch (err) {
          const message = t('error:unableToReindexCollection', { collection })
          payload.logger.error({ err, msg: message })
          results.push({ docs: 0, docsWithDrafts: 0, errors: 0 })
        }
      }
    } catch (err: unknown) {
      if (shouldCommit) {
        await killTransaction(req)
      }
      return Response.json(
        { message: err instanceof Error ? err.message : String(err) },
        { headers, status: 500 },
      )
    }

    const aggregateDocsWithDrafts = results.reduce((sum, r) => sum + r.docsWithDrafts, 0)
    const aggregateDocs = results.reduce((sum, r) => sum + r.docs, 0)
    const aggregateErrors = results.reduce((sum, r) => sum + r.errors, 0)

    const message = t('general:successfullyReindexed', {
      collections: collections.join(', '),
      count: aggregateDocs - aggregateErrors,
      skips: syncDrafts ? 0 : aggregateDocsWithDrafts - aggregateDocs,
      total: aggregateDocsWithDrafts,
    })

    if (shouldCommit) {
      await commitTransaction(req)
    }

    return Response.json({ message }, { headers, status: 200 })
  }
