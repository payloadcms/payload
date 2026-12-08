import type { JsonObject, PayloadRequest } from '../types/index.js'
import type { ValidationResult } from '../types/validation.js'
import type { MergeValidationRelationshipTargets } from './mergeValidationRelationships.js'
import type { BranchMergeValidationCandidate } from './validation.js'

import { ensureUsernameOrEmail } from '../auth/ensureUsernameOrEmail.js'
import { validateUniqueConstraints } from '../collections/operations/utilities/validateUniqueConstraints.js'
import { NotFound } from '../errors/index.js'
import { afterRead } from '../fields/hooks/afterRead/index.js'
import { createPayloadRequest } from '../utilities/createPayloadRequest.js'
import { deepCopyObjectSimple } from '../utilities/deepCopyObject.js'
import { getTopLevelFieldNames } from '../utilities/getTopLevelFieldNames.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../utilities/getVersionsConfig.js'
import { runValidationLifecycle } from '../utilities/runValidationLifecycle.js'
import { getLatestCollectionVersion } from '../versions/getLatestCollectionVersion.js'
import { getLatestGlobalVersion } from '../versions/getLatestGlobalVersion.js'
import { attachMergeValidationRelationshipTargets } from './mergeValidationRelationships.js'
import { getMergeValidationSource } from './mergeValidationSources.js'
import { branchField, MAIN_BRANCH } from './types.js'
import { createBranchMergeValidationRequest } from './validation.js'

/**
 * Runs native validation for one locale using its prepared merge source.
 * Prepared values are discarded; writes rerun their own hooks. Other selected changes are not simulated.
 */
export const validateMergeCandidate = async ({
  candidate,
  relationshipTargets,
  req,
}: {
  candidate: BranchMergeValidationCandidate
  relationshipTargets?: MergeValidationRelationshipTargets
  req: PayloadRequest
}): Promise<ValidationResult> => {
  const validationReq = await createPayloadRequest({
    locale: candidate.locale,
    payload: req.payload,
    req: createBranchMergeValidationRequest({ req }),
  })
  validationReq.operation = 'validate'
  attachMergeValidationRelationshipTargets({ req: validationReq, targets: relationshipTargets })

  const { payload } = validationReq
  const collection = candidate.collectionSlug
    ? payload.collections[candidate.collectionSlug]!.config
    : null
  const global = collection
    ? null
    : payload.globals.config.find(({ slug }) => slug === candidate.globalSlug)!
  const entity = collection ?? global!
  const isCreate = candidate.operation === 'create'
  const docWithLocales: JsonObject =
    getMergeValidationSource({ candidate }) ??
    (collection
      ? isCreate || candidate.docID === undefined
        ? {}
        : ((await getLatestCollectionVersion({
            id: candidate.docID,
            config: collection,
            payload,
            query: {
              branch: false,
              collection: collection.slug,
              locale: validationReq.locale!,
              where: {
                and: [
                  { id: { equals: candidate.docID } },
                  { [branchField]: { equals: MAIN_BRANCH } },
                ],
              },
            },
            req: validationReq,
          })) ?? {})
      : ((
          await getLatestGlobalVersion({
            slug: global!.slug,
            config: global!,
            locale: validationReq.locale!,
            payload,
            req: validationReq,
            storageWhere: { [branchField]: { equals: MAIN_BRANCH } },
            where: {},
          })
        ).global ?? {}))
  if (
    collection &&
    !isCreate &&
    candidate.docID !== undefined &&
    !Object.keys(docWithLocales).length
  ) {
    throw new NotFound(validationReq.t)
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
  const localeStatus = candidate.data?._status
  const defaultLocale = payload.config.localization
    ? payload.config.localization.defaultLocale
    : undefined
  // A missing status in a secondary locale represents an untranslated draft.
  const isUntranslatedLocale =
    localeStatus == null && defaultLocale !== undefined && validationReq.locale !== defaultLocale
  const isDraftLocale =
    hasLocalizeStatusEnabled(entity) && (localeStatus === 'draft' || isUntranslatedLocale)
  const shouldSkipValidation = Boolean(
    (candidate.draft || isDraftLocale) &&
    localeStatus !== 'published' &&
    hasDraftsEnabled(entity) &&
    !hasDraftValidationEnabled(entity),
  )

  const shouldLimitValidationToSubmittedFields = Boolean(
    collection?.trash &&
    (candidate.data?.deletedAt ||
      (originalDoc.deletedAt && candidate.data?._status !== 'published')),
  )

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
    docWithLocales: deepCopyObjectSimple(docWithLocales),
    incomingData: candidate.data,
    originalDoc,
    // Target-write access is enforced independently, even for a replacement content validator.
    // Do not strip fields using access.validate or require that separate permission here.
    overrideAccess: false,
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
        ? ({ data, dataWithLocales }) =>
            validateUniqueConstraints({
              id: candidate.docID,
              collection,
              data: { ...data, [branchField]: MAIN_BRANCH },
              dataWithLocales: { ...dataWithLocales, [branchField]: MAIN_BRANCH },
              localesToValidate:
                hasLocalizeStatusEnabled(collection) && validationReq.locale
                  ? [validationReq.locale]
                  : undefined,
              req: validationReq,
            })
        : undefined,
  })
}
