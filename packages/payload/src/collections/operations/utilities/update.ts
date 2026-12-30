import type { DeepPartial } from 'ts-essentials'

import type { UserSession } from '../../../auth/types.js'
import type { Args } from '../../../fields/hooks/beforeChange/index.js'
import type {
  CollectionSlug,
  FileToSave,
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
import type {
  DataFromCollectionSlug,
  SanitizedCollectionConfig,
  SelectFromCollectionSlug,
  TypeWithID,
} from '../../config/types.js'

import { ensureUsernameOrEmail } from '../../../auth/ensureUsernameOrEmail.js'
import { removeExpiredSessions } from '../../../auth/sessions.js'
import { generatePasswordSaltHash } from '../../../auth/strategies/local/generatePasswordSaltHash.js'
import { ValidationError } from '../../../errors/index.js'
import { afterChange } from '../../../fields/hooks/afterChange/index.js'
import { afterRead } from '../../../fields/hooks/afterRead/index.js'
import { beforeChange } from '../../../fields/hooks/beforeChange/index.js'
import { beforeValidate } from '../../../fields/hooks/beforeValidate/index.js'
import { deepCopyObjectSimple, saveVersion } from '../../../index.js'
import { deleteAssociatedFiles } from '../../../uploads/deleteAssociatedFiles.js'
import { runLocalFileUpdate } from '../../../uploads/fileVersioning/archive.js'
import {
  getLocalizedUploadProperties,
  restoreUploadDataFromDocument,
} from '../../../uploads/sanitizeUploadData.js'
import { uploadFiles } from '../../../uploads/uploadFiles.js'
import { checkDocumentLockStatus } from '../../../utilities/checkDocumentLockStatus.js'
import { getTopLevelFieldNames } from '../../../utilities/getTopLevelFieldNames.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../../../utilities/getVersionsConfig.js'
import { resolvePublishAllLocales } from '../../../utilities/resolvePublishAllLocales.js'
import {
  buildAllLocalesPublicationHookDoc,
  canApplyAllLocalesStatusChange,
  getAllLocalesPublicationStatus,
  validateAllLocalesPublicationFlags,
} from '../../../versions/allLocalesPublicationStatus.js'
import { buildLocalizedPublishData } from '../../../versions/buildSingleLocalePublishData.js'
import { getLatestCollectionVersion } from '../../../versions/getLatestCollectionVersion.js'
import { resolveLocalizedStatus } from '../../../versions/resolveLocalizedStatus.js'
import { validateLocalWithLocaleKeyedData } from '../local/validate.js'
import { resolveTrashRestoreDocs } from './resolveTrashRestoreDocs.js'

export type SharedUpdateDocumentArgs<TSlug extends CollectionSlug> = {
  autosave: boolean
  collectionConfig: SanitizedCollectionConfig
  config: SanitizedConfig
  data: DeepPartial<DataFromCollectionSlug<TSlug>>
  depth: number
  docWithLocales: JsonObject & TypeWithID
  draftArg: boolean
  fallbackLocale: TypedFallbackLocale
  filesToUpload: FileToSave[]
  /**
   * True when `requestedStatus` was captured from the caller's data before publish-all /
   * draft normalization. Distinguishes "caller omitted `_status`" from direct callers that
   * do not pass these fields at all.
   */
  hasRequestedStatus?: boolean
  id: number | string
  locale: string
  overrideLock: boolean
  payload: Payload
  populate?: PopulateType
  publishAllLocales?: boolean
  req: PayloadRequest
  /**
   * Caller's `_status` before `normalizeAllLocalesPublicationStatus` / draft generation may
   * rewrite `data._status`. Required for correct trash/restore base selection when locale
   * `all` defaults to publish-all (#19449).
   */
  requestedStatus?: unknown
  select: SelectType
  shouldManageLocalFiles: boolean
  showHiddenFields: boolean
  unpublishAllLocales?: boolean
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
  depth,
  docWithLocales: incomingDocWithLocales,
  draftArg,
  fallbackLocale,
  filesToUpload,
  hasRequestedStatus,
  locale,
  overrideAccess,
  overrideLock,
  payload,
  populate,
  publishAllLocales: publishAllLocalesArg,
  req,
  requestedStatus: requestedStatusArg,
  select,
  shouldManageLocalFiles,
  showHiddenFields,
  unpublishAllLocales: unpublishAllLocalesArg,
}: SharedUpdateDocumentArgs<TSlug>): Promise<TransformCollectionWithSelect<TSlug, TSelect>> => {
  validateAllLocalesPublicationFlags({
    publishAllLocales: publishAllLocalesArg,
    unpublishAllLocales: unpublishAllLocalesArg,
  })

  // updateByID / bulk update always pass hasRequestedStatus so we keep the pre-normalize
  // intent (including "caller omitted `_status`"). Direct callers omit the flag and fall
  // back to data._status before draft / publish-all generation below.
  const requestedStatus =
    typeof hasRequestedStatus === 'boolean'
      ? hasRequestedStatus
        ? requestedStatusArg
        : undefined
      : data._status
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
  // Implicit trash/restore only sends `deletedAt`. Locale `all` still defaults to publish-all and
  // may already have written a generated `_status` upstream — drop it so we keep the main
  // document's per-locale statuses instead of publishing every locale.
  const isImplicitTrashOrRestore =
    collectionConfig.trash &&
    typeof data === 'object' &&
    data !== null &&
    'deletedAt' in data &&
    typeof hasRequestedStatus === 'boolean' &&
    !hasRequestedStatus &&
    publishAllLocalesArg !== true &&
    !unpublishAllLocales &&
    !draftArg

  if (isImplicitTrashOrRestore) {
    if (
      allLocalesPublicationStatus &&
      Object.prototype.hasOwnProperty.call(data, '_status') &&
      data._status === allLocalesPublicationStatus
    ) {
      delete data._status
    }
  } else if (allLocalesPublicationStatus || isSavingDraft) {
    data._status = allLocalesPublicationStatus ?? 'draft'
  }

  let docWithLocales = incomingDocWithLocales
  let versionDocWithLocales: (JsonObject & TypeWithID) | undefined

  // Trash/restore of a published doc with a pending draft must keep published main content
  // while still versioning from the latest draft (#19449). Draft-only trash still uses the
  // latest version as the update base (#15981).
  if (
    collectionConfig.trash &&
    hasDraftsEnabled(collectionConfig) &&
    typeof data === 'object' &&
    data !== null &&
    'deletedAt' in data
  ) {
    const findOneArgs = {
      collection: collectionConfig.slug,
      locale,
      req,
      where: { id: { equals: id } },
    }
    const [mainDoc, latestVersionDoc] = await Promise.all([
      payload.db.findOne<JsonObject & TypeWithID>(findOneArgs),
      getLatestCollectionVersion<JsonObject & TypeWithID>({
        id,
        config: collectionConfig,
        payload,
        query: findOneArgs,
        req,
      }),
    ])

    const resolved = resolveTrashRestoreDocs({
      data: data as JsonObject,
      latestVersionDoc: latestVersionDoc ?? incomingDocWithLocales,
      locale,
      mainDoc,
      publishAllLocales: publishAllLocalesArg === true,
      requestedStatus,
    })

    docWithLocales = resolved.docWithLocales
    versionDocWithLocales = resolved.versionDocWithLocales

    // updateByID / bulk update prepare file identity from the latest version (often the pending
    // draft). When the main write uses the published document instead, rebind upload fields to
    // that document so trash/restore does not point the live record at the draft's file.
    // Skip when a replacement file is being uploaded — generateFileData already set identity
    // from the new file, and rebinding would silently drop it.
    if (collectionConfig.upload && versionDocWithLocales && filesToUpload.length === 0) {
      data = restoreUploadDataFromDocument(data, docWithLocales, {
        locale:
          locale === 'all' || !locale
            ? config.localization
              ? config.localization.defaultLocale
              : undefined
            : locale,
        localizedProperties: getLocalizedUploadProperties(collectionConfig.flattenedFields),
      })
    }
  }

  // Capture after trash/restore may rebind upload identity onto the published main document.
  const nextFileData =
    collectionConfig.upload && shouldManageLocalFiles && !collectionConfig.upload.fileOperations
      ? deepCopyObjectSimple(data)
      : undefined

  // /////////////////////////////////////
  // Handle potentially locked documents
  // /////////////////////////////////////

  await checkDocumentLockStatus({
    id,
    collectionSlug: collectionConfig.slug,
    lockErrorMessage: `Document with ID ${id} is currently locked by another user and cannot be updated.`,
    overrideLock,
    req,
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
    onFieldAccess: ({ accessResult, path }) => {
      if (path === '_status') {
        statusFieldAccess = accessResult
      }
    },
    operation: 'update',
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
          operation: 'update',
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
          operation: 'update',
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

  const beforeChangeArgs: Args<DataFromCollectionSlug<TSlug>> = {
    id,
    collection: collectionConfig,
    context: req.context,
    data: { ...data, id },
    doc: publicationHookDoc,
    docWithLocales,
    draft: isSavingDraft,
    fieldsToValidate: submittedTopLevelFieldNames,
    global: null,
    operation: 'update',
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
      existingDoc: docWithLocales,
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
          req,
          where: { id: { equals: id } },
        })

        localizedPublishData = buildLocalizedPublishData({
          config,
          currentDoc,
          fields: collectionConfig.fields,
          locale,
          result,
        })
      }
    }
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

  // File deletion and writes must occur after the final publish validation. Validation failures
  // leave both the persisted upload and local files untouched.
  if (!isDraftOverPublished && !hasManagedLocalUpload) {
    await deleteAssociatedFiles({
      collectionConfig,
      config,
      doc: docWithLocales,
      files: filesToUpload,
      overrideDelete: false,
      req,
    })
  }

  if (!collectionConfig.upload.disableLocalStorage && !hasManagedLocalUpload) {
    await uploadFiles(payload, filesToUpload, req)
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

    // /////////////////////////////////////
    // Update
    // /////////////////////////////////////

    let resultWithLocales: JsonObject = result

    if (!isSavingDraft) {
      // Ensure updatedAt date is always updated
      dataToUpdate.updatedAt = new Date().toISOString()
      if (localizedPublishData) {
        // Single-locale publish: save filtered data to main doc but keep full locale data for
        // the version so draft fetches (replaceWithDraftIfAvailable) return complete data.
        await req.payload.db.updateOne({
          id,
          collection: collectionConfig.slug,
          data: dataToUpdate,
          locale,
          req,
        })
        resultWithLocales = { ...result, updatedAt: dataToUpdate.updatedAt }
      } else {
        resultWithLocales = await req.payload.db.updateOne({
          id,
          collection: collectionConfig.slug,
          data: dataToUpdate,
          locale,
          req,
        })
      }
    }

    // /////////////////////////////////////
    // Create version
    // /////////////////////////////////////

    if (collectionConfig.versions) {
      if (versionDocWithLocales) {
        // Keep published content on the main document, but version from the pending draft so
        // trash/restore only stamps deletedAt and leaves the draft as the latest version.
        await saveVersion({
          id,
          autosave,
          collection: collectionConfig,
          docWithLocales: {
            ...versionDocWithLocales,
            deletedAt: resultWithLocales.deletedAt,
          },
          draft: false,
          operation: 'update',
          payload,
          req,
          returning: false,
          unpublish: shouldUnpublishAllLocales,
        })
      } else {
        resultWithLocales = await saveVersion({
          id,
          autosave,
          collection: collectionConfig,
          docWithLocales: resultWithLocales,
          draft: isSavingDraft,
          operation: 'update',
          payload,
          req,
          unpublish: shouldUnpublishAllLocales,
        })
      }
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
      operation: 'update',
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
            operation: 'update',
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
