import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { validateUniqueConstraints } from '../collections/operations/utilities/validateUniqueConstraints.js'
import { ValidationError } from '../errors/index.js'
import { beforeChange } from '../fields/hooks/beforeChange/index.js'
import { getStoredRelationshipValidator } from '../fields/validateFilterOptions.js'
import { deepCopyObjectSimple } from '../utilities/deepCopyObject.js'
import { flattenDataByLocale } from '../utilities/flattenDataByLocale.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../utilities/getVersionsConfig.js'
import { toValidationResult } from '../utilities/toValidationResult.js'
import { hasConfiguredRelationshipValue } from './assertBranchCreatedDocumentsUnreferenced.js'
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

    const incomingData = flattenDataByLocale({
      configBlockReferences,
      docWithLocales: isPublished ? data : versionData,
      fields,
      locale,
    })
    const validationReq = createBranchMergeValidationRequest({ req })
    validationReq.locale = locale
    validationReq.operation = 'create'
    const result = await validateStoredTranslation({
      id,
      collection,
      data: incomingData,
      docWithLocales: isPublished ? data : versionData,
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
  overrideAccess,
  req,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  docWithLocales: JsonObject
  fieldsToValidate?: ReadonlySet<string>
  id: number | string
  overrideAccess: boolean
  req: PayloadRequest
}) {
  try {
    if (
      hasConfiguredRelationshipValue({
        data,
        dataShape: 'flattened',
        fields: collection.flattenedFields,
        onlyLocalizedFilters: true,
        payloadBlocks: req.payload.blocks,
      })
    ) {
      await beforeChange({
        id,
        allowLocalizedFallback: true,
        collection,
        context: req.context,
        data,
        doc: deepCopyObjectSimple(data),
        docWithLocales: deepCopyObjectSimple(docWithLocales),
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
        req,
        skipHooks: true,
      })
    }
    await validateUniqueConstraints({
      id,
      collection,
      data: { ...data, [branchField]: MAIN_BRANCH },
      dataWithLocales: { ...docWithLocales, [branchField]: MAIN_BRANCH },
      localesToValidate: [req.locale!],
      localizedIndexesOnly: true,
      req,
    })
  } catch (error) {
    return toValidationResult({ error, req })
  }
  return { errors: [], valid: true }
}
