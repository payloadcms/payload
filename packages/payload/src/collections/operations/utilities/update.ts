import type { DeepPartial } from 'ts-essentials'

import { isDeepStrictEqual } from 'node:util'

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
import { uploadFiles } from '../../../uploads/uploadFiles.js'
import { checkDocumentLockStatus } from '../../../utilities/checkDocumentLockStatus.js'
import { flattenDataByLocale } from '../../../utilities/flattenDataByLocale.js'
import { getTopLevelFieldNames } from '../../../utilities/getTopLevelFieldNames.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../../../utilities/getVersionsConfig.js'
import { mergeLocalizedData } from '../../../utilities/mergeLocalizedData.js'
import { resolvePublishAllLocales } from '../../../utilities/resolvePublishAllLocales.js'
import {
  buildAllLocalesPublicationHookDoc,
  canApplyAllLocalesStatusChange,
  getAllLocalesPublicationStatus,
  validateAllLocalesPublicationFlags,
} from '../../../versions/allLocalesPublicationStatus.js'
import { buildLocalizedPublishData } from '../../../versions/buildSingleLocalePublishData.js'
import { getLatestCollectionVersionWithMetadata } from '../../../versions/getLatestCollectionVersion.js'
import { resolveLocalizedStatus } from '../../../versions/resolveLocalizedStatus.js'
import { validateLocalWithLocaleKeyedData } from '../local/validate.js'

export type SharedUpdateDocumentArgs<TSlug extends CollectionSlug> = {
  autosave: boolean
  collectionConfig: SanitizedCollectionConfig
  config: SanitizedConfig
  data: DeepPartial<DataFromCollectionSlug<TSlug>>
  depth: number
  /** The update started from the main document, which can lack other locales' draft values. */
  docIsPublished?: boolean
  docWithLocales: JsonObject & TypeWithID
  draftArg: boolean
  emptyFileData?: JsonObject
  fallbackLocale: TypedFallbackLocale
  filesToUpload: FileToSave[]
  id: number | string
  locale: string
  overrideLock: boolean
  payload: Payload
  populate?: PopulateType
  publishAllLocales?: boolean
  req: PayloadRequest
  select: SelectType | undefined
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
  docIsPublished,
  docWithLocales,
  draftArg,
  emptyFileData,
  fallbackLocale,
  filesToUpload,
  locale,
  overrideAccess,
  overrideLock,
  payload,
  populate,
  publishAllLocales: publishAllLocalesArg,
  req,
  select,
  shouldManageLocalFiles,
  showHiddenFields,
  unpublishAllLocales: unpublishAllLocalesArg,
}: SharedUpdateDocumentArgs<TSlug>): Promise<TransformCollectionWithSelect<TSlug, TSelect>> => {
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
  const flattenStoredData = (doc: JsonObject) =>
    flattenDataByLocale({
      configBlockReferences: config.blocks,
      docWithLocales: doc,
      fallbackLocale: false,
      fields: collectionConfig.fields,
      locale,
    })
  // Restores, renames and repeated removals must not write afterRead values into unrelated fields.
  const storedData =
    collectionConfig.upload?.localized && (!shouldManageLocalFiles || emptyFileData)
      ? flattenStoredData(docWithLocales)
      : undefined
  const unchangedRemovalData: JsonObject | undefined =
    emptyFileData &&
    !publishAllLocalesArg &&
    !unpublishAllLocales &&
    (!hasDraftsEnabled(collectionConfig) ||
      originalDoc._status === (isSavingDraft ? 'draft' : 'published'))
      ? {
          ...storedData,
          ...emptyFileData,
          ...(collectionConfig.authorship.updatedBy && req.user
            ? { updatedBy: { relationTo: req.user.collection, value: req.user.id } }
            : {}),
        }
      : undefined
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
    fallbackDoc: storedData,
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

  let unchangedFileRemoval = false
  if (unchangedRemovalData) {
    // Compare the same locale and field representations after write hooks and storage transforms.
    const processedData = flattenStoredData(result)
    unchangedFileRemoval = Object.keys(result).every((key) =>
      isDeepStrictEqual(processedData[key] ?? null, unchangedRemovalData[key] ?? null),
    )
  }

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
        const query = {
          collection: collectionConfig.slug,
          locale: 'all' as const,
          req,
          where: { id: { equals: id } },
        }
        const currentDoc = docIsPublished ? docWithLocales : await payload.db.findOne(query)

        localizedPublishData = buildLocalizedPublishData({
          config,
          currentDoc,
          fields: collectionConfig.fields,
          locale,
          result,
        })

        if (docIsPublished && !unchangedFileRemoval) {
          // Rename and bulk updates edit the published file. Only the version should inherit
          // pending changes from the other locales.
          const { doc: latest } = await getLatestCollectionVersionWithMetadata({
            id,
            config: collectionConfig,
            fallbackDoc: docWithLocales,
            payload,
            query,
            req,
          })
          result = mergeLocalizedData({
            configBlockReferences: config.blocks,
            dataWithLocales: result,
            docWithLocales: latest ?? docWithLocales,
            fields: collectionConfig.fields,
            localesToUpdate: [locale],
          })
        }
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

    let resultWithLocales: JsonObject = unchangedFileRemoval
      ? deepCopyObjectSimple(docWithLocales)
      : result

    if (!isSavingDraft && !unchangedFileRemoval) {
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

    if (collectionConfig.versions && !unchangedFileRemoval) {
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
