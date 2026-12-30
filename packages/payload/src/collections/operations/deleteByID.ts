import type { CollectionSlug, FindOptions } from '../../index.js'
import type {
  PayloadRequest,
  PopulateType,
  SelectType,
  TransformCollectionWithSelect,
} from '../../types/index.js'
import type { Collection, DataFromCollectionSlug } from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { hasWhereAccessResult } from '../../auth/types.js'
import { combineQueries } from '../../database/combineQueries.js'
import { Forbidden, NotFound } from '../../errors/index.js'
import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { deleteUserPreferences } from '../../preferences/deleteUserPreferences.js'
import {
  hasIndexedReferences,
  requireReferenceConfirmation,
} from '../../references/confirmation.js'
import {
  synchronizeDeletedReferenceTarget,
  synchronizeReferences,
} from '../../references/synchronize.js'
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
import { checkDocumentLockStatus } from '../../utilities/checkDocumentLockStatus.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { generateDocumentKey } from '../../utilities/generateDocumentKey.js'
import { hasScheduledPublishEnabled } from '../../utilities/getVersionsConfig.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { resolveSelect } from '../../utilities/resolveSelect.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import { deleteCollectionVersions } from '../../versions/deleteCollectionVersions.js'
import { deleteScheduledPublishJobs } from '../../versions/deleteScheduledPublishJobs.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'

export type Arguments<TSlug extends CollectionSlug, TSelect extends SelectType> = {
  collection: Collection
  confirmReferences?: boolean
  depth?: number
  disableTransaction?: boolean
  id: number | string
  overrideAccess?: boolean
  overrideLock?: boolean
  populate?: PopulateType
  req: PayloadRequest
  showHiddenFields?: boolean
  trash?: boolean
} & Pick<FindOptions<TSlug, TSelect>, 'select'>

export const deleteByIDOperation = async <TSlug extends CollectionSlug, TSelect extends SelectType>(
  incomingArgs: Arguments<TSlug, TSelect>,
): Promise<TransformCollectionWithSelect<TSlug, TSelect>> => {
  let args = incomingArgs
  const hasFileOperationScope = Boolean(args.collection.config.upload)
  let managedDeleteDocKey: string | undefined

  if (hasFileOperationScope) {
    beginFileOperationScope({ req: args.req })
  }

  assertNoValidationWrite(args.req)

  try {
    const shouldCommit = !args.disableTransaction && (await initTransaction(args.req))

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
      id,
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
    } = args

    // /////////////////////////////////////
    // Access
    // /////////////////////////////////////

    const hasReferences = collectionConfig.references
      ? await hasIndexedReferences({ id, collection: collectionConfig, req })
      : undefined
    const accessResults = !overrideAccess
      ? await executeAccess(
          { id, slug: collectionConfig.slug, hasReferences, req },
          collectionConfig.access.delete,
        )
      : true
    const hasWhereAccess = hasWhereAccessResult(accessResults)

    // /////////////////////////////////////
    // Retrieve document
    // /////////////////////////////////////

    let where = combineQueries({ id: { equals: id } }, accessResults)

    // Exclude trashed documents when trash: false
    where = appendNonTrashedFilter({
      enableTrash: collectionConfig.trash,
      trash,
      where,
    })

    const docToDelete = await req.payload.db.findOne({
      collection: collectionConfig.slug,
      locale: req.locale!,
      req,
      where,
    })

    if (!docToDelete && !hasWhereAccess) {
      throw new NotFound(req.t)
    }
    if (!docToDelete && hasWhereAccess) {
      throw new Forbidden(req.t)
    }

    // /////////////////////////////////////
    // beforeDelete - Collection
    // /////////////////////////////////////

    if (hasReferences !== undefined) {
      await requireReferenceConfirmation({ confirmed: args.confirmReferences, hasReferences, req })
    }

    if (collectionConfig.hooks?.beforeDelete?.length) {
      for (const hook of collectionConfig.hooks.beforeDelete) {
        await hook({
          id,
          collection: collectionConfig,
          context: req.context,
          overrideAccess,
          overrideLock,
          req,
        })
      }
    }

    // /////////////////////////////////////
    // Handle potentially locked documents
    // /////////////////////////////////////

    await checkDocumentLockStatus({
      id,
      collectionSlug: collectionConfig.slug,
      lockErrorMessage: `Document with ID ${id} is currently locked and cannot be deleted.`,
      overrideLock,
      req,
    })

    const deletedFiles = collectionConfig.upload
      ? [
          ...(await collectStoredFiles({ collection: collectionConfig, doc: docToDelete!, req })),
          ...(collectionConfig.versions
            ? await collectVersionFiles({ collection: collectionConfig, parentID: id, req })
            : []),
        ]
      : []

    if (deletedFiles.length) {
      managedDeleteDocKey = generateDocumentKey({ id, collectionSlug: collectionConfig.slug })
      req.context ??= {}
      const managedDeletedUploads = (req.context._payloadManagedDeletedUploads ??=
        new Set()) as Set<string>
      managedDeletedUploads.add(managedDeleteDocKey)
    }

    await deleteAssociatedFiles({
      collectionConfig,
      config,
      doc: docToDelete!,
      overrideDelete: true,
      req,
    })

    // /////////////////////////////////////
    // Delete versions
    // /////////////////////////////////////

    if (collectionConfig.versions) {
      await deleteCollectionVersions({
        id,
        slug: collectionConfig.slug,
        payload,
        req,
      })
    }

    // /////////////////////////////////////
    // Delete scheduled posts
    // /////////////////////////////////////
    if (hasScheduledPublishEnabled(collectionConfig)) {
      await deleteScheduledPublishJobs({
        id,
        slug: collectionConfig.slug,
        payload,
        req,
      })
    }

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
    // Delete document
    // /////////////////////////////////////

    let result: DataFromCollectionSlug<TSlug> = await req.payload.db.deleteOne({
      collection: collectionConfig.slug,
      req,
      select,
      where: { id: { equals: id } },
    })

    await synchronizeReferences({
      req,
      sourceID: id,
      sourceSlug: collectionConfig.slug,
      sourceType: 'collection',
    })
    await synchronizeDeletedReferenceTarget({
      req,
      sourceID: id,
      sourceSlug: collectionConfig.slug,
    })

    if (collectionConfig.upload) {
      await scheduleUnreferencedFileCleanup({
        candidates: deletedFiles,
        collection: collectionConfig,
        req,
      })
    }

    // /////////////////////////////////////
    // Add collection property for auth collections
    // /////////////////////////////////////

    if (collectionConfig.auth) {
      result = { ...result, collection: collectionConfig.slug }
    }

    // /////////////////////////////////////
    // Delete Preferences
    // /////////////////////////////////////

    await deleteUserPreferences({
      collectionConfig,
      ids: [id],
      payload,
      req,
    })

    // /////////////////////////////////////
    // afterRead - Fields
    // /////////////////////////////////////

    result = await afterRead({
      collection: collectionConfig,
      context: req.context,
      depth: depth!,
      doc: result,
      draft: undefined!,
      fallbackLocale: fallbackLocale!,
      global: null,
      locale: locale!,
      overrideAccess: overrideAccess!,
      populate,
      req,
      select,
      showHiddenFields: showHiddenFields!,
    })

    // /////////////////////////////////////
    // afterRead - Collection
    // /////////////////////////////////////

    if (collectionConfig.hooks?.afterRead?.length) {
      for (const hook of collectionConfig.hooks.afterRead) {
        result =
          (await hook({
            collection: collectionConfig,
            context: req.context,
            doc: result,
            overrideAccess,
            req,
          })) || result
      }
    }

    // /////////////////////////////////////
    // afterDelete - Collection
    // /////////////////////////////////////

    if (collectionConfig.hooks?.afterDelete?.length) {
      for (const hook of collectionConfig.hooks.afterDelete) {
        result =
          (await hook({
            id,
            collection: collectionConfig,
            context: req.context,
            doc: result,
            req,
          })) || result
      }
    }

    // /////////////////////////////////////
    // afterOperation - Collection
    // /////////////////////////////////////

    result = await buildAfterOperation({
      args,
      collection: collectionConfig,
      operation: 'deleteByID',
      overrideAccess,
      result,
    })

    // /////////////////////////////////////
    // 8. Return results
    // /////////////////////////////////////

    if (shouldCommit) {
      await commitTransaction(req)
    }

    if (hasFileOperationScope) {
      await completeFileOperationScope({ req })
    }

    return result as TransformCollectionWithSelect<TSlug, TSelect>
  } catch (error: unknown) {
    await killTransaction(args.req)
    if (hasFileOperationScope) {
      await abortFileOperationScope({ req: args.req })
    }
    throw error
  } finally {
    if (managedDeleteDocKey) {
      const managedDeletedUploads = args.req.context?._payloadManagedDeletedUploads as
        | Set<string>
        | undefined
      managedDeletedUploads?.delete(managedDeleteDocKey)
      if (managedDeletedUploads?.size === 0) {
        delete args.req.context._payloadManagedDeletedUploads
      }
    }
  }
}
