import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { ValidationFieldError } from '../../../errors/index.js'
import type { SanitizedGlobalConfig } from '../../../globals/config/types.js'
import type { MergeInfo, RequestContext } from '../../../index.js'
import type { FieldOperation, JsonObject, PayloadRequest } from '../../../types/index.js'
import type { FieldAffectingData } from '../../config/types.js'

import { resolveBranch } from '../../../branching/resolveBranch.js'
import { assertScopeOwner, getBranchScopeID } from '../../../branching/scope.js'
import { MAIN_BRANCH } from '../../../branching/types.js'
import { ValidationError } from '../../../errors/index.js'
import { deepCopyObjectSimple } from '../../../utilities/deepCopyObject.js'
import { sanitizeUpdateData } from '../../../utilities/sanitizeUpdateData.js'
import { recordNewDoc } from '../../baseFields/authorship/index.js'
import { traverseFields } from './traverseFields.js'

export type GetFieldValidator = (args: {
  field: FieldAffectingData
  parentIsLocalized: boolean
  value: unknown
}) => Extract<FieldAffectingData, { validate?: unknown }>['validate']

export type Args<T extends JsonObject> = {
  allowLocalizedFallback?: boolean
  collection: null | SanitizedCollectionConfig
  context: RequestContext
  data: T
  doc: T
  docWithLocales: JsonObject
  draft: boolean | undefined
  /**
   * Names of the top-level fields submitted by the caller. When present, validation skips other
   * top-level fields and validates all nested fields below each submitted field.
   */
  fieldsToValidate?: ReadonlySet<string>
  getFieldValidator?: GetFieldValidator
  global: null | SanitizedGlobalConfig
  id?: number | string
  isValidationOperation?: boolean
  merge?: MergeInfo
  onDataProcessed?: (data: T) => void
  operation: FieldOperation
  overrideAccess?: boolean
  /** Check a complete stored locale. The traversal only reads its input and skips write hooks and storage transforms. */
  readOnly?: boolean
  req: PayloadRequest
  skipHooks?: boolean
  skipValidation?: boolean
}

/**
 * This function is responsible for the following actions, in order:
 * - Run condition
 * - Execute field hooks
 * - Validate data
 * - Transform data for storage
 * - Unflatten locales. The input `data` is the normal document for one locale. The output result will become the document with locales.
 */

export const beforeChange = async <T extends JsonObject>({
  id,
  allowLocalizedFallback,
  collection,
  context,
  data: incomingData,
  doc,
  docWithLocales,
  draft,
  fieldsToValidate: submittedTopLevelFieldNames,
  getFieldValidator,
  global,
  isValidationOperation,
  merge,
  onDataProcessed,
  operation,
  overrideAccess,
  readOnly = false,
  req,
  skipHooks,
  skipValidation,
}: Args<T>): Promise<T> => {
  const data = readOnly ? incomingData : deepCopyObjectSimple(incomingData)
  const mergeLocaleActions: (() => Promise<void> | void)[] = []
  const errors: ValidationFieldError[] = []

  // Record the first-write flag before traversal mutates `docWithLocales`, so `createdBy` is
  // stamped reliably.
  if (!readOnly) {
    recordNewDoc(context, !docWithLocales || Object.keys(docWithLocales).length === 0)
  }

  await traverseFields({
    id,
    allowLocalizedFallback,
    collection,
    context,
    data,
    doc,
    docWithLocales,
    draft,
    errors,
    fieldLabelPath: '',
    fields: (collection?.fields || global?.fields)!,
    getFieldValidator,
    global,
    isValidationOperation,
    merge,
    mergeLocaleActions,
    operation,
    overrideAccess: overrideAccess!,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    readOnly,
    req,
    siblingData: data,
    siblingDoc: doc,
    siblingDocWithLocales: docWithLocales,
    skipHooks,
    skipValidation,
    submittedTopLevelFieldNames,
  })

  if (errors.length > 0) {
    throw new ValidationError(
      {
        id,
        collection: collection?.slug,
        errors,
        global: global?.slug,
        req,
      },
      req.t,
    )
  }

  onDataProcessed?.(data)

  for (const action of mergeLocaleActions) {
    await action()
  }

  if (operation === 'update') {
    sanitizeUpdateData({ data })
  }

  const branching = req.payload?.config?.branching
  if (collection && branching?.scope && branching.branchableCollections.has(collection.slug)) {
    const branch = resolveBranch({ req })
    if (branch !== MAIN_BRANCH && !isValidationOperation) {
      const owner = await getBranchScopeID({ branch, req })
      assertScopeOwner({ data, fieldName: branching.scope.field.name, owner, req })
    }
  }
  return data
}
