import type { DeepPartial } from 'ts-essentials'

import type { UserSession } from '../../../auth/types.js'
import type { Args } from '../../../fields/hooks/beforeChange/index.js'
import type {
  CollectionSlug,
  FileToSave,
  MergeInfo,
  SanitizedConfig,
  TypedFallbackLocale,
} from '../../../index.js'
import type {
  JsonObject,
  Payload,
  PayloadRequest,
  PopulateType,
  SelectType,
  TransformCollectionWithSelect,
} from '../../../types/index.js'
import type { SharedLocalAPIOptions } from '../../../types/operations.js'
import type { UploadFileRollbacks } from '../../../uploads/uploadFileRollback.js'
import type {
  DataFromCollectionSlug,
  SanitizedCollectionConfig,
  SelectFromCollectionSlug,
  TypeWithID,
} from '../../config/types.js'

import { ensureUsernameOrEmail } from '../../../auth/ensureUsernameOrEmail.js'
import { removeExpiredSessions } from '../../../auth/sessions.js'
import { generatePasswordSaltHash } from '../../../auth/strategies/local/generatePasswordSaltHash.js'
import { runBranchMergeWriteGuard } from '../../../branching/mergeWriteGuard.js'
import { branchDocIDField, branchField, MAIN_BRANCH } from '../../../branching/types.js'
import { validatePromotedLocales } from '../../../branching/validatePromotedLocales.js'
import { ValidationError } from '../../../errors/index.js'
import { afterChange } from '../../../fields/hooks/afterChange/index.js'
import { afterRead } from '../../../fields/hooks/afterRead/index.js'
import { beforeChange } from '../../../fields/hooks/beforeChange/index.js'
import { beforeValidate } from '../../../fields/hooks/beforeValidate/index.js'
import { deepCopyObjectSimple, saveVersion } from '../../../index.js'
import { deleteAssociatedFiles } from '../../../uploads/deleteAssociatedFiles.js'
import { deleteUploadFilesExclusiveToDocument } from '../../../uploads/deleteUploadFilesExclusiveToDocument.js'
import { runLocalFileUpdate } from '../../../uploads/fileVersioning/archive.js'
import { uploadFiles } from '../../../uploads/uploadFiles.js'
import { checkDocumentLockStatus } from '../../../utilities/checkDocumentLockStatus.js'
import { getTopLevelFieldNames } from '../../../utilities/getTopLevelFieldNames.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../../../utilities/getVersionsConfig.js'
import { getTransactionSnapshot, isTransactionActive } from '../../../utilities/initTransaction.js'
import { resolvePublishAllLocales } from '../../../utilities/resolvePublishAllLocales.js'
import { markTransactionWrite } from '../../../utilities/transactionMutationTracker.js'
import {
  buildAllLocalesPublicationHookDoc,
  canApplyAllLocalesStatusChange,
  getAllLocalesPublicationStatus,
  validateAllLocalesPublicationFlags,
} from '../../../versions/allLocalesPublicationStatus.js'
import { buildLocalizedPublishData } from '../../../versions/buildSingleLocalePublishData.js'
import { resolveLocalizedStatus } from '../../../versions/resolveLocalizedStatus.js'
import { validateLocalWithLocaleKeyedData } from '../local/validate.js'

export type SharedUpdateDocumentArgs<TSlug extends CollectionSlug> = {
  autosave: boolean
  collectionConfig: SanitizedCollectionConfig
  config: SanitizedConfig
  data: DeepPartial<DataFromCollectionSlug<TSlug>>
  /** @internal Request used only for database reads and writes during branch promotion. */
  databaseReq?: PayloadRequest
  depth: number
  docWithLocales: JsonObject & TypeWithID
  draftArg: boolean
  fallbackLocale: TypedFallbackLocale
  filesToUpload: FileToSave[]
  id: number | string
  locale: string
  merge?: MergeInfo
  onBeforeDocumentWrite?: () => void
  /**
   * Hook `operation` label. Merge reports a branch-created document as a
   * `create` on main even though the row is updated in place, since deleting
   * and recreating it would cascade away every inbound relationship.
   *
   * @default 'update'
   */
  operation?: 'create' | 'update'
  overrideLock: boolean
  payload: Payload
  populate?: PopulateType
  /** Latest branch draft, captured before promotion retires its versions. */
  promotedDraftWithLocales?: JsonObject
  publishAllLocales?: boolean
  req: PayloadRequest
  select: SelectType
  shouldManageLocalFiles: boolean
  /** Keep untouched translations on the target row when merging an existing document. */
  shouldPreserveOtherLocales?: boolean
  showHiddenFields: boolean
  unpublishAllLocales?: boolean
  uploadFileRollbacks?: UploadFileRollbacks
} & Pick<Required<SharedLocalAPIOptions>, 'overrideAccess'>

/**
 * This function is used to update a document in the DB and return the result.
 *
 * It runs the following hooks in order:
 * - beforeValidate - Fields
 * - beforeValidate - Collection
 * - beforeChange - Collection
 * - beforeChange - Fields
 * - afterRead - Fields
 * - afterRead - Collection
 * - afterChange - Fields
 * - afterChange - Collection
 */
export const updateDocument = async <
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug> = SelectType,
>({
  id,
  autosave,
  collectionConfig,
  config,
  data,
  databaseReq,
  depth,
  docWithLocales,
  draftArg,
  fallbackLocale,
  filesToUpload,
  locale,
  merge,
  onBeforeDocumentWrite,
  operation = 'update',
  overrideAccess,
  overrideLock,
  payload,
  populate,
  promotedDraftWithLocales,
  publishAllLocales: publishAllLocalesArg,
  req,
  select,
  shouldManageLocalFiles,
  shouldPreserveOtherLocales,
  showHiddenFields,
  unpublishAllLocales: unpublishAllLocalesArg,
  uploadFileRollbacks,
}: SharedUpdateDocumentArgs<TSlug>): Promise<TransformCollectionWithSelect<TSlug, TSelect>> => {
  const transactionSnapshot = await getTransactionSnapshot(req)
  const databaseRequest = databaseReq ?? req
  const nextFileData =
    collectionConfig.upload && shouldManageLocalFiles && !collectionConfig.upload.fileOperations
      ? deepCopyObjectSimple(data)
      : undefined

  validateAllLocalesPublicationFlags({
    publishAllLocales: publishAllLocalesArg,
    unpublishAllLocales: unpublishAllLocalesArg,
  })

  const publishAllLocales = resolvePublishAllLocales({
    draft: draftArg,
    hasLocalizeStatusEnabled: hasLocalizeStatusEnabled(collectionConfig),
    locale,
    publishAllLocalesArg,
  })
  const unpublishAllLocales =
    typeof unpublishAllLocalesArg === 'string'
      ? unpublishAllLocalesArg === 'true'
      : !!unpublishAllLocalesArg
  const allLocalesPublicationStatus = getAllLocalesPublicationStatus({
    hasLocalizedStatus: Boolean(config.localization && hasLocalizeStatusEnabled(collectionConfig)),
    publishAllLocales,
    unpublishAllLocales,
  })
  const isSavingDraft =
    Boolean(draftArg && hasDraftsEnabled(collectionConfig)) &&
    data._status !== 'published' &&
    !publishAllLocales
  if (allLocalesPublicationStatus || isSavingDraft) {
    data._status = allLocalesPublicationStatus ?? 'draft'
  }

  // /////////////////////////////////////
  // Handle potentially locked documents
  // /////////////////////////////////////

  await checkDocumentLockStatus({
    id,
    collectionSlug: collectionConfig.slug,
    lockErrorMessage: `Document with ID ${id} is currently locked by another user and cannot be updated.`,
    overrideLock,
    req,
    shouldDeleteLock: false,
  })

  const originalDoc = await afterRead({
    collection: collectionConfig,
    context: req.context,
    depth: 0,
    doc: deepCopyObjectSimple(docWithLocales),
    draft: draftArg,
    fallbackLocale: id ? null : fallbackLocale,
    global: null,
    locale,
    overrideAccess: true,
    req,
    showHiddenFields: true,
  })
  const isRestoringDraftFromTrash = Boolean(originalDoc?.deletedAt) && data?._status !== 'published'
  const shouldLimitValidationToSubmittedFields =
    (collectionConfig.trash && (Boolean(data?.deletedAt) || isRestoringDraftFromTrash)) ||
    unpublishAllLocales
  const submittedTopLevelFieldNames = shouldLimitValidationToSubmittedFields
    ? getTopLevelFieldNames(data)
    : undefined

  if (collectionConfig.auth) {
    ensureUsernameOrEmail<TSlug>({
      authOptions: collectionConfig.auth,
      collectionSlug: collectionConfig.slug,
      data,
      operation: 'update',
      originalDoc,
      req,
    })
  }

  // When saving a draft on a document whose latest version is published, the file
  // referenced by docWithLocales is still actively used by the published main document.
  // Deleting it during the update would break the published document's file even though no publish
  // is happening. Only skip deletion in this case; when the latest version is already a
  // draft, it is safe to delete the old draft file as it is being replaced.
  const isDraftOverPublished = isSavingDraft && docWithLocales._status === 'published'

  const hasManagedLocalUpload =
    filesToUpload.length > 0 &&
    Boolean(data.original) &&
    !collectionConfig.upload.disableLocalStorage

  // /////////////////////////////////////
  // beforeValidate - Fields
  // /////////////////////////////////////

  let statusFieldAccess = false
  const publicationFieldPolicyDoc = buildAllLocalesPublicationHookDoc({
    doc: originalDoc,
    docWithLocales,
    status: data._status === allLocalesPublicationStatus ? allLocalesPublicationStatus : undefined,
  })

  data = await beforeValidate<DeepPartial<DataFromCollectionSlug<TSlug>>>({
    id,
    collection: collectionConfig,
    context: req.context,
    data,
    doc: originalDoc,
    docForHooks: publicationFieldPolicyDoc,
    draft: isSavingDraft,
    global: null,
    merge,
    onFieldAccess: ({ accessResult, path }) => {
      if (path === '_status') {
        statusFieldAccess = accessResult
      }
    },
    operation,
    overrideAccess,
    req,
  })

  const password = data?.password
  const shouldSavePassword = Boolean(
    password &&
    collectionConfig.auth &&
    (!collectionConfig.auth.disableLocalStrategy ||
      (typeof collectionConfig.auth.disableLocalStrategy === 'object' &&
        collectionConfig.auth.disableLocalStrategy.enableFields)) &&
    !isSavingDraft,
  )

  const publicationHookDoc = buildAllLocalesPublicationHookDoc({
    doc: originalDoc,
    docWithLocales,
    status:
      statusFieldAccess && data._status === allLocalesPublicationStatus
        ? allLocalesPublicationStatus
        : undefined,
  })

  // /////////////////////////////////////
  // beforeValidate - Collection
  // /////////////////////////////////////

  if (collectionConfig.hooks?.beforeValidate?.length) {
    for (const hook of collectionConfig.hooks.beforeValidate) {
      data =
        (await hook({
          collection: collectionConfig,
          context: req.context,
          data,
          draft: isSavingDraft,
          merge,
          operation,
          originalDoc: publicationHookDoc,
          req,
        })) || data
    }
  }

  // /////////////////////////////////////
  // beforeChange - Collection
  // /////////////////////////////////////

  if (collectionConfig.hooks?.beforeChange?.length) {
    for (const hook of collectionConfig.hooks.beforeChange) {
      data =
        (await hook({
          collection: collectionConfig,
          context: req.context,
          data,
          draft: isSavingDraft,
          merge,
          operation,
          originalDoc: publicationHookDoc,
          overrideAccess,
          overrideLock,
          req,
        })) || data
    }
  }

  const publicationData = { ...data }

  // /////////////////////////////////////
  // beforeChange - Fields
  // /////////////////////////////////////

  const localizationSource = promotedDraftWithLocales
    ? deepCopyObjectSimple(promotedDraftWithLocales)
    : docWithLocales
  const beforeChangeArgs: Args<DataFromCollectionSlug<TSlug>> = {
    id,
    collection: collectionConfig,
    context: req.context,
    data: { ...data, id },
    doc: publicationHookDoc,
    docWithLocales: localizationSource,
    draft: isSavingDraft,
    fieldsToValidate: submittedTopLevelFieldNames,
    global: null,
    merge,
    operation,
    overrideAccess,
    req,
    // only skip validation for drafts when draft validation is false
    skipValidation: isSavingDraft && !hasDraftValidationEnabled(collectionConfig),
  }

  // /////////////////////////////////////
  // Handle Localized Data Merging
  // /////////////////////////////////////

  let statusFieldValue: unknown

  let result: JsonObject = await beforeChange({
    ...beforeChangeArgs,
    onDataProcessed: (processedData) => {
      statusFieldValue = processedData._status
    },
  })

  const shouldApplyAllLocalesStatusChange = canApplyAllLocalesStatusChange({
    canUpdateStatus: statusFieldAccess,
    requestedStatus: allLocalesPublicationStatus,
    statusAfterDocumentHooks: publicationData._status,
    statusAfterFieldHooks: statusFieldValue,
  })
  const shouldUnpublishAllLocales =
    unpublishAllLocales &&
    (!hasLocalizeStatusEnabled(collectionConfig) || shouldApplyAllLocalesStatusChange)

  if (
    allLocalesPublicationStatus &&
    !shouldApplyAllLocalesStatusChange &&
    typeof statusFieldValue === 'undefined' &&
    typeof docWithLocales._status === 'object' &&
    docWithLocales._status !== null
  ) {
    // Keep the current locale statuses when the all-locale change cannot be applied.
    result._status = { ...docWithLocales._status }
  }

  const localization =
    config.localization && hasLocalizeStatusEnabled(collectionConfig)
      ? config.localization
      : undefined

  if (localization) {
    result._status = await resolveLocalizedStatus({
      configBlockReferences: config.blocks,
      existingDoc: localizationSource,
      fields: collectionConfig.fields,
      isSavingDraft,
      locale,
      localization,
      req,
      result,
      shouldApplyAllLocalesStatusChange,
      statusFieldAccess,
      unpublishAllLocales,
    })
  }

  let localizedPublishData: JsonObject | null = null

  if (config.localization && collectionConfig.versions) {
    if (hasLocalizeStatusEnabled(collectionConfig)) {
      if (!shouldApplyAllLocalesStatusChange && !isSavingDraft && locale !== 'all') {
        // Fetch every locale so publishing one does not overwrite the others.
        const currentDoc = await payload.db.findOne<DataFromCollectionSlug<TSlug>>({
          collection: collectionConfig.slug,
          locale: 'all',
          req: databaseRequest,
          where: { id: { equals: id } },
        })

        localizedPublishData = buildLocalizedPublishData({
          config,
          currentDoc,
          fields: collectionConfig.fields,
          locale,
          result,
          shouldPreserveOtherLocales,
        })
      }
    }
  }

  if (operation === 'create' && config.localization && collectionConfig.hasLocalizedFields) {
    await validatePromotedLocales({
      id,
      collection: collectionConfig,
      data: localizedPublishData ?? result,
      fieldsToValidate: submittedTopLevelFieldNames,
      localeCodes: config.localization.localeCodes,
      overrideAccess,
      req,
      versionData: result,
    })
  }

  if (
    config.localization &&
    hasDraftsEnabled(collectionConfig) &&
    publishAllLocales &&
    !unpublishAllLocales &&
    (!hasLocalizeStatusEnabled(collectionConfig) || shouldApplyAllLocalesStatusChange)
  ) {
    const validationResult = await validateLocalWithLocaleKeyedData({
      operation: 'update',
      options: {
        id,
        collection: collectionConfig.slug,
        data: result,
        draft: true,
        locale: 'all',
        overrideAccess,
        req,
      },
      payload,
      sourceData: {
        docWithLocales,
        originalDoc: publicationHookDoc,
        originalLocale: locale,
      },
      trash: Boolean(originalDoc?.deletedAt),
    })

    if (!validationResult.valid) {
      throw new ValidationError(
        {
          id,
          collection: collectionConfig.slug,
          errors: validationResult.errors,
          req,
        },
        req.t,
      )
    }
  }

  // Abort before file mutations or DB writes if a hook rolled back the active transaction.
  if (!(await isTransactionActive({ ...transactionSnapshot, req }))) {
    throw new Error(`Transaction ${transactionSnapshot.transactionID} is no longer active.`)
  }

  // File deletion and writes must occur after the final publish validation. Validation failures
  // leave both the persisted upload and local files untouched.
  if (!isDraftOverPublished && !hasManagedLocalUpload) {
    const documentBranch = docWithLocales[branchField]
    const isBranchUploadReplacement =
      filesToUpload.length > 0 &&
      typeof documentBranch === 'string' &&
      documentBranch !== MAIN_BRANCH

    if (isBranchUploadReplacement) {
      const canonicalDocument = docWithLocales[branchDocIDField]
      const canonicalDocumentID =
        canonicalDocument && typeof canonicalDocument === 'object' && 'value' in canonicalDocument
          ? canonicalDocument.value
          : canonicalDocument
      const retainedDoc =
        typeof canonicalDocumentID === 'number' || typeof canonicalDocumentID === 'string'
          ? ((await payload.db.findOne({
              branch: false,
              collection: collectionConfig.slug,
              req,
              where: {
                and: [
                  { [branchField]: { equals: MAIN_BRANCH } },
                  { id: { equals: canonicalDocumentID } },
                ],
              },
            })) as null | Record<string, unknown>)
          : null

      await deleteUploadFilesExclusiveToDocument({
        collectionConfig,
        config,
        deleteFromAdapter: false,
        req,
        retainedDoc,
        sourceDoc: docWithLocales,
      })
    } else {
      await deleteAssociatedFiles({
        collectionConfig,
        config,
        doc: docWithLocales,
        files: filesToUpload,
        overrideDelete: false,
        req,
      })
    }
  }

  if (!collectionConfig.upload.disableLocalStorage && !hasManagedLocalUpload) {
    await uploadFiles(payload, filesToUpload, req, { uploadFileRollbacks })
  }

  const writeDocument = async (): Promise<TransformCollectionWithSelect<TSlug, TSelect>> => {
    const dataToUpdate: JsonObject = { ...(localizedPublishData ?? result) }

    // /////////////////////////////////////
    // Handle potential password update
    // /////////////////////////////////////

    if (shouldSavePassword && typeof password === 'string') {
      const { hash, salt } = await generatePasswordSaltHash({
        collection: collectionConfig,
        password,
        req,
      })
      dataToUpdate.salt = salt
      dataToUpdate.hash = hash
      delete dataToUpdate.password
      delete data.password

      if (collectionConfig.auth?.useSessions) {
        const currentSid =
          req.user?.collection === collectionConfig.slug && String(req.user.id) === String(id)
            ? req.user._sid
            : undefined
        const existingSessions = removeExpiredSessions(
          (docWithLocales.sessions as undefined | UserSession[]) ?? [],
        )

        dataToUpdate.sessions = currentSid
          ? existingSessions.filter((session) => session.id === currentSid)
          : []
      }
    }

    await runBranchMergeWriteGuard({
      collectionSlug: collectionConfig.slug,
      data: dataToUpdate,
      docID: id,
      req,
    })

    if (localizedPublishData) {
      await runBranchMergeWriteGuard({
        collectionSlug: collectionConfig.slug,
        data: result,
        docID: id,
        req,
      })
    }

    await checkDocumentLockStatus({
      id,
      collectionSlug: collectionConfig.slug,
      lockErrorMessage: `Document with ID ${id} is currently locked by another user and cannot be updated.`,
      overrideLock,
      req,
    })

    // /////////////////////////////////////
    // Update
    // /////////////////////////////////////

    let resultWithLocales: JsonObject = result

    // Promotion reuses the branch row. A shared-status draft must replace its earlier publication
    // before that row becomes visible on main, just as a new draft creates an unpublished row.
    const isPromotingSharedDraft =
      operation === 'create' && isSavingDraft && !hasLocalizeStatusEnabled(collectionConfig)
    if (!isSavingDraft || isPromotingSharedDraft) {
      // Create hooks run against main during promotion. Keep the stored branch until the
      // final branch-only write has claimed the document's localized unique keys.
      if (databaseReq && operation === 'create') {
        dataToUpdate[branchField] = docWithLocales[branchField]
      }
      // Ensure updatedAt date is always updated
      dataToUpdate.updatedAt = new Date().toISOString()
      onBeforeDocumentWrite?.()
      if (localizedPublishData) {
        // Single-locale publish: save filtered data to main doc but keep full locale data for
        // the version so draft fetches (replaceWithDraftIfAvailable) return complete data.
        await req.payload.db.updateOne({
          id,
          collection: collectionConfig.slug,
          data: dataToUpdate,
          locale,
          req: databaseRequest,
        })
        markTransactionWrite({ req })
        resultWithLocales = { ...result, updatedAt: dataToUpdate.updatedAt }
      } else {
        resultWithLocales = await req.payload.db.updateOne({
          id,
          collection: collectionConfig.slug,
          data: dataToUpdate,
          locale,
          req: databaseRequest,
        })
        markTransactionWrite({ req })
      }
    }

    // /////////////////////////////////////
    // Create version
    // /////////////////////////////////////

    if (collectionConfig.versions) {
      onBeforeDocumentWrite?.()
      resultWithLocales = await saveVersion({
        id,
        autosave,
        collection: collectionConfig,
        docWithLocales: resultWithLocales,
        draft: isSavingDraft,
        operation: 'update',
        payload,
        req: databaseRequest,
        unpublish: shouldUnpublishAllLocales,
      })
      markTransactionWrite({ req })
    }

    // /////////////////////////////////////
    // afterRead - Fields
    // /////////////////////////////////////

    result = await afterRead({
      collection: collectionConfig,
      context: req.context,
      depth,
      doc: resultWithLocales,
      draft: draftArg,
      fallbackLocale,
      global: null,
      locale,
      overrideAccess,
      populate,
      req,
      select,
      showHiddenFields,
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
    // afterChange - Fields
    // /////////////////////////////////////

    result = await afterChange({
      collection: collectionConfig,
      context: req.context,
      data,
      doc: result,
      draft: isSavingDraft,
      global: null,
      merge,
      operation,
      previousDoc: originalDoc,
      req,
    })

    // /////////////////////////////////////
    // afterChange - Collection
    // /////////////////////////////////////

    if (collectionConfig.hooks?.afterChange?.length) {
      for (const hook of collectionConfig.hooks.afterChange) {
        result =
          (await hook({
            collection: collectionConfig,
            context: req.context,
            data,
            doc: result,
            draft: isSavingDraft,
            merge,
            operation,
            overrideAccess,
            previousDoc: originalDoc,
            req,
            select,
          })) || result
      }
    }

    return result as TransformCollectionWithSelect<TSlug, TSelect>
  }

  if (!nextFileData) {
    return writeDocument()
  }

  return runLocalFileUpdate({
    id,
    collection: collectionConfig,
    current: docWithLocales,
    files: hasManagedLocalUpload ? filesToUpload : [],
    next: nextFileData,
    req,
    write: writeDocument,
  })
}
