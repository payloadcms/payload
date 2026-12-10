import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { getCompoundIndexErrors } from '../collections/operations/utilities/validateUniqueConstraints.js'
import { ValidationError } from '../errors/index.js'
import { beforeChange } from '../fields/hooks/beforeChange/index.js'
import { getStoredRelationshipValidator } from '../fields/validateFilterOptions.js'
import { projectDataByLocale } from '../utilities/flattenDataByLocale.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../utilities/getVersionsConfig.js'
import { toValidationResult } from '../utilities/toValidationResult.js'
import { branchField, MAIN_BRANCH } from './types.js'
import { createBranchMergeValidationRequest } from './validation.js'

/** Promotion writes one locale and carries the other locales onto main with the row. */
export async function validatePromotedLocales({
  id,
  collection,
  data,
  fieldsToValidate,
  localeCodes,
  overrideAccess,
  req,
  versionData,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  fieldsToValidate?: ReadonlySet<string>
  id: number | string
  localeCodes: string[]
  overrideAccess: boolean
  req: PayloadRequest
  versionData: JsonObject
}): Promise<void> {
  const { fields } = collection
  const hasDrafts = hasDraftsEnabled(collection)
  const hasLocalizedStatus = hasLocalizeStatusEnabled(collection)
  const shouldValidateDrafts = hasDraftValidationEnabled(collection)
  const configBlockReferences = req.payload.config.blocks
  for (const locale of localeCodes) {
    const status = hasLocalizedStatus ? data._status?.[locale] : data._status
    const isPublished = !hasDrafts || status === 'published'
    if (locale === req.locale || (!isPublished && !shouldValidateDrafts)) {
      continue
    }

    const validationReq = createBranchMergeValidationRequest({ req })
    validationReq.locale = locale
    validationReq.operation = 'create'
    const incomingData = projectDataByLocale({
      configBlockReferences,
      docWithLocales: isPublished ? data : versionData,
      fields,
      locale,
      req: validationReq,
    })
    const result = await validateStoredTranslation({
      id,
      collection,
      data: incomingData,
      fieldsToValidate,
      overrideAccess,
      req: validationReq,
    })
    if (!result.valid) {
      throw new ValidationError(
        { id, collection: collection.slug, errors: result.errors, req },
        req.t,
      )
    }
  }
}

/** A stored translation retains its values. Only validate constraints that depend on the target branch. */
export async function validateStoredTranslation({
  id,
  collection,
  data,
  docWithLocales,
  fieldsToValidate,
  originalIndexValues,
  overrideAccess,
  req,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  docWithLocales?: JsonObject
  fieldsToValidate?: ReadonlySet<string>
  id: number | string
  originalIndexValues?: Map<string, unknown>
  overrideAccess: boolean
  req: PayloadRequest
}) {
  try {
    await beforeChange({
      id,
      allowLocalizedFallback: true,
      collection,
      context: req.context,
      data,
      doc: data,
      docWithLocales: data,
      draft: undefined,
      fieldsToValidate,
      getFieldValidator: ({ field, parentIsLocalized, value }) =>
        (field.type === 'relationship' || field.type === 'upload') &&
        (parentIsLocalized || field.localized) &&
        !field.virtual &&
        field.filterOptions !== undefined &&
        value != null &&
        value !== '' &&
        (!Array.isArray(value) || value.length > 0)
          ? getStoredRelationshipValidator({ field })
          : undefined,
      global: null,
      isValidationOperation: true,
      operation: req.operation === 'create' ? 'create' : 'validate',
      overrideAccess,
      readOnly: true,
      req,
    })
    const errors = await getCompoundIndexErrors({
      id,
      collection,
      data: { ...data, [branchField]: MAIN_BRANCH },
      dataWithLocales: docWithLocales && { ...docWithLocales, [branchField]: MAIN_BRANCH },
      localesToValidate: [req.locale!],
      localizedIndexesOnly: true,
      originalIndexValues,
      req,
    })
    if (errors.length) {
      throw new ValidationError({ id, collection: collection.slug, errors, req }, req.t)
    }
  } catch (error) {
    return toValidationResult({ error, req })
  }
  return { errors: [], valid: true }
}
