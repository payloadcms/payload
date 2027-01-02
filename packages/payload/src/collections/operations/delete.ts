import type { AccessResult } from '../../config/types.js'
import type { CollectionSlug, FindOptions } from '../../index.js'
import type { PayloadRequest, PopulateType, SelectType, Where } from '../../types/index.js'
import type { StoredFileList } from '../../uploads/fileVersioning/types.js'
import type {
  BulkOperationResult,
  Collection,
  DataFromCollectionSlug,
  SelectFromCollectionSlug,
} from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { cloneWhere } from '../../database/cloneWhere.js'
import { combineQueries } from '../../database/combineQueries.js'
import { validateQueryPaths } from '../../database/queryValidation/validateQueryPaths.js'
import { sanitizeWhereQuery } from '../../database/sanitizeWhereQuery.js'
import { APIError, Locked } from '../../errors/index.js'
import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { deleteUserPreferences } from '../../preferences/deleteUserPreferences.js'
import { deleteAssociatedFiles } from '../../uploads/deleteAssociatedFiles.js'
import {
  collectStoredFiles,
  collectVersionFiles,
  scheduleUnreferencedFileCleanup,
} from '../../uploads/fileVersioning/cleanup.js'
import {
  abortFileOperationScope,
  beginFileOperationScope,
  completeFileOperationScope,
} from '../../uploads/fileVersioning/fileOperationManager.js'
import { appendNonTrashedFilter } from '../../utilities/appendNonTrashedFilter.js'
import { assertNoValidationWrite } from '../../utilities/assertNoValidationWrite.js'
import {
  checkDocumentLockStatus,
  deleteDocumentLocks,
  getLockedDocumentIds,
} from '../../utilities/checkDocumentLockStatus.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { generateDocumentKey } from '../../utilities/generateDocumentKey.js'
import { hasScheduledPublishEnabled } from '../../utilities/getVersionsConfig.js'
import { httpStatus } from '../../utilities/httpStatus.js'
import {
  getTransactionSnapshot,
  initTransaction,
  isTransactionActive,
} from '../../utilities/initTransaction.js'
import { isErrorPublic } from '../../utilities/isErrorPublic.js'
import { killOwnedTransaction, killTransaction } from '../../utilities/killTransaction.js'
import { resolveSelect } from '../../utilities/resolveSelect.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import { deleteCollectionVersions } from '../../versions/deleteCollectionVersions.js'
import { deleteScheduledPublishJobs } from '../../versions/deleteScheduledPublishJobs.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'

export type Arguments = {
  collection: Collection
  depth?: number
  disableTransaction?: boolean
  overrideAccess?: boolean
  overrideLock?: boolean
  populate?: PopulateType
  req: PayloadRequest
  showHiddenFields?: boolean
  trash?: boolean
  where: Where
} & Pick<FindOptions<string, SelectType>, 'select'>

export const deleteOperation = async <
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug>,
>(
  incomingArgs: Arguments,
): Promise<BulkOperationResult<TSlug, TSelect>> => {
  let args = incomingArgs
  let operationTransactionID: number | string | undefined =
    typeof args.req.transactionID === 'number' ||
    (typeof args.req.transactionID === 'string' && args.req.transactionID !== '')
      ? args.req.transactionID
      : undefined
  let operationTransactionHadSession = Boolean(
    operationTransactionID !== undefined &&
    args.req.payload.db.sessions &&
    Object.prototype.hasOwnProperty.call(
      args.req.payload.db.sessions,
      String(operationTransactionID),
    ),
  )

  assertNoValidationWrite(args.req)

  if (args.collection.config.disableBulkDelete && !args.overrideAccess) {
    throw new APIError(`Collection ${args.collection.config.slug} has disabled bulk delete`, 403)
  }

  const hasFileOperationScope =
    Boolean(args.collection.config.upload) && !args.req.payload.db.bulkOperationsSingleTransaction
  const markedManagedDeletes = new Set<string>()

  if (hasFileOperationScope) {
    beginFileOperationScope({ req: args.req })
  }

  try {
    const shouldCommit =
      !args.disableTransaction &&
      !args.req.payload.db.bulkOperationsSingleTransaction &&
      (await initTransaction(args.req))
    const operationTransactionSnapshot = await getTransactionSnapshot(args.req)
    operationTransactionID = operationTransactionSnapshot.transactionID
    operationTransactionHadSession = operationTransactionSnapshot.hadSession
    const transactionSnapshot = !args.req.payload.db.bulkOperationsSingleTransaction
      ? operationTransactionSnapshot
      : { hadSession: false, transactionID: undefined }
    const hasSharedTransaction = transactionSnapshot.transactionID !== undefined
    const isSharedTransactionLost = async (targetReq: PayloadRequest): Promise<boolean> =>
      hasSharedTransaction &&
      !(await isTransactionActive({ ...transactionSnapshot, req: targetReq }))
    const assertSharedTransactionActive = async (targetReq: PayloadRequest): Promise<void> => {
      if (await isSharedTransactionLost(targetReq)) {
        throw new Error(
          `Transaction ${transactionSnapshot.transactionID} was rolled back before the bulk delete completed.`,
        )
      }
    }
    // /////////////////////////////////////
    // beforeOperation - Collection
    // /////////////////////////////////////

    args = await buildBeforeOperation({
      args,
      collection: args.collection.config,
      operation: 'delete',
      overrideAccess: args.overrideAccess!,
    })

    const {
      collection: { config: collectionConfig },
      depth,
      overrideAccess,
      overrideLock,
      populate,
      req: {
        fallbackLocale,
        locale,
        payload: { config },
        payload,
      },
      req,
      select: incomingSelect,
      showHiddenFields,
      trash = false,
      where: incomingWhere,
    } = args

    const where = cloneWhere(incomingWhere)

    if (!where) {
      throw new APIError("Missing 'where' query of documents to delete.", httpStatus.BAD_REQUEST)
    }

    // /////////////////////////////////////
    // Access
    // /////////////////////////////////////

    let accessResult: AccessResult

    if (!overrideAccess) {
      accessResult = await executeAccess(
        { slug: collectionConfig.slug, req },
        collectionConfig.access.delete,
      )
    }

    let fullWhere = combineQueries(where, accessResult!)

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

    const select = sanitizeSelect({
      fields: collectionConfig.flattenedFields,
      select: resolveSelect({
        config: collectionConfig.select,
        operation: 'delete',
        req,
        select: incomingSelect,
      }),
    })

    // /////////////////////////////////////
    // Retrieve documents
    // /////////////////////////////////////

    const { docs } = await payload.db.find<DataFromCollectionSlug<TSlug>>({
      collection: collectionConfig.slug,
      locale: locale!,
      req,
      // File cleanup needs every stored representation even when the response selects only an ID.
      select: collectionConfig.upload ? undefined : select,
      where: fullWhere,
    })

    const errors: BulkOperationResult<TSlug, TSelect>['errors'] = []
    let didBatchDeleteFail = false
    const deletedFilesByID = new Map<number | string, StoredFileList>()
    req.context ??= {}
    const managedDeletedUploads = (req.context._payloadManagedDeletedUploads ??=
      new Set()) as Set<string>

    type Doc = DataFromCollectionSlug<TSlug>
    type ResultDoc = BulkOperationResult<TSlug, TSelect>['docs'][number]

    const pushError = (id: number | string, error: unknown, message?: string) => {
      errors.push({
        id,
        isPublic: error instanceof Error ? isErrorPublic(error, config) : false,
        message: message ?? (error instanceof Error ? error.message : 'Unknown error'),
      })
    }

    // /////////////////////////////////////
    // beforeDelete - Collection, and associated files
    // /////////////////////////////////////

    const runBeforeDeleteWork = async (doc: Doc) => {
      if (collectionConfig.hooks?.beforeDelete?.length) {
        for (const hook of collectionConfig.hooks.beforeDelete) {
          await hook({
            id: doc.id,
            collection: collectionConfig,
            context: req.context,
            overrideAccess,
            overrideLock,
            req,
          })

          await assertSharedTransactionActive(req)
        }
      }

      if (collectionConfig.upload) {
        deletedFilesByID.set(doc.id, [
          ...(await collectStoredFiles({ collection: collectionConfig, doc, req })),
          ...(collectionConfig.versions
            ? await collectVersionFiles({ collection: collectionConfig, parentID: doc.id, req })
            : []),
        ])
        if (deletedFilesByID.get(doc.id)?.length) {
          const docKey = generateDocumentKey({ id: doc.id, collectionSlug: collectionConfig.slug })
          managedDeletedUploads.add(docKey)
          markedManagedDeletes.add(docKey)
        }
      }

      await deleteAssociatedFiles({
        collectionConfig,
        config,
        doc,
        overrideDelete: true,
        req,
      })
    }

    // /////////////////////////////////////
    // afterRead - Fields, afterRead - Collection, afterDelete - Collection
    // /////////////////////////////////////

    const runAfterDeleteWork = async ({ doc }: { doc: Doc }): Promise<ResultDoc> => {
      let result = await afterRead({
        collection: collectionConfig,
        context: req.context,
        depth: depth!,
        doc,
        // @ts-expect-error - vestiges of when tsconfig was not strict. Feel free to improve
        draft: undefined,
        fallbackLocale: fallbackLocale!,
        global: null,
        locale: locale!,
        overrideAccess: overrideAccess!,
        populate,
        req,
        select,
        showHiddenFields: showHiddenFields!,
      })

      await assertSharedTransactionActive(req)

      // Add collection property for auth collections
      if (collectionConfig.auth) {
        result = { ...result, collection: collectionConfig.slug }
      }

      if (collectionConfig.hooks?.afterRead?.length) {
        for (const hook of collectionConfig.hooks.afterRead) {
          result =
            (await hook({
              collection: collectionConfig,
              context: req.context,
              doc: result || doc,
              overrideAccess,
              req,
            })) || result

          await assertSharedTransactionActive(req)
        }
      }

      if (collectionConfig.hooks?.afterDelete?.length) {
        for (const hook of collectionConfig.hooks.afterDelete) {
          result =
            (await hook({
              id: doc.id,
              collection: collectionConfig,
              context: req.context,
              doc: result,
              req,
            })) || result

          await assertSharedTransactionActive(req)
        }
      }

      return result as ResultDoc
    }

    /**
     * One transaction and one set of database calls per document. Only used when
     * `bulkOperationsSingleTransaction` is enabled, which requires each document to be committed
     * on its own and therefore cannot share a batched write with the rest of the operation.
     */
    const deleteDocumentIndividually = async (doc: Doc): Promise<null | ResultDoc> => {
      const hasIndividualFileScope = Boolean(collectionConfig.upload)

      if (hasIndividualFileScope) {
        beginFileOperationScope({ req })
      }

      try {
        const docShouldCommit = await initTransaction(req)

        await checkDocumentLockStatus({
          id: doc.id,
          collectionSlug: collectionConfig.slug,
          lockErrorMessage: `Document with ID ${doc.id} is currently locked and cannot be deleted.`,
          overrideLock,
          req,
        })

        await runBeforeDeleteWork(doc)

        if (collectionConfig.versions) {
          await deleteCollectionVersions({
            id: doc.id,
            slug: collectionConfig.slug,
            payload,
            req,
          })
        }

        if (hasScheduledPublishEnabled(collectionConfig)) {
          await deleteScheduledPublishJobs({
            id: doc.id,
            slug: collectionConfig.slug,
            payload,
            req,
          })
        }

        await payload.db.deleteOne({
          collection: collectionConfig.slug,
          req,
          returning: false,
          where: {
            id: {
              equals: doc.id,
            },
          },
        })

        if (collectionConfig.upload) {
          await scheduleUnreferencedFileCleanup({
            candidates: deletedFilesByID.get(doc.id) ?? [],
            collection: collectionConfig,
            req,
          })
        }

        const result = await runAfterDeleteWork({ doc })

        if (docShouldCommit) {
          await commitTransaction(req)
        }

        if (hasIndividualFileScope) {
          await completeFileOperationScope({ req })
        }

        return result
      } catch (error) {
        await killTransaction(req)
        if (hasIndividualFileScope) {
          await abortFileOperationScope({ req })
        }
        pushError(doc.id, error)

        return null
      }
    }

    /**
     * Deletes the whole batch using a constant number of database calls, independent of how many
     * documents matched. Hooks still run per document, they just no longer each carry a write.
     */
    const deleteDocumentsInBulk = async (): Promise<(null | ResultDoc)[]> => {
      const results: (null | ResultDoc)[] = new Array(docs.length).fill(null)

      // /////////////////////////////////////
      // Handle potentially locked documents
      // /////////////////////////////////////

      const lockedIds = await getLockedDocumentIds({
        collectionSlug: collectionConfig.slug,
        ids: docs.map(({ id }) => id),
        overrideLock,
        req,
      })

      const unlocked: { doc: Doc; index: number }[] = []

      docs.forEach((doc, index) => {
        if (lockedIds.has(String(doc.id))) {
          pushError(
            doc.id,
            new Locked(`Document with ID ${doc.id} is currently locked and cannot be deleted.`),
          )

          return
        }

        unlocked.push({ doc, index })
      })

      await assertSharedTransactionActive(req)

      await deleteDocumentLocks({
        collectionSlug: collectionConfig.slug,
        ids: unlocked.map(({ doc }) => doc.id),
        req,
      })

      const deletable: { doc: Doc; index: number }[] = []

      if (hasSharedTransaction) {
        for (const entry of unlocked) {
          await assertSharedTransactionActive(req)

          try {
            await runBeforeDeleteWork(entry.doc)
            await assertSharedTransactionActive(req)
            deletable.push(entry)
          } catch (error) {
            if (await isSharedTransactionLost(req)) {
              throw error
            }

            pushError(entry.doc.id, error)
          }
        }
      } else {
        await Promise.all(
          unlocked.map(async (entry) => {
            try {
              await runBeforeDeleteWork(entry.doc)
              deletable.push(entry)
            } catch (error) {
              pushError(entry.doc.id, error)
            }
          }),
        )
      }

      if (!deletable.length) {
        return results
      }

      const ids = deletable.map(({ doc }) => doc.id)

      // /////////////////////////////////////
      // Delete versions
      // /////////////////////////////////////

      if (collectionConfig.versions) {
        await deleteCollectionVersions({
          slug: collectionConfig.slug,
          ids,
          payload,
          req,
        })
      }

      // /////////////////////////////////////
      // Delete scheduled posts
      // /////////////////////////////////////

      if (hasScheduledPublishEnabled(collectionConfig)) {
        await deleteScheduledPublishJobs({
          slug: collectionConfig.slug,
          ids,
          payload,
          req,
        })
      }

      // /////////////////////////////////////
      // Delete documents
      // /////////////////////////////////////

      try {
        await payload.db.deleteMany({
          collection: collectionConfig.slug,
          req,
          where: {
            id: {
              in: ids,
            },
          },
        })
      } catch (error) {
        didBatchDeleteFail = true

        if (shouldCommit) {
          await killTransaction(req)
        }

        // The delete covers the whole batch, so a failure here belongs to the batch rather than to
        // any single document. Say so explicitly, otherwise one batch failure reads as N unrelated
        // per-document failures.
        const message = `Bulk delete failed for this batch of ${deletable.length} documents: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`

        for (const { doc } of deletable) {
          pushError(doc.id, error, message)
        }

        return results
      }

      if (collectionConfig.upload) {
        await scheduleUnreferencedFileCleanup({
          candidates: deletable.flatMap(({ doc }) => deletedFilesByID.get(doc.id) ?? []),
          collection: collectionConfig,
          req,
        })
      }

      if (hasSharedTransaction) {
        for (const entry of deletable) {
          await assertSharedTransactionActive(req)

          try {
            results[entry.index] = await runAfterDeleteWork({ doc: entry.doc })
            await assertSharedTransactionActive(req)
          } catch (error) {
            if (await isSharedTransactionLost(req)) {
              throw error
            }

            pushError(entry.doc.id, error)
          }
        }
      } else {
        await Promise.all(
          deletable.map(async (entry) => {
            try {
              results[entry.index] = await runAfterDeleteWork({ doc: entry.doc })
            } catch (error) {
              pushError(entry.doc.id, error)
            }
          }),
        )
      }

      return results
    }

    let awaitedDocs: (null | ResultDoc)[]

    if (req.payload.db.bulkOperationsSingleTransaction) {
      // Process sequentially so that each document's transaction is isolated from the next
      awaitedDocs = []

      for (const doc of docs) {
        awaitedDocs.push(await deleteDocumentIndividually(doc))
      }
    } else {
      awaitedDocs = await deleteDocumentsInBulk()
    }

    // /////////////////////////////////////
    // Delete Preferences
    // /////////////////////////////////////

    if (!didBatchDeleteFail) {
      await assertSharedTransactionActive(req)

      await deleteUserPreferences({
        collectionConfig,
        ids: docs.map(({ id }) => id),
        payload,
        req,
      })
    }

    let result = {
      docs: awaitedDocs.filter((doc): doc is ResultDoc => Boolean(doc)),
      errors,
    }

    // /////////////////////////////////////
    // afterOperation - Collection
    // /////////////////////////////////////

    result = await buildAfterOperation({
      args,
      collection: collectionConfig,
      operation: 'delete',
      overrideAccess,
      result,
    })

    if (!didBatchDeleteFail) {
      await assertSharedTransactionActive(req)
    }

    if (shouldCommit && !didBatchDeleteFail) {
      await commitTransaction(req)
    }

    if (hasFileOperationScope) {
      await completeFileOperationScope({ req })
    }

    return result
  } catch (error: unknown) {
    await killOwnedTransaction({
      hadSession: operationTransactionHadSession,
      req: args.req,
      transactionID: operationTransactionID,
    })
    if (hasFileOperationScope) {
      await abortFileOperationScope({ req: args.req })
    }
    throw error
  } finally {
    const managedDeletedUploads = args.req.context?._payloadManagedDeletedUploads as
      | Set<string>
      | undefined
    for (const docKey of markedManagedDeletes) {
      managedDeletedUploads?.delete(docKey)
    }
    if (managedDeletedUploads?.size === 0) {
      delete args.req.context._payloadManagedDeletedUploads
    }
  }
}
