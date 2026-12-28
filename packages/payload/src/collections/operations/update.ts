import type { DeepPartial } from 'ts-essentials'

import { status as httpStatus } from 'http-status'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import type { AccessResult } from '../../config/types.js'
import type { PayloadRequest, PopulateType, SelectType, Sort, Where } from '../../types/index.js'
import type {
  BulkOperationResult,
  Collection,
  DataFromCollectionSlug,
  RequiredDataFromCollectionSlug,
  SelectFromCollectionSlug,
} from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { cloneWhere } from '../../database/cloneWhere.js'
import { combineQueries } from '../../database/combineQueries.js'
import { validateQueryPaths } from '../../database/queryValidation/validateQueryPaths.js'
import { validateSortQuery } from '../../database/queryValidation/validateSortQuery.js'
import { sanitizeWhereQuery } from '../../database/sanitizeWhereQuery.js'
import { APIError } from '../../errors/index.js'
import { type CollectionSlug, type FindOptions } from '../../index.js'
import { takeJobClaim } from '../../queues/utilities/jobClaim.js'
import { generateFileData } from '../../uploads/generateFileData.js'
import {
  getLocalizedUploadProperties,
  getUploadDestination,
  mergeUploadDataWithDocument,
  sanitizeUploadData,
} from '../../uploads/sanitizeUploadData.js'
import { unlinkTempFiles } from '../../uploads/unlinkTempFiles.js'
import { appendNonTrashedFilter } from '../../utilities/appendNonTrashedFilter.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { hasDraftsEnabled, hasLocalizeStatusEnabled } from '../../utilities/getVersionsConfig.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { isErrorPublic } from '../../utilities/isErrorPublic.js'
import { isolateObjectProperty } from '../../utilities/isolateObjectProperty.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import {
  getAllLocalesPublicationStatus,
  normalizeAllLocalesPublicationStatus,
  reconcileAllLocalesPublicationStatus,
  validateAllLocalesPublicationFlags,
} from '../../versions/allLocalesPublicationStatus.js'
import { appendVersionToQueryKey } from '../../versions/drafts/appendVersionToQueryKey.js'
import { getQueryDraftsSort } from '../../versions/drafts/getQueryDraftsSort.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'
import { canUpdateDraftStatus } from './utilities/canUpdateDraftStatus.js'
import { copyDataWithFreshRowIDs } from './utilities/copyDataWithFreshRowIDs.js'
import { sanitizeSortQuery } from './utilities/sanitizeSortQuery.js'
import { updateDocument } from './utilities/update.js'

export type Arguments<TSlug extends CollectionSlug> = {
  autosave?: boolean
  collection: Collection
  data: DeepPartial<RequiredDataFromCollectionSlug<TSlug>>
  depth?: number
  disableTransaction?: boolean
  disableVerificationEmail?: boolean
  draft?: boolean
  limit?: number
  overrideAccess?: boolean
  overrideLock?: boolean
  overwriteExistingFiles?: boolean
  populate?: PopulateType
  publishAllLocales?: boolean
  publishSpecificLocale?: string
  req: PayloadRequest
  showHiddenFields?: boolean
  /**
   * Sort the documents, can be a string or an array of strings
   * @example '-createdAt' // Sort DESC by createdAt
   * @example ['group', '-createdAt'] // sort by 2 fields, ASC group and DESC createdAt
   */
  sort?: Sort
  trash?: boolean
  unpublishAllLocales?: boolean
  where: Where
} & Pick<FindOptions<TSlug, SelectType>, 'select'>

/**
 * D1 allows 100 bound parameters per query. An ID can take two of them, as a number and as a string,
 * and access control adds its own.
 */
const draftLookupBatchSize = 25

export const updateOperation = async <
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug>,
>(
  incomingArgs: Arguments<TSlug>,
): Promise<BulkOperationResult<TSlug, TSelect>> => {
  let args = incomingArgs
  const claimedJobIDs =
    incomingArgs.collection.config.slug === 'payload-jobs'
      ? takeJobClaim(incomingArgs.data)
      : undefined

  if (args.collection.config.disableBulkEdit && !args.overrideAccess) {
    throw new APIError(`Collection ${args.collection.config.slug} has disabled bulk edit`, 403)
  }

  try {
    const shouldCommit = !args.disableTransaction && (await initTransaction(args.req))

    if (args.collection.config.upload && !args.overrideAccess) {
      const { objectKey, prefix } = getUploadDestination({ data: args.data, file: args.req.file })
      const data = sanitizeUploadData(args.data, 'update')

      args = {
        ...args,
        data:
          typeof data === 'object' && data !== null
            ? {
                ...data,
                ...(prefix !== undefined ? { prefix } : {}),
                ...(objectKey !== undefined ? { _objectKey: objectKey } : {}),
              }
            : data,
      }
    }

    validateAllLocalesPublicationFlags({
      publishAllLocales: args.publishAllLocales,
      unpublishAllLocales: args.unpublishAllLocales,
    })

    const initialCollectionConfig = args.collection.config
    const initialAllLocalesPublicationStatus = getAllLocalesPublicationStatus({
      hasLocalizedStatus: Boolean(
        args.req.payload.config.localization && hasLocalizeStatusEnabled(initialCollectionConfig),
      ),
      publishAllLocales:
        !args.draft &&
        (args.publishAllLocales ?? !hasLocalizeStatusEnabled(initialCollectionConfig)),
      unpublishAllLocales: Boolean(args.unpublishAllLocales),
    })

    // The status is written into `data` below, which must not reach the caller's object: when reused,
    // it would look like an explicit request to publish.
    if (initialAllLocalesPublicationStatus) {
      args = { ...args, data: { ...args.data } }
    }

    const initialAllLocalesPublicationIntent = normalizeAllLocalesPublicationStatus({
      data: args.data,
      status: initialAllLocalesPublicationStatus,
    })

    // /////////////////////////////////////
    // beforeOperation - Collection
    // /////////////////////////////////////

    args = await buildBeforeOperation({
      args,
      collection: args.collection.config,
      operation: 'update',
      overrideAccess: args.overrideAccess!,
    })

    const {
      autosave = false,
      collection: { config: collectionConfig },
      collection,
      depth,
      draft: draftArg = false,
      limit = 0,
      overrideAccess,
      overrideLock,
      overwriteExistingFiles = false,
      populate,
      publishAllLocales: publishAllLocalesArg,
      publishSpecificLocale,
      req: {
        fallbackLocale,
        locale,
        payload: { config },
        payload,
      },
      req,
      select: incomingSelect,
      showHiddenFields,
      sort: incomingSort,
      trash = false,
      unpublishAllLocales: unpublishAllLocalesArg,
      where: incomingWhere,
    } = args

    const where = cloneWhere(incomingWhere)

    if (!where) {
      throw new APIError("Missing 'where' query of documents to update.", httpStatus.BAD_REQUEST)
    }

    const { data: bulkUpdateData } = args

    validateAllLocalesPublicationFlags({
      publishAllLocales: publishAllLocalesArg,
      unpublishAllLocales: unpublishAllLocalesArg,
    })

    const requestedAllLocalesPublicationStatus = getAllLocalesPublicationStatus({
      hasLocalizedStatus: Boolean(
        config.localization && hasLocalizeStatusEnabled(collectionConfig),
      ),
      publishAllLocales:
        !draftArg && (publishAllLocalesArg ?? !hasLocalizeStatusEnabled(collectionConfig)),
      unpublishAllLocales: Boolean(unpublishAllLocalesArg),
    })
    const allLocalesPublicationStatus = reconcileAllLocalesPublicationStatus({
      data: bulkUpdateData,
      intent: initialAllLocalesPublicationIntent,
      status: requestedAllLocalesPublicationStatus,
    })
    const publicationIntentSurvivedBeforeOperation =
      !requestedAllLocalesPublicationStatus || Boolean(allLocalesPublicationStatus)
    const publishAllLocales = publicationIntentSurvivedBeforeOperation
      ? publishAllLocalesArg
      : false
    const unpublishAllLocales = publicationIntentSurvivedBeforeOperation
      ? unpublishAllLocalesArg
      : false

    const shouldSaveDraft = Boolean(draftArg && hasDraftsEnabled(collectionConfig))

    // /////////////////////////////////////
    // Access
    // /////////////////////////////////////

    let accessResult: AccessResult
    if (!overrideAccess) {
      accessResult = await executeAccess(
        { data: bulkUpdateData, req },
        collectionConfig.access.update,
      )
    }

    // /////////////////////////////////////
    // Retrieve documents
    // /////////////////////////////////////

    let fullWhere = combineQueries(where, accessResult!)

    // Operation hooks may narrow a claim, but cannot include jobs owned by other runners.
    if (claimedJobIDs) {
      fullWhere = combineQueries(fullWhere, { id: { in: [...claimedJobIDs] } })
    }

    const isTrashAttempt =
      collectionConfig.trash &&
      typeof bulkUpdateData === 'object' &&
      bulkUpdateData !== null &&
      'deletedAt' in bulkUpdateData &&
      bulkUpdateData.deletedAt != null

    // Enforce delete access if performing a soft-delete (trash)
    if (isTrashAttempt && !overrideAccess) {
      // Pass data so access function can check data.deletedAt to know it's a trash attempt
      const deleteAccessResult = await executeAccess(
        { data: bulkUpdateData, req },
        collectionConfig.access.delete,
      )
      fullWhere = combineQueries(fullWhere, deleteAccessResult)
    }

    // Exclude trashed documents when trash: false
    fullWhere = appendNonTrashedFilter({
      enableTrash: collectionConfig.trash,
      trash,
      where: fullWhere,
    })

    sanitizeWhereQuery({ fields: collectionConfig.flattenedFields, payload, where: fullWhere })

    await validateQueryPaths({
      collectionConfig,
      overrideAccess: overrideAccess!,
      req,
      where,
    })

    const sort = sanitizeSortQuery({
      fields: collection.config.flattenedFields,
      sort: incomingSort || collectionConfig.defaultSort,
    })

    await validateSortQuery({
      collectionConfig,
      overrideAccess: overrideAccess!,
      req,
      sort,
    })

    let docs
    const latestDocsByID = new Map<number | string, DataFromCollectionSlug<TSlug>>()

    if (hasDraftsEnabled(collectionConfig) && (shouldSaveDraft || isTrashAttempt)) {
      const versionsWhere = appendVersionToQueryKey(fullWhere)

      const query = await payload.db.queryDrafts<DataFromCollectionSlug<TSlug>>({
        collection: collectionConfig.slug,
        limit,
        locale: locale!,
        pagination: false,
        req,
        sort: getQueryDraftsSort({ collectionConfig, sort }),
        where: versionsWhere,
      })

      docs = query.docs
    } else {
      const query = await payload.db.find({
        collection: collectionConfig.slug,
        limit,
        locale: locale!,
        pagination: false,
        req,
        sort,
        where: fullWhere,
      })

      docs = query.docs

      // The documents above are the published ones. Publishing means publishing the pending
      // drafts, as `updateByID` does, so start from the latest version of each document.
      if (
        hasDraftsEnabled(collectionConfig) &&
        bulkUpdateData?._status === 'published' &&
        docs.length > 0
      ) {
        const ids = docs.map(({ id }) => id)

        for (let i = 0; i < ids.length; i += draftLookupBatchSize) {
          const { docs: latestDocs } = await payload.db.queryDrafts<DataFromCollectionSlug<TSlug>>({
            collection: collectionConfig.slug,
            limit: 0,
            locale: locale!,
            pagination: false,
            req,
            where: appendVersionToQueryKey(
              appendNonTrashedFilter({
                enableTrash: collectionConfig.trash,
                trash,
                // Access applies to the draft as well. `where` does not: it has already selected the
                // documents, and the draft may have changed the fields it queries.
                where: combineQueries(
                  { id: { in: ids.slice(i, i + draftLookupBatchSize) } },
                  accessResult!,
                ),
              }),
            ),
          })

          for (const latestDoc of latestDocs) {
            latestDocsByID.set(latestDoc.id, latestDoc)
          }
        }
      }
    }

    const sharedGeneratedFileData =
      !collectionConfig.upload || (overrideAccess && Boolean(req.file))
        ? await generateFileData({
            collection,
            config,
            data: bulkUpdateData,
            operation: 'update',
            overwriteExistingFiles,
            req,
            throwOnMissingFile: false,
          })
        : null

    const errors: BulkOperationResult<TSlug, TSelect>['errors'] = []

    const processDocument = async (docWithLocales: (typeof docs)[number]) => {
      const { id } = docWithLocales

      // The claim is already persisted. Only this operation's document hooks should
      // observe the pending -> processing transition; normal reads retain the real state.
      if (claimedJobIDs?.has(id)) {
        const pendingDoc = { ...docWithLocales, processing: false }
        docWithLocales = pendingDoc
      }
      let documentTempFilePath: string | undefined

      try {
        // Each document gets its own transaction when singleTransaction is enabled
        let docShouldCommit = false
        if (req.payload.db.bulkOperationsSingleTransaction) {
          docShouldCommit = await initTransaction(req)
        }

        // Publish the pending draft, unless the user cannot change its status
        const latestDoc = latestDocsByID.get(id)
        if (
          latestDoc &&
          (await canUpdateDraftStatus<TSlug>({
            allLocalesPublicationStatus,
            collectionConfig,
            data: bulkUpdateData,
            draftDoc: latestDoc,
            locale: locale!,
            overrideAccess: overrideAccess!,
            req,
          }))
        ) {
          docWithLocales = latestDoc
        }

        const documentFile = req.file ? { ...req.file } : undefined
        if (collectionConfig.upload && !overrideAccess && documentFile?.tempFilePath) {
          const extension = path.extname(documentFile.tempFilePath)
          documentTempFilePath = path.join(
            path.dirname(documentFile.tempFilePath),
            `${path.basename(documentFile.tempFilePath, extension)}-${randomUUID()}${extension}`,
          )
          await fs.copyFile(documentFile.tempFilePath, documentTempFilePath)
          documentFile.tempFilePath = documentTempFilePath
        }

        let documentReq = req
        if (collectionConfig.upload && sharedGeneratedFileData === null) {
          documentReq = isolateObjectProperty(req, ['file', 'payloadUploadSizes'])
          documentReq.file = documentFile
          documentReq.payloadUploadSizes = {}
        }
        const generatedFileData =
          sharedGeneratedFileData ??
          (await generateFileData({
            collection,
            config,
            data: mergeUploadDataWithDocument(bulkUpdateData, docWithLocales, {
              locale:
                locale === 'all' || !locale
                  ? config.localization
                    ? config.localization.defaultLocale
                    : undefined
                  : locale,
              localizedProperties: getLocalizedUploadProperties(collectionConfig.flattenedFields),
            }),
            operation: 'update',
            originalDoc: docWithLocales,
            overwriteExistingFiles,
            req: documentReq,
            throwOnMissingFile: false,
          }))

        // Internal claims need full job state, regardless of a hook's response projection.
        const select = sanitizeSelect({
          fields: collectionConfig.flattenedFields,
          forceSelect: collectionConfig.forceSelect,
          select: claimedJobIDs?.has(id) ? undefined : incomingSelect,
        })

        // ///////////////////////////////////////////////
        // Update document, runs all document level hooks
        // ///////////////////////////////////////////////
        let updatedDoc = await updateDocument({
          id,
          autosave,
          collectionConfig,
          config,
          data: copyDataWithFreshRowIDs({
            config,
            data: generatedFileData.data,
            existingDoc: docWithLocales,
            fields: collectionConfig.fields,
          }),
          depth: depth!,
          docWithLocales,
          draftArg,
          fallbackLocale: fallbackLocale!,
          filesToUpload: generatedFileData.files,
          jobClaim: claimedJobIDs?.has(id),
          locale: locale!,
          overrideAccess: overrideAccess!,
          overrideLock: overrideLock!,
          payload,
          populate,
          publishAllLocales,
          publishSpecificLocale,
          req: documentReq,
          select: select!,
          showHiddenFields: showHiddenFields!,
          unpublishAllLocales,
        })

        // /////////////////////////////////////
        // Add collection property for auth collections
        // /////////////////////////////////////

        if (collectionConfig.auth) {
          updatedDoc = { ...updatedDoc, collection: collectionConfig.slug }
        }

        if (docShouldCommit) {
          await commitTransaction(req)
        }

        return updatedDoc
      } catch (error) {
        const isPublic = error instanceof Error ? isErrorPublic(error, config) : false

        if (req.payload.db.bulkOperationsSingleTransaction) {
          await killTransaction(req)
        }
        errors.push({
          id,
          isPublic,
          message: error instanceof Error ? error.message : 'Unknown error',
        })
      } finally {
        if (documentTempFilePath) {
          await fs.rm(documentTempFilePath, { force: true }).catch((error) => {
            req.payload.logger.error({ err: error, msg: 'Failed to remove temp file copy' })
          })
        }
      }
      return null
    }

    // Upload processing may mutate its temp file while cropping, so each document must finish
    // before the next document starts. This only applies when an actual file is being written
    // (`req.file`); metadata-only bulk updates use isolated per-document request state and can
    // stay parallel. Other bulk updates retain their existing parallel behavior.
    const processSequentially =
      req.payload.db.bulkOperationsSingleTransaction ||
      Boolean(collectionConfig.upload && !overrideAccess && req.file)
    let awaitedDocs: (DataFromCollectionSlug<TSlug> | null)[]
    if (processSequentially) {
      awaitedDocs = []
      for (const doc of docs) {
        awaitedDocs.push(await processDocument(doc))
      }
    } else {
      awaitedDocs = await Promise.all(docs.map(processDocument))
    }

    await unlinkTempFiles({
      collectionConfig,
      config,
      req,
    })

    let result = {
      docs: awaitedDocs.filter(Boolean),
      errors,
    }

    // /////////////////////////////////////
    // afterOperation - Collection
    // /////////////////////////////////////

    result = await buildAfterOperation({
      args,
      collection: collectionConfig,
      operation: 'update',
      overrideAccess,
      // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
      result,
    })

    if (shouldCommit) {
      await commitTransaction(req)
    }

    // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
    return result
  } catch (error: unknown) {
    await unlinkTempFiles({
      collectionConfig: args.collection.config,
      config: args.req.payload.config,
      req: args.req,
    }).catch((unlinkError) => {
      args.req.payload.logger.error({ err: unlinkError, msg: 'Failed to remove temp file' })
    })
    await killTransaction(args.req)
    throw error
  }
}
