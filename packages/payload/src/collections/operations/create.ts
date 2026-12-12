import crypto from 'crypto'

import type { CollectionSlug, FindOptions, JsonObject } from '../../index.js'
import type {
  Document,
  PayloadRequest,
  PopulateType,
  SelectType,
  TransformCollectionWithSelect,
} from '../../types/index.js'
import type {
  Collection,
  DataFromCollectionSlug,
  RequiredDataFromCollectionSlug,
  SelectFromCollectionSlug,
} from '../config/types.js'

import { ensureUsernameOrEmail } from '../../auth/ensureUsernameOrEmail.js'
import { executeAccess } from '../../auth/executeAccess.js'
import { sendVerificationEmail } from '../../auth/sendVerificationEmail.js'
import { registerLocalStrategy } from '../../auth/strategies/local/register.js'
import { getDuplicateDocumentData } from '../../duplicateDocument/index.js'
import { APIError, MissingFile, ValidationError } from '../../errors/index.js'
import { fillEmptyLocalizedSlugs } from '../../fields/baseFields/slug/fillEmptyLocalizedSlugs.js'
import { afterChange } from '../../fields/hooks/afterChange/index.js'
import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { beforeChange } from '../../fields/hooks/beforeChange/index.js'
import { beforeValidate } from '../../fields/hooks/beforeValidate/index.js'
import { saveVersion } from '../../index.js'
import { prepareLocalizedFileCopy } from '../../uploads/copyLocalizedFile.js'
import { removeUnreferencedStagedObjects } from '../../uploads/fileVersioning/cleanup.js'
import {
  captureCloudHookState,
  runCloudFileCreation,
} from '../../uploads/fileVersioning/cloudStorage.js'
import {
  abortFileOperationScope,
  beginFileOperationScope,
  completeFileOperationScope,
  runFileCreationPlan,
  stageLocalUploadFiles,
} from '../../uploads/fileVersioning/fileOperationManager.js'
import { generateFileData } from '../../uploads/generateFileData/index.js'
import {
  completeFileData,
  getExactFileDocument,
  getFileLocales,
  requireFileLocale,
  setFileLocale,
} from '../../uploads/localizedFile.js'
import {
  getExternalUploadSource,
  getUploadDestination,
  sanitizeUploadData,
} from '../../uploads/sanitizeUploadData.js'
import { unlinkTempFiles } from '../../uploads/unlinkTempFiles.js'
import { uploadFiles } from '../../uploads/uploadFiles.js'
import { assertNoValidationWrite } from '../../utilities/assertNoValidationWrite.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../../utilities/getVersionsConfig.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { resolvePublishAllLocales } from '../../utilities/resolvePublishAllLocales.js'
import { resolveSelect } from '../../utilities/resolveSelect.js'
import { sanitizeInternalFields } from '../../utilities/sanitizeInternalFields.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import {
  buildAllLocalesPublicationHookDoc,
  canApplyAllLocalesStatusChange,
  getAllLocalesPublicationStatus,
  normalizeAllLocalesPublicationStatus,
  reconcileAllLocalesPublicationStatus,
} from '../../versions/allLocalesPublicationStatus.js'
import { validateLocalWithLocaleKeyedData } from './local/validate.js'
import { buildAfterOperation } from './utilities/buildAfterOperation.js'
import { buildBeforeOperation } from './utilities/buildBeforeOperation.js'

export type Arguments<TSlug extends CollectionSlug> = {
  autosave?: boolean
  collection: Collection
  data: RequiredDataFromCollectionSlug<TSlug>
  depth?: number
  disableTransaction?: boolean
  disableVerificationEmail?: boolean
  draft?: boolean
  duplicateFromID?: DataFromCollectionSlug<TSlug>['id']
  overrideAccess?: boolean
  overwriteExistingFiles?: boolean
  populate?: PopulateType
  publishAllLocales?: boolean
  req: PayloadRequest
  selectedLocales?: string[]
  showHiddenFields?: boolean
} & Pick<FindOptions<TSlug, SelectType>, 'select'>

export const createOperation = async <
  TSlug extends CollectionSlug,
  TSelect extends SelectFromCollectionSlug<TSlug>,
>(
  incomingArgs: Arguments<TSlug>,
): Promise<TransformCollectionWithSelect<TSlug, TSelect>> => {
  let args = incomingArgs
  let externalUploadSource: ReturnType<typeof getExternalUploadSource>
  let restoreCloudHookState: (() => void) | undefined
  const hasFileOperationScope = Boolean(args.collection.config.upload)

  if (hasFileOperationScope) {
    beginFileOperationScope({ req: args.req })
  }

  assertNoValidationWrite(args.req)

  try {
    const shouldCommit = !args.disableTransaction && (await initTransaction(args.req))

    // Keep a remote URL only as an ephemeral file source, then strip all submitted generated
    // identity before untrusted create hooks run. The fetched file receives new server-owned
    // identity before persistence.
    if (args.collection.config.upload && !args.overrideAccess) {
      externalUploadSource = getExternalUploadSource(args.data)
      const { objectKey, prefix } = getUploadDestination({ data: args.data, file: args.req.file })
      const sanitizedData = sanitizeUploadData(args.data, 'create')

      args = {
        ...args,
        data:
          typeof sanitizedData === 'object' && sanitizedData !== null
            ? {
                ...sanitizedData,
                ...(prefix !== undefined ? { prefix } : {}),
                ...(objectKey !== undefined ? { _objectKey: objectKey } : {}),
              }
            : sanitizedData,
      }
    }

    const initialCollectionConfig = args.collection.config
    const initialPublishAllLocales = resolvePublishAllLocales({
      draft: args.draft,
      hasLocalizeStatusEnabled: hasLocalizeStatusEnabled(initialCollectionConfig),
      publishAllLocalesArg: args.publishAllLocales,
    })
    const initialAllLocalesPublicationStatus = getAllLocalesPublicationStatus({
      hasLocalizedStatus: Boolean(
        args.req.payload.config.localization && hasLocalizeStatusEnabled(initialCollectionConfig),
      ),
      publishAllLocales: initialPublishAllLocales,
      unpublishAllLocales: false,
    })

    const initialAllLocalesPublicationIntent = normalizeAllLocalesPublicationStatus({
      data: args.data,
      status: initialAllLocalesPublicationStatus,
    })
    ensureUsernameOrEmail<TSlug>({
      authOptions: args.collection.config.auth,
      collectionSlug: args.collection.config.slug,
      data: args.data,
      operation: 'create',
      req: args.req,
    })

    // /////////////////////////////////////
    // beforeOperation - Collection
    // /////////////////////////////////////

    args = await buildBeforeOperation({
      args,
      collection: args.collection.config,
      operation: 'create',
      overrideAccess: args.overrideAccess!,
    })

    const {
      autosave = false,
      collection: { config: collectionConfig },
      collection,
      depth,
      disableVerificationEmail,
      draft = false,
      duplicateFromID,
      overrideAccess,
      overwriteExistingFiles = false,
      populate,
      publishAllLocales: publishAllLocalesArg,
      req: {
        fallbackLocale,
        locale,
        payload,
        payload: { config },
      },
      req,
      select: incomingSelect,
      selectedLocales,
      showHiddenFields,
    } = args

    let { data } = args

    // For creates there is no existing doc — always publish all locales when not a draft.
    let publishAllLocales = resolvePublishAllLocales({
      draft,
      hasLocalizeStatusEnabled: hasLocalizeStatusEnabled(collectionConfig),
      publishAllLocalesArg,
    })
    const requestedAllLocalesPublicationStatus = getAllLocalesPublicationStatus({
      hasLocalizedStatus: Boolean(
        config.localization && hasLocalizeStatusEnabled(collectionConfig),
      ),
      publishAllLocales,
      unpublishAllLocales: false,
    })
    const allLocalesPublicationStatus = reconcileAllLocalesPublicationStatus({
      data,
      intent: initialAllLocalesPublicationIntent,
      status: requestedAllLocalesPublicationStatus,
    })

    if (requestedAllLocalesPublicationStatus && !allLocalesPublicationStatus) {
      publishAllLocales = false
    }
    const isSavingDraft = Boolean(draft && hasDraftsEnabled(collectionConfig) && !publishAllLocales)

    if (isSavingDraft) {
      data._status = 'draft'
    }

    const isDuplicating = duplicateFromID !== undefined && duplicateFromID !== null

    if (isDuplicating && collectionConfig.disableDuplicate === true) {
      throw new APIError(
        `The collection with slug ${String(collectionConfig.slug)} cannot be duplicated.`,
        400,
      )
    }

    let duplicatedFromDocWithLocales: JsonObject = {}
    let duplicatedFromDoc: JsonObject = {}

    if (isDuplicating) {
      const duplicateResult = await getDuplicateDocumentData({
        id: duplicateFromID,
        collectionConfig,
        draftArg: isSavingDraft,
        overrideAccess,
        req,
        selectedLocales,
      })

      duplicatedFromDoc = duplicateResult.duplicatedFromDoc
      duplicatedFromDocWithLocales = duplicateResult.duplicatedFromDocWithLocales
    }

    // /////////////////////////////////////
    // Access
    // /////////////////////////////////////

    if (!overrideAccess) {
      await executeAccess(
        { slug: collectionConfig.slug, data, req },
        collectionConfig.access.create,
      )
    }

    // /////////////////////////////////////
    // Generate data for all files and sizes
    // /////////////////////////////////////

    const duplicateFiles = isDuplicating && collectionConfig.upload.localized
    if (duplicateFiles) {
      const activeLocale = requireFileLocale({ collection: collectionConfig, req })
      const fileLocales = getFileLocales({
        collection: collectionConfig,
        doc: duplicatedFromDocWithLocales,
      })
      if (
        !isSavingDraft &&
        collectionConfig.upload.filesRequiredOnCreate !== false &&
        !fileLocales.includes(activeLocale)
      ) {
        throw new MissingFile(req.t)
      }
      const copies = new Map<string, () => Promise<JsonObject>>()
      for (const fileLocale of fileLocales) {
        copies.set(
          fileLocale,
          await prepareLocalizedFileCopy({
            id: duplicateFromID!,
            collection: collectionConfig,
            destinationPrefix: typeof data?.prefix === 'string' ? data.prefix : undefined,
            doc: duplicatedFromDocWithLocales,
            fromLocale: fileLocale,
            operation: 'create',
            overrideAccess,
            req,
            toLocale: fileLocale,
          }),
        )
      }
      for (const [fileLocale, copy] of copies) {
        duplicatedFromDocWithLocales = setFileLocale({
          collection: collectionConfig,
          doc: duplicatedFromDocWithLocales,
          file: await copy(),
          locale: fileLocale,
        })
      }
      const activeFile = getExactFileDocument({
        collection: collectionConfig,
        doc: duplicatedFromDocWithLocales,
        locale: locale!,
      })
      duplicatedFromDoc = {
        ...duplicatedFromDoc,
        ...data,
        ...completeFileData({ collection: collectionConfig, file: activeFile }),
      }
    }
    const { data: newFileData, files: filesToUpload } = duplicateFiles
      ? { data: duplicatedFromDoc, files: [] }
      : await generateFileData({
          collection,
          config,
          data,
          draft: isSavingDraft,
          externalUploadSource,
          isDuplicating,
          operation: 'create',
          originalDoc: duplicatedFromDoc,
          overrideAccess,
          overwriteExistingFiles,
          req,
          throwOnMissingFile:
            !isSavingDraft && collection.config.upload.filesRequiredOnCreate !== false,
        })

    data = newFileData

    // /////////////////////////////////////
    // beforeValidate - Fields
    // /////////////////////////////////////

    let statusFieldAccess = false
    const publicationFieldPolicyDoc = buildAllLocalesPublicationHookDoc({
      doc: duplicatedFromDoc,
      docWithLocales: duplicatedFromDocWithLocales,
      status:
        data._status === allLocalesPublicationStatus ? allLocalesPublicationStatus : undefined,
    })

    data = await beforeValidate({
      collection: collectionConfig,
      context: req.context,
      data,
      doc: duplicatedFromDoc,
      docForHooks: publicationFieldPolicyDoc,
      draft: isSavingDraft,
      global: null,
      onFieldAccess: ({ accessResult, path }) => {
        if (path === '_status') {
          statusFieldAccess = accessResult
        }
      },
      operation: 'create',
      overrideAccess: overrideAccess!,
      req,
    })

    const publicationHookDoc = buildAllLocalesPublicationHookDoc({
      doc: duplicatedFromDoc,
      docWithLocales: duplicatedFromDocWithLocales,
      status:
        statusFieldAccess && data._status === allLocalesPublicationStatus
          ? allLocalesPublicationStatus
          : undefined,
    })

    // /////////////////////////////////////
    // beforeValidate - Collections
    // /////////////////////////////////////

    if (collectionConfig.hooks.beforeValidate?.length) {
      for (const hook of collectionConfig.hooks.beforeValidate) {
        data =
          (await hook({
            collection: collectionConfig,
            context: req.context,
            data,
            draft: isSavingDraft,
            operation: 'create',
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
            operation: 'create',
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

    let statusFieldValue: unknown
    const docWithLocalesForFields = !statusFieldAccess
      ? { ...duplicatedFromDocWithLocales, _status: {} }
      : duplicatedFromDocWithLocales

    const dataWithLocales = await beforeChange<JsonObject>({
      collection: collectionConfig,
      context: req.context,
      data,
      doc: publicationHookDoc,
      docWithLocales: docWithLocalesForFields,
      draft: isSavingDraft,
      global: null,
      onDataProcessed: (processedData) => {
        statusFieldValue = processedData._status
      },
      operation: 'create',
      overrideAccess,
      req,
      skipValidation: isSavingDraft && !hasDraftValidationEnabled(collectionConfig),
    })

    const shouldApplyAllLocalesStatusChange = canApplyAllLocalesStatusChange({
      canUpdateStatus: statusFieldAccess,
      requestedStatus: allLocalesPublicationStatus,
      statusAfterDocumentHooks: publicationData._status,
      statusAfterFieldHooks: statusFieldValue,
    })

    if (
      allLocalesPublicationStatus &&
      !shouldApplyAllLocalesStatusChange &&
      statusFieldAccess &&
      typeof statusFieldValue === 'undefined' &&
      typeof duplicatedFromDocWithLocales._status === 'object' &&
      duplicatedFromDocWithLocales._status !== null
    ) {
      dataWithLocales._status = { ...duplicatedFromDocWithLocales._status }
    }

    // When locale='all' or when beforeChange doesn't convert the string (e.g. no locale hook ran),
    // the localized _status remains a plain string. Expand it to a per-locale object so MongoDB
    // doesn't reject the write. This covers both draft and non-draft operations.
    if (
      config.localization &&
      hasLocalizeStatusEnabled(collectionConfig) &&
      typeof dataWithLocales._status === 'string'
    ) {
      const statusStr = dataWithLocales._status

      if (
        shouldApplyAllLocalesStatusChange &&
        typeof duplicatedFromDocWithLocales._status === 'object' &&
        duplicatedFromDocWithLocales._status !== null
      ) {
        dataWithLocales._status = { ...duplicatedFromDocWithLocales._status }
      } else {
        dataWithLocales._status = {}
      }

      if (!shouldApplyAllLocalesStatusChange) {
        for (const localeCode of config.localization.localeCodes) {
          ;(dataWithLocales._status as Record<string, unknown>)[localeCode] = statusStr
        }
      }
    }

    if (
      config.localization &&
      hasLocalizeStatusEnabled(collectionConfig) &&
      shouldApplyAllLocalesStatusChange
    ) {
      let accessibleLocaleCodes = config.localization.localeCodes

      if (config.localization.filterAvailableLocales) {
        const filteredLocales = await config.localization.filterAvailableLocales({
          locales: config.localization.locales,
          req,
        })
        accessibleLocaleCodes = filteredLocales.map((locale) =>
          typeof locale === 'string' ? locale : locale.code,
        )
      }

      if (typeof dataWithLocales._status !== 'object' || dataWithLocales._status === null) {
        dataWithLocales._status = {}
      }

      for (const localeCode of accessibleLocaleCodes) {
        dataWithLocales._status[localeCode] = 'published'
      }
    }

    // Fill every locale of a localized slug so switching locales never lands on an empty slug. The
    // slug field hook only sees the active locale, so the rest are seeded here on create.
    if (config.localization) {
      await fillEmptyLocalizedSlugs({
        collection: collectionConfig,
        data: dataWithLocales,
        overrideAccess,
        req,
      })
    }

    if (
      config.localization &&
      hasDraftsEnabled(collectionConfig) &&
      publishAllLocales &&
      (!hasLocalizeStatusEnabled(collectionConfig) || shouldApplyAllLocalesStatusChange)
    ) {
      const validationResult = await validateLocalWithLocaleKeyedData({
        operation: 'create',
        options: {
          collection: collectionConfig.slug,
          data: dataWithLocales,
          locale: 'all',
          overrideAccess,
          req,
        },
        payload,
      })

      if (!validationResult.valid) {
        throw new ValidationError(
          {
            collection: collectionConfig.slug,
            errors: validationResult.errors,
            req,
          },
          req.t,
        )
      }
    }

    // /////////////////////////////////////
    // Write files to local storage
    // /////////////////////////////////////

    // /////////////////////////////////////
    // Create
    // /////////////////////////////////////

    const select = sanitizeSelect({
      fields: collectionConfig.flattenedFields,
      select: resolveSelect({
        config: collectionConfig.select,
        operation: 'create',
        req,
        select: incomingSelect,
      }),
    })

    const writeDocument = async () => {
      if (collectionConfig.auth && !collectionConfig.auth.disableLocalStrategy) {
        if (collectionConfig.auth.verify) {
          dataWithLocales._verified = Boolean(dataWithLocales._verified) || false
          dataWithLocales._verificationToken = crypto.randomBytes(20).toString('hex')
        }

        return registerLocalStrategy({
          collection: collectionConfig,
          doc: dataWithLocales,
          password: data.password as string,
          payload: req.payload,
          req,
        })
      }

      return payload.db.create({
        collection: collectionConfig.slug,
        data: dataWithLocales,
        req,
      })
    }

    const hasManagedLocalUpload =
      !collectionConfig.upload.disableLocalStorage &&
      filesToUpload.length > 0 &&
      Boolean(dataWithLocales.original)
    let doc

    if (
      collectionConfig.upload.fileOperations &&
      (filesToUpload.length > 0 || req.context?._payloadVerifiedProviderOriginal)
    ) {
      restoreCloudHookState = captureCloudHookState({ req })
      doc = await runCloudFileCreation({
        collection: collectionConfig,
        data: dataWithLocales,
        files: filesToUpload,
        req,
        write: writeDocument,
      })
    } else if (hasManagedLocalUpload) {
      doc = await runFileCreationPlan({
        cleanupStagedAfterWriteFailure: ({ objects, req }) =>
          removeUnreferencedStagedObjects({ collection: collectionConfig, objects, req }),
        req,
        stage: ({ trackStagedObject }) =>
          stageLocalUploadFiles({
            files: filesToUpload,
            req,
            staticDir: collectionConfig.upload.staticDir!,
            trackStagedObject,
          }),
        write: writeDocument,
      })
    } else {
      if (!collectionConfig.upload.disableLocalStorage) {
        await uploadFiles(payload, filesToUpload, req)
      }
      doc = await writeDocument()
    }

    const verificationToken = doc._verificationToken
    let resultWithLocales: Document = sanitizeInternalFields(doc)

    // /////////////////////////////////////
    // Add collection property for auth collections
    // /////////////////////////////////////

    if (collectionConfig.auth) {
      resultWithLocales = { ...resultWithLocales, collection: collectionConfig.slug }
    }

    // /////////////////////////////////////
    // Create version
    // /////////////////////////////////////

    if (collectionConfig.versions) {
      await saveVersion({
        id: resultWithLocales.id,
        autosave,
        collection: collectionConfig,
        docWithLocales: resultWithLocales,
        operation: 'create',
        payload,
        req,
        returning: false,
      })
    }

    // /////////////////////////////////////
    // Send verification email if applicable
    // /////////////////////////////////////

    if (collectionConfig.auth && collectionConfig.auth.verify && resultWithLocales.email) {
      await sendVerificationEmail({
        collection: { config: collectionConfig },
        config: payload.config,
        disableEmail: disableVerificationEmail!,
        email: payload.email,
        req,
        token: verificationToken,
        user: resultWithLocales,
      })
    }

    // /////////////////////////////////////
    // afterRead - Fields
    // /////////////////////////////////////

    let result: Document = await afterRead({
      collection: collectionConfig,
      context: req.context,
      depth: depth!,
      doc: resultWithLocales,
      draft,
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
    // afterChange - Fields
    // /////////////////////////////////////

    result = await afterChange({
      collection: collectionConfig,
      context: req.context,
      data,
      doc: result,
      draft: isSavingDraft,
      global: null,
      operation: 'create',
      previousDoc: {},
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
            operation: 'create',
            overrideAccess,
            previousDoc: {},
            req: args.req,
            select,
          })) || result
      }
    }

    // /////////////////////////////////////
    // afterOperation - Collection
    // /////////////////////////////////////

    result = await buildAfterOperation<TSlug>({
      args,
      collection: collectionConfig,
      operation: 'create',
      overrideAccess: args.overrideAccess!,
      result,
    })

    await unlinkTempFiles({ collectionConfig, config, req }).catch((unlinkError) => {
      req.payload.logger.error({ err: unlinkError, msg: 'Failed to remove temp file' })
    })

    // /////////////////////////////////////
    // Return results
    // /////////////////////////////////////

    if (shouldCommit) {
      await commitTransaction(req)
    }

    if (hasFileOperationScope) {
      await completeFileOperationScope({ req })
    }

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
    if (hasFileOperationScope) {
      await abortFileOperationScope({ req: args.req })
    }
    throw error
  } finally {
    restoreCloudHookState?.()
  }
}
