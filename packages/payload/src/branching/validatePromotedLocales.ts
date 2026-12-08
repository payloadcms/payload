import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { ValidationError } from '../errors/index.js'
import { deepCopyObjectSimple } from '../utilities/deepCopyObject.js'
import { flattenDataByLocale } from '../utilities/flattenDataByLocale.js'
import {
  hasDraftsEnabled,
  hasDraftValidationEnabled,
  hasLocalizeStatusEnabled,
} from '../utilities/getVersionsConfig.js'
import { runValidationLifecycle } from '../utilities/runValidationLifecycle.js'
import { hasConfiguredRelationshipValue } from './assertBranchCreatedDocumentsUnreferenced.js'
import { createBranchMergeValidationRequest } from './validation.js'

/** Promotion writes one locale and carries the other locales onto main with the row. */
export async function validatePromotedLocales({
  id,
  collection,
  data,
  docWithLocales,
  fieldsToValidate,
  localeCodes,
  overrideAccess,
  req,
  versionData,
}: {
  collection: SanitizedCollectionConfig
  data: JsonObject
  docWithLocales: JsonObject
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
    if (
      !hasConfiguredRelationshipValue({
        data: incomingData,
        dataShape: 'flattened',
        fields: collection.flattenedFields,
        onlyFiltered: true,
        payloadBlocks: req.payload.blocks,
      })
    ) {
      continue
    }

    const validationReq = createBranchMergeValidationRequest({ req })
    validationReq.locale = locale
    validationReq.operation = 'create'
    const result = await runValidationLifecycle({
      id,
      collection,
      docWithLocales: deepCopyObjectSimple(docWithLocales),
      global: null,
      incomingData,
      originalDoc: flattenDataByLocale({ configBlockReferences, docWithLocales, fields, locale }),
      overrideAccess,
      req: validationReq,
      saveValidation: {
        fieldsToValidate,
        shouldValidateField: (field) =>
          (field.type === 'relationship' || field.type === 'upload') &&
          field.filterOptions !== undefined,
        skipValidation: false,
      },
      skipMutationHooks: true,
      validationOperation: 'create',
    })
    if (!result.valid) {
      throw new ValidationError(
        { id, collection: collection.slug, errors: result.errors, req },
        req.t,
      )
    }
  }
}
