import { isDeepStrictEqual } from 'node:util'

import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type { ValidationResult } from '../types/validation.js'
import type { DeferredFilterOptionTargets } from './deferredFilterOptionTargets.js'
import type { BranchMergeValidationCandidate } from './validation.js'

import { ensureUsernameOrEmail } from '../auth/ensureUsernameOrEmail.js'
import { validateUniqueConstraints } from '../collections/operations/utilities/validateUniqueConstraints.js'
import { Forbidden, NotFound } from '../errors/index.js'
import { afterRead } from '../fields/hooks/afterRead/index.js'
import { setRequestLocale } from '../utilities/createPayloadRequest.js'
import { deepCopyObjectSimple } from '../utilities/deepCopyObject.js'
import { setOwnProperty } from '../utilities/fieldPath.js'
import { projectDataByLocale } from '../utilities/flattenDataByLocale.js'
import { getTopLevelFieldNames } from '../utilities/getTopLevelFieldNames.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../utilities/getVersionsConfig.js'
import { runValidationLifecycle } from '../utilities/runValidationLifecycle.js'
import { getLatestCollectionVersion } from '../versions/getLatestCollectionVersion.js'
import { getLatestGlobalVersion } from '../versions/getLatestGlobalVersion.js'
import { setDeferredFilterOptionTargets } from './deferredFilterOptionTargets.js'
import { branchField, MAIN_BRANCH } from './types.js'
import { validateStoredTranslation } from './validatePromotedLocales.js'
import { createBranchMergeValidationRequest } from './validation.js'

/** Values from a document's default locale used to validate its stored translations. */
export type PromotionValidation = {
  prepared?: {
    original: JsonObject
    result: JsonObject
  }
}

/**
 * Runs native validation for one locale using its prepared merge source.
 * Prepared values are discarded; writes rerun their own hooks. Other selected changes are not simulated.
 */
export const validateMergeCandidate = async ({
  accessWhere,
  branch,
  candidate,
  deferredFilterOptionTargets,
  isStoredTranslation,
  originalIndexValues,
  overrideAccess,
  promotedDraftWithLocales,
  promotion,
  req,
  source,
}: {
  accessWhere?: Where
  branch?: string
  candidate: BranchMergeValidationCandidate
  deferredFilterOptionTargets?: DeferredFilterOptionTargets
  isStoredTranslation: boolean
  originalIndexValues?: Map<string, unknown>
  overrideAccess: boolean
  promotedDraftWithLocales?: JsonObject
  promotion?: PromotionValidation
  req: PayloadRequest
  source?: JsonObject
}): Promise<ValidationResult> => {
  const validationReq = createBranchMergeValidationRequest({ req })
  const { payload } = validationReq
  setRequestLocale({ locale: candidate.locale, payload, req: validationReq })
  setDeferredFilterOptionTargets({ req: validationReq, targets: deferredFilterOptionTargets })

  const collection = candidate.collectionSlug
    ? payload.collections[candidate.collectionSlug]!.config
    : null
  const global = collection
    ? null
    : payload.globals.config.find(({ slug }) => slug === candidate.globalSlug)!
  const entity = collection ?? global!
  const isCreate = candidate.operation === 'create'
  let docWithLocales = source
  if (!docWithLocales && collection && candidate.docID !== undefined) {
    const where: Where = {
      and: [
        ...(accessWhere ? [accessWhere] : []),
        { id: { equals: candidate.docID } },
        { [branchField]: { equals: isCreate ? branch : MAIN_BRANCH } },
      ],
    }
    const query = {
      branch: false as const,
      collection: collection.slug,
      locale: validationReq.locale!,
      where,
    }
    if (!isCreate) {
      docWithLocales = await getLatestCollectionVersion({
        id: candidate.docID,
        config: collection,
        payload,
        query,
        req: validationReq,
      })
    } else if (branch) {
      // A replacement validator can delegate with a copy of a prepared candidate.
      // Promotion reads the stored branch row after retiring its version chain.
      docWithLocales = (await payload.db.findOne({ ...query, req: validationReq })) ?? undefined
    }
  } else if (!docWithLocales && global) {
    const latest = await getLatestGlobalVersion({
      slug: global.slug,
      config: global,
      locale: validationReq.locale!,
      payload,
      req: validationReq,
      requirePublishedAccess: !candidate.draft,
      storageWhere: { [branchField]: { equals: MAIN_BRANCH } },
      where: accessWhere,
    })
    if (
      accessWhere &&
      (latest.globalExists || latest.latestVersionExists) &&
      !Object.keys(latest.global ?? {}).length
    ) {
      throw new Forbidden(validationReq.t)
    }
    docWithLocales = latest.global
  }
  docWithLocales ??= {}
  if (
    collection &&
    !isCreate &&
    candidate.docID !== undefined &&
    !Object.keys(docWithLocales).length
  ) {
    throw new NotFound(validationReq.t)
  }

  const hasLocalizedStatus = hasLocalizeStatusEnabled(entity)
  let localeStatus = candidate.data?._status
  if (
    localeStatus === undefined &&
    branch &&
    isCreate &&
    candidate.draft &&
    hasLocalizedStatus &&
    candidate.locale
  ) {
    localeStatus = (promotedDraftWithLocales ?? docWithLocales)._status?.[candidate.locale]
  }
  const defaultLocale = payload.config.localization
    ? payload.config.localization.defaultLocale
    : undefined
  // A missing status in a secondary locale represents an untranslated draft.
  const isUntranslatedLocale =
    localeStatus == null && defaultLocale !== undefined && validationReq.locale !== defaultLocale
  const isDraftLocale = hasLocalizedStatus && (localeStatus === 'draft' || isUntranslatedLocale)
  const shouldSkipValidation = Boolean(
    (candidate.draft || isDraftLocale) &&
    localeStatus !== 'published' &&
    hasDraftsEnabled(entity) &&
    !hasDraftValidationEnabled(entity),
  )

  if (isStoredTranslation && collection && candidate.docID !== undefined) {
    if (shouldSkipValidation) {
      return { errors: [], valid: true }
    }
    const project = (row: JsonObject) =>
      projectDataByLocale({
        configBlockReferences: payload.config.blocks,
        docWithLocales: row,
        fields: collection.fields,
        locale: candidate.locale!,
        req: validationReq,
      })
    const prepared = promotion?.prepared
    let data: JsonObject
    if (source && prepared?.original === source) {
      // Native candidates normally refer to this exact stored row.
      data = project(prepared.result)
    } else {
      data = source ? project(source) : candidate.data!
      if (prepared) {
        data = applyPreparedValues({
          candidate: data,
          original: project(prepared.original),
          prepared: project(prepared.result),
        }) as JsonObject
      }
    }
    return validateStoredTranslation({
      id: candidate.docID,
      collection,
      data,
      // Delegated candidates can differ from the stored partial-index membership.
      docWithLocales: branch
        ? (prepared?.result ?? promotedDraftWithLocales ?? docWithLocales)
        : undefined,
      originalIndexValues,
      overrideAccess,
      req: validationReq,
    })
  }

  const originalDoc =
    isCreate && !Object.keys(docWithLocales).length
      ? {}
      : await afterRead({
          collection,
          context: validationReq.context,
          depth: 0,
          doc: deepCopyObjectSimple(docWithLocales),
          draft: candidate.draft,
          fallbackLocale:
            collection && candidate.docID !== undefined ? null : validationReq.fallbackLocale!,
          global,
          locale: validationReq.locale!,
          overrideAccess: true,
          req: validationReq,
          showHiddenFields: true,
        })
  const shouldLimitValidationToSubmittedFields = Boolean(
    collection?.trash &&
    (candidate.data?.deletedAt ||
      (originalDoc.deletedAt && candidate.data?._status !== 'published')),
  )

  const localizationSource = promotedDraftWithLocales ?? docWithLocales
  return runValidationLifecycle({
    ...(collection
      ? { id: candidate.docID, collection, global: null }
      : { collection: null, global: global! }),
    beforeValidation: ({ data }) => {
      if (collection?.auth) {
        ensureUsernameOrEmail({
          authOptions: collection.auth,
          collectionSlug: collection.slug,
          data,
          operation: 'update',
          originalDoc,
          req: validationReq,
        })
      }
    },
    docWithLocales: deepCopyObjectSimple(localizationSource),
    fallbackDoc:
      branch && promotedDraftWithLocales && collection && candidate.locale
        ? projectDataByLocale({
            configBlockReferences: payload.config.blocks,
            docWithLocales: promotedDraftWithLocales,
            fields: collection.fields,
            locale: candidate.locale,
            req: validationReq,
          })
        : undefined,
    incomingData: candidate.data,
    originalDoc,
    // Target-write access is enforced independently, even for a replacement content validator.
    // Do not strip fields using access.validate or require that separate permission here.
    overrideAccess,
    req: validationReq,
    saveValidation: {
      fieldsToValidate: shouldLimitValidationToSubmittedFields
        ? getTopLevelFieldNames(candidate.data ?? {})
        : undefined,
      skipValidation: shouldSkipValidation,
    },
    skipFieldAccess: true,
    validateData:
      collection && !shouldSkipValidation
        ? ({ data, dataWithLocales }) => {
            if (promotion && candidate.locale === defaultLocale) {
              promotion.prepared = {
                original: localizationSource,
                result: dataWithLocales,
              }
            }
            return validateUniqueConstraints({
              id: candidate.docID,
              collection,
              data: { ...data, [branchField]: MAIN_BRANCH },
              dataWithLocales: { ...dataWithLocales, [branchField]: MAIN_BRANCH },
              localesToValidate:
                (hasLocalizedStatus || (isCreate && (source || branch) && candidate.locale)) &&
                validationReq.locale
                  ? [validationReq.locale]
                  : undefined,
              req: validationReq,
            })
          }
        : undefined,
  })
}

// A replacement can submit edits to a translation, and a newer draft can carry different
// values from the stored row. Apply the primary preparation only to matching input values.
function applyPreparedValues({
  candidate,
  original,
  prepared,
}: {
  candidate: unknown
  original: unknown
  prepared: unknown
}): unknown {
  if (candidate === prepared || prepared === original) {
    return candidate
  }
  if (candidate === original) {
    return prepared
  }
  // An edited array is one submitted value. Its rows may have moved, been added or removed.
  if (!isDocument(candidate) || !isDocument(original) || !isDocument(prepared)) {
    return isDeepStrictEqual(candidate, original) && !isDeepStrictEqual(prepared, original)
      ? prepared
      : candidate
  }

  let result = candidate
  for (const key of Object.keys(prepared)) {
    const submitted = Object.hasOwn(candidate, key)
    if (!submitted && Object.hasOwn(original, key)) {
      continue
    }
    const value = applyPreparedValues({
      candidate: submitted ? candidate[key] : undefined,
      original: Object.hasOwn(original, key) ? original[key] : undefined,
      prepared: prepared[key],
    })
    if (!submitted || value !== candidate[key]) {
      if (result === candidate) {
        result = { ...candidate }
      }
      setOwnProperty({ key, target: result, value })
    }
  }
  for (const key of Object.keys(original)) {
    if (
      !Object.hasOwn(prepared, key) &&
      Object.hasOwn(candidate, key) &&
      isDeepStrictEqual(candidate[key], original[key])
    ) {
      if (result === candidate) {
        result = { ...candidate }
      }
      delete result[key]
    }
  }
  return result
}

function isDocument(value: unknown): value is JsonObject {
  return Boolean(
    value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype,
  )
}
