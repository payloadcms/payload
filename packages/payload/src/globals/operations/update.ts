import type { DeepPartial } from 'ts-essentials'

import type { FindOptions } from '../../collections/operations/local/find.js'
import type { Args as BeforeChangeArgs } from '../../fields/hooks/beforeChange/index.js'
import type { GlobalSlug, JsonObject } from '../../index.js'
import type {
  PayloadRequest,
  PopulateType,
  SelectType,
  TransformGlobalWithSelect,
  Where,
} from '../../types/index.js'
import type {
  DataFromGlobalSlug,
  SanitizedGlobalConfig,
  SelectFromGlobalSlug,
} from '../config/types.js'

import { executeAccess } from '../../auth/executeAccess.js'
import { hasWhereAccessResult } from '../../auth/types.js'
import { Forbidden, ValidationError } from '../../errors/index.js'
import { afterChange } from '../../fields/hooks/afterChange/index.js'
import { afterRead } from '../../fields/hooks/afterRead/index.js'
import { beforeChange } from '../../fields/hooks/beforeChange/index.js'
import { beforeValidate } from '../../fields/hooks/beforeValidate/index.js'
import { deepCopyObjectSimple } from '../../index.js'
import { assertNoValidationWrite } from '../../utilities/assertNoValidationWrite.js'
import { checkDocumentLockStatus } from '../../utilities/checkDocumentLockStatus.js'
import { commitTransaction } from '../../utilities/commitTransaction.js'
import { getSelectMode } from '../../utilities/getSelectMode.js'
import { getTopLevelFieldNames } from '../../utilities/getTopLevelFieldNames.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../../utilities/getVersionsConfig.js'
import { initTransaction } from '../../utilities/initTransaction.js'
import { killTransaction } from '../../utilities/killTransaction.js'
import { resolvePublishAllLocales } from '../../utilities/resolvePublishAllLocales.js'
import { resolveSelect } from '../../utilities/resolveSelect.js'
import { sanitizeSelect } from '../../utilities/sanitizeSelect.js'
import {
  buildAllLocalesPublicationHookDoc,
  canApplyAllLocalesStatusChange,
  getAllLocalesPublicationStatus,
  normalizeAllLocalesPublicationStatus,
  reconcileAllLocalesPublicationStatus,
  validateAllLocalesPublicationFlags,
} from '../../versions/allLocalesPublicationStatus.js'
import { buildLocalizedPublishData } from '../../versions/buildSingleLocalePublishData.js'
import {
  canPublishPendingDraft,
  hasDraftStatus,
  hasExplicitPublishRequest,
  hasPublishedStatus,
  prepareDraftData,
  resolvePostAccessExplicitPublish,
} from '../../versions/drafts/prepareDraftData.js'
import { getLatestGlobalVersion } from '../../versions/getLatestGlobalVersion.js'
import { resolveLocalizedStatus } from '../../versions/resolveLocalizedStatus.js'
import { saveVersion } from '../../versions/saveVersion.js'
import { validateGlobalLocalWithLocaleKeyedData } from './local/validate.js'

type Args<TSlug extends GlobalSlug> = {
  autosave?: boolean
  data: DeepPartial<Omit<DataFromGlobalSlug<TSlug>, 'id'>>
  depth?: number
  disableTransaction?: boolean
  draft?: boolean
  globalConfig: SanitizedGlobalConfig
  overrideAccess?: boolean
  overrideLock?: boolean
  populate?: PopulateType
  publishAllLocales?: boolean
  req: PayloadRequest
  showHiddenFields?: boolean
  slug: string
  unpublishAllLocales?: boolean
} & Pick<FindOptions<string, SelectType>, 'select'>

export const updateOperation = async <
  TSlug extends GlobalSlug,
  TSelect extends SelectFromGlobalSlug<TSlug>,
>(
  args: Args<TSlug>,
): Promise<TransformGlobalWithSelect<TSlug, TSelect>> => {
  assertNoValidationWrite(args.req)

  const req = args.req
  const initialGlobalConfig = args.globalConfig

  assertNoValidationWrite(req)

  validateAllLocalesPublicationFlags({
    publishAllLocales: args.publishAllLocales,
    unpublishAllLocales: args.unpublishAllLocales,
  })

  const initialPublishAllLocales = resolvePublishAllLocales({
    draft: args.draft,
    hasLocalizeStatusEnabled: hasLocalizeStatusEnabled(initialGlobalConfig),
    locale: req.locale,
    publishAllLocalesArg: args.publishAllLocales,
  })
  const initialAllLocalesPublicationStatus = getAllLocalesPublicationStatus({
    hasLocalizedStatus: Boolean(
      req.payload.config.localization && hasLocalizeStatusEnabled(initialGlobalConfig),
    ),
    publishAllLocales: initialPublishAllLocales,
    unpublishAllLocales: Boolean(args.unpublishAllLocales),
  })

  const initialExplicitPublish = hasExplicitPublishRequest({
    data: args.data as Record<string, unknown>,
    publishAllLocales: args.publishAllLocales,
  })

  const initialAllLocalesPublicationIntent = normalizeAllLocalesPublicationStatus({
    data: args.data,
    status: initialAllLocalesPublicationStatus,
  })

  try {
    const shouldCommit = !args.disableTransaction && (await initTransaction(req))

    // /////////////////////////////////////
    // beforeOperation - Global
    // /////////////////////////////////////

    if (initialGlobalConfig.hooks?.beforeOperation?.length) {
      for (const hook of initialGlobalConfig.hooks.beforeOperation) {
        args =
          (await hook({
            args,
            context: args.req.context,
            global: initialGlobalConfig,
            operation: 'update',
            overrideAccess: args.overrideAccess,
            req: args.req,
          })) || args
      }
    }

    const {
      slug,
      autosave,
      depth,
      draft: draftArg,
      globalConfig,
      overrideAccess,
      overrideLock,
      populate,
      publishAllLocales: publishAllLocalesArg,
      req: { fallbackLocale, locale, payload, payload: { config } = {} },
      select: incomingSelect,
      showHiddenFields,
      unpublishAllLocales: unpublishAllLocalesArg,
    } = args

    let { data } = args
    const incomingData = deepCopyObjectSimple(data)

    validateAllLocalesPublicationFlags({
      publishAllLocales: publishAllLocalesArg,
      unpublishAllLocales: unpublishAllLocalesArg,
    })

    let publishAllLocales = resolvePublishAllLocales({
      draft: draftArg,
      hasLocalizeStatusEnabled: hasLocalizeStatusEnabled(globalConfig),
      locale,
      publishAllLocalesArg,
    })
    let unpublishAllLocales =
      typeof unpublishAllLocalesArg === 'string'
        ? unpublishAllLocalesArg === 'true'
        : !!unpublishAllLocalesArg
    const requestedAllLocalesPublicationStatus = getAllLocalesPublicationStatus({
      hasLocalizedStatus: Boolean(config?.localization && hasLocalizeStatusEnabled(globalConfig)),
      publishAllLocales,
      unpublishAllLocales,
    })
    const allLocalesPublicationStatus = reconcileAllLocalesPublicationStatus({
      data,
      intent: initialAllLocalesPublicationIntent,
      status: requestedAllLocalesPublicationStatus,
    })

    if (requestedAllLocalesPublicationStatus && !allLocalesPublicationStatus) {
      publishAllLocales = false
      unpublishAllLocales = false
    }

    const isSavingDraft =
      Boolean(draftArg && hasDraftsEnabled(globalConfig)) &&
      data._status !== 'published' &&
      !publishAllLocales

    if (isSavingDraft) {
      data._status = 'draft'
    }

    const submittedTopLevelFieldNames = unpublishAllLocales
      ? getTopLevelFieldNames(data)
      : undefined

    // /////////////////////////////////////
    // 1. Retrieve and execute access
    // /////////////////////////////////////

    const accessResults = !overrideAccess
      ? await executeAccess(
          {
            slug: globalConfig.slug,
            data,
            req,
          },
          globalConfig.access.update,
        )
      : true

    // /////////////////////////////////////
    // Retrieve document
    // /////////////////////////////////////

    const query: Where = overrideAccess ? undefined! : (accessResults as Where)

    // /////////////////////////////////////
    // 2. Retrieve document
    // /////////////////////////////////////
    let globalVersionResult: { global: Document; globalExists: boolean } | undefined
    let explicitPublishPermittedBeforeHooks = true

    const hasExplicitPublishAllLocales = Boolean(publishAllLocalesArg && publishAllLocales)
    const requestedExplicitPublish = Boolean(
      hasExplicitPublishAllLocales ||
      (!allLocalesPublicationStatus
        ? hasExplicitPublishRequest({
            data: data as Record<string, unknown>,
            publishAllLocales: hasExplicitPublishAllLocales,
          })
        : initialExplicitPublish),
    )

    if (!draftArg && hasDraftsEnabled(globalConfig)) {
      const mainGlobal = await payload.db.findGlobal({
        slug,
        locale: publishAllLocales || unpublishAllLocales ? 'all' : locale!,
        req,
        where: query,
      })

      const isMainGlobalPublished = hasPublishedStatus(mainGlobal?._status)

      if (!requestedExplicitPublish) {
        if (isMainGlobalPublished) {
          globalVersionResult = {
            global: mainGlobal!,
            globalExists: Boolean(mainGlobal && Object.keys(mainGlobal).length > 0),
          }
        }
      } else {
        const latestGlobalResult = await getLatestGlobalVersion({
          slug,
          config: globalConfig,
          locale: publishAllLocales || unpublishAllLocales ? 'all' : locale!,
          payload,
          req,
          where: query,
        })

        if (
          isMainGlobalPublished &&
          latestGlobalResult.global &&
          hasDraftStatus(latestGlobalResult.global._status)
        ) {
          const canPublish = await canPublishPendingDraft({
            allLocalesPublicationStatus,
            collection: null,
            data: data as Record<string, unknown>,
            docWithLocales: latestGlobalResult.global as JsonObject,
            fallbackLocale: fallbackLocale!,
            global: globalConfig,
            locale: locale!,
            overrideAccess: Boolean(overrideAccess),
            req,
            showHiddenFields,
          })
          if (!canPublish) {
            explicitPublishPermittedBeforeHooks = false
            globalVersionResult = {
              global: mainGlobal!,
              globalExists: Boolean(mainGlobal && Object.keys(mainGlobal).length > 0),
            }
          } else {
            globalVersionResult = latestGlobalResult
          }
        } else {
          globalVersionResult = latestGlobalResult
        }
      }
    }

    if (!globalVersionResult) {
      globalVersionResult = await getLatestGlobalVersion({
        slug,
        config: globalConfig,
        locale: publishAllLocales || unpublishAllLocales ? 'all' : locale!,
        payload,
        req,
        where: query,
      })
    }
    const { global, globalExists } = globalVersionResult || {}

    if (
      hasWhereAccessResult(accessResults) &&
      globalExists &&
      (!global || Object.keys(global).length === 0)
    ) {
      throw new Forbidden(req.t)
    }

    let globalJSON: JsonObject = {}

    if (globalVersionResult && globalVersionResult.global) {
      globalJSON = deepCopyObjectSimple(global)

      if (globalJSON._id) {
        delete globalJSON._id
      }
    }

    const originalDoc = await afterRead({
      collection: null,
      context: req.context,
      depth: 0,
      doc: deepCopyObjectSimple(globalJSON),
      draft: draftArg!,
      fallbackLocale: fallbackLocale!,
      global: globalConfig,
      locale: locale!,
      overrideAccess: true,
      req,
      showHiddenFields: showHiddenFields!,
    })

    // ///////////////////////////////////////////
    // Handle potentially locked global documents
    // ///////////////////////////////////////////

    await checkDocumentLockStatus({
      globalSlug: slug,
      lockErrorMessage: `Global with slug "${slug}" is currently locked by another user and cannot be updated.`,
      overrideLock,
      req,
    })

    // /////////////////////////////////////
    // beforeValidate - Fields
    // /////////////////////////////////////

    const deniedFieldPaths = new Set<string>()
    let statusFieldAccess = false
    const publicationFieldPolicyDoc = buildAllLocalesPublicationHookDoc({
      doc: originalDoc,
      docWithLocales: globalJSON,
      status:
        data._status === allLocalesPublicationStatus ? allLocalesPublicationStatus : undefined,
    })

    data = await beforeValidate({
      collection: null,
      context: req.context,
      data,
      doc: originalDoc,
      docForHooks: publicationFieldPolicyDoc,
      global: globalConfig,
      onFieldAccess: ({ accessResult, path }) => {
        if (path === '_status') {
          statusFieldAccess = accessResult
        }
        if (!accessResult) {
          deniedFieldPaths.add(path)
        }
      },
      operation: 'update',
      overrideAccess: overrideAccess!,
      req,
    })

    const publicationHookDoc = buildAllLocalesPublicationHookDoc({
      doc: originalDoc,
      docWithLocales: globalJSON,
      status:
        statusFieldAccess && data._status === allLocalesPublicationStatus
          ? allLocalesPublicationStatus
          : undefined,
    })

    // /////////////////////////////////////
    // beforeValidate - Global
    // /////////////////////////////////////

    if (globalConfig.hooks?.beforeValidate?.length) {
      for (const hook of globalConfig.hooks.beforeValidate) {
        data =
          (await hook({
            context: req.context,
            data,
            global: globalConfig,
            operation: 'update',
            originalDoc: publicationHookDoc,
            overrideAccess,
            req,
          })) || data
      }
    }

    // /////////////////////////////////////
    // beforeChange - Global
    // /////////////////////////////////////

    if (globalConfig.hooks?.beforeChange?.length) {
      for (const hook of globalConfig.hooks.beforeChange) {
        data =
          (await hook({
            context: req.context,
            data,
            global: globalConfig,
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

    const beforeChangeArgs = {
      collection: null,
      context: req.context,
      data,
      doc: publicationHookDoc,
      docWithLocales: globalJSON,
      fieldsToValidate: submittedTopLevelFieldNames,
      global: globalConfig,
      operation: 'update',
      req,
      skipValidation: isSavingDraft && !hasDraftValidationEnabled(globalConfig),
    } satisfies BeforeChangeArgs<JsonObject>

    let statusFieldValue: unknown
    let processedDataSnapshot: JsonObject | undefined

    let result: JsonObject = await beforeChange({
      ...beforeChangeArgs,
      onDataProcessed: (processedData) => {
        statusFieldValue = processedData._status
        processedDataSnapshot = deepCopyObjectSimple(processedData)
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
      (!hasLocalizeStatusEnabled(globalConfig) || shouldApplyAllLocalesStatusChange)

    if (
      allLocalesPublicationStatus &&
      !shouldApplyAllLocalesStatusChange &&
      typeof statusFieldValue === 'undefined' &&
      typeof globalJSON._status === 'object' &&
      globalJSON._status !== null
    ) {
      // Keep the current locale statuses when the all-locale change cannot be applied.
      result._status = { ...globalJSON._status }
    }

    const localization =
      config?.localization && hasLocalizeStatusEnabled(globalConfig)
        ? config.localization
        : undefined

    if (localization && config) {
      result._status = await resolveLocalizedStatus({
        configBlockReferences: config.blocks,
        existingDoc: globalJSON,
        fields: globalConfig.fields,
        isSavingDraft,
        locale: locale!,
        localization,
        req,
        result,
        shouldApplyAllLocalesStatusChange,
        statusFieldAccess,
        unpublishAllLocales,
      })
    }

    // /////////////////////////////////////
    // Handle Localized Data Merging
    // /////////////////////////////////////

    let localizedPublishData: JsonObject | null = null

    if (config && config.localization && globalConfig.versions) {
      if (hasLocalizeStatusEnabled(globalConfig)) {
        if (!shouldApplyAllLocalesStatusChange && !isSavingDraft && locale !== 'all') {
          // Fetch every locale so publishing one does not overwrite the others.
          const currentGlobal = await payload.db.findGlobal({
            slug: globalConfig.slug,
            locale: 'all',
            req,
            where: query,
          })

          localizedPublishData = buildLocalizedPublishData({
            config,
            currentDoc: currentGlobal as JsonObject,
            fields: globalConfig.fields,
            locale: locale!,
            result,
          })
        }
      }
    }

    if (
      config?.localization &&
      hasDraftsEnabled(globalConfig) &&
      publishAllLocales &&
      !unpublishAllLocales &&
      (!hasLocalizeStatusEnabled(globalConfig) || shouldApplyAllLocalesStatusChange)
    ) {
      const validationResult = await validateGlobalLocalWithLocaleKeyedData({
        operation: 'update',
        options: {
          slug: globalConfig.slug,
          data: result,
          draft: true,
          locale: 'all',
          overrideAccess,
          req,
        },
        payload,
        sourceData: {
          docWithLocales: globalJSON,
          originalDoc: publicationHookDoc,
          originalLocale: locale!,
        },
      })

      if (!validationResult.valid) {
        throw new ValidationError(
          {
            errors: validationResult.errors,
            global: globalConfig.slug,
            req,
          },
          req.t,
        )
      }
    }

    const dataToUpdate: JsonObject = { ...(localizedPublishData ?? result) }

    // /////////////////////////////////////
    // Update
    // /////////////////////////////////////

    const select = sanitizeSelect({
      fields: globalConfig.flattenedFields,
      select: resolveSelect({
        config: globalConfig.select,
        operation: 'update',
        req,
        select: incomingSelect,
      }),
    })

    let resultWithLocales: JsonObject = result

    if (!isSavingDraft) {
      const now = new Date().toISOString()
      // Ensure global has createdAt
      if (!dataToUpdate.createdAt) {
        dataToUpdate.createdAt = now
      }

      // Ensure updatedAt date is always updated
      dataToUpdate.updatedAt = now

      if (globalExists) {
        resultWithLocales = await payload.db.updateGlobal({
          slug,
          data: dataToUpdate,
          req,
          select,
        })
      } else {
        resultWithLocales = await payload.db.createGlobal({
          slug,
          data: dataToUpdate,
          req,
        })
      }

      resultWithLocales.updatedAt = now

      if (localizedPublishData) {
        // Keep full locale payload for version writes during single-locale publish.
        resultWithLocales = {
          ...result,
          createdAt: resultWithLocales.createdAt ?? result.createdAt ?? now,
          updatedAt: now,
        }
      }
    }

    // /////////////////////////////////////
    // Create version
    // /////////////////////////////////////
    if (globalConfig.versions) {
      const isExplicitPublish = resolvePostAccessExplicitPublish({
        allLocalesPublicationStatus,
        allowExplicitPublish: explicitPublishPermittedBeforeHooks,
        deniedPaths: deniedFieldPaths,
        hasAllLocalesPublishArg: hasExplicitPublishAllLocales,
        localizeStatusEnabled: hasLocalizeStatusEnabled(globalConfig),
        requestedExplicitPublish,
        shouldApplyAllLocalesStatusChange,
        statusFieldAccess,
        statusFieldValue,
      })

      const draftData =
        incomingData && typeof incomingData === 'object'
          ? prepareDraftData({
              configBlocks: payload.blocks,
              deniedPaths: deniedFieldPaths,
              fields: globalConfig.fields,
              incomingData: incomingData as Record<string, unknown>,
              locale: locale!,
              processedData: processedDataSnapshot ?? data,
            })
          : undefined

      const { globalType } = resultWithLocales
      resultWithLocales = await saveVersion({
        autosave,
        docWithLocales: resultWithLocales,
        draft: isSavingDraft,
        draftData,
        global: globalConfig,
        operation: 'update',
        payload,
        publish: isExplicitPublish,
        req,
        select,
        unpublish: shouldUnpublishAllLocales,
      })

      resultWithLocales = {
        ...resultWithLocales,
        globalType,
      }
    }

    // /////////////////////////////////////
    // Execute globalType field if not selected
    // /////////////////////////////////////
    if (select && resultWithLocales.globalType) {
      const selectMode = getSelectMode(select)
      if (
        (selectMode === 'include' && !select['globalType']) ||
        (selectMode === 'exclude' && select['globalType'] === false)
      ) {
        delete resultWithLocales['globalType']
      }
    }

    // /////////////////////////////////////
    // afterRead - Fields
    // /////////////////////////////////////

    result = await afterRead({
      collection: null,
      context: req.context,
      depth: depth!,
      doc: resultWithLocales,
      draft: draftArg!,
      fallbackLocale: null,
      global: globalConfig,
      locale: locale!,
      overrideAccess: overrideAccess!,
      populate,
      req,
      select,
      showHiddenFields: showHiddenFields!,
    })

    // /////////////////////////////////////
    // afterRead - Global
    // /////////////////////////////////////

    if (globalConfig.hooks?.afterRead?.length) {
      for (const hook of globalConfig.hooks.afterRead) {
        result =
          (await hook({
            context: req.context,
            doc: result,
            global: globalConfig,
            overrideAccess,
            req,
          })) || result
      }
    }

    // /////////////////////////////////////
    // afterChange - Fields
    // /////////////////////////////////////

    result = await afterChange({
      collection: null,
      context: req.context,
      data,
      doc: result,
      global: globalConfig,
      operation: 'update',
      previousDoc: originalDoc,
      req,
    })

    // /////////////////////////////////////
    // afterChange - Global
    // /////////////////////////////////////

    if (globalConfig.hooks?.afterChange?.length) {
      for (const hook of globalConfig.hooks.afterChange) {
        result =
          (await hook({
            context: req.context,
            data,
            doc: result,
            global: globalConfig,
            operation: 'update',
            overrideAccess,
            previousDoc: originalDoc,
            req,
          })) || result
      }
    }

    // /////////////////////////////////////
    // Return results
    // /////////////////////////////////////

    if (shouldCommit) {
      await commitTransaction(req)
    }

    return result as TransformGlobalWithSelect<TSlug, TSelect>
  } catch (error: unknown) {
    await killTransaction(req)
    throw error
  }
}
