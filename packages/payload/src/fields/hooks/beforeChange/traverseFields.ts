import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { ValidationFieldError } from '../../../errors/index.js'
import type { SanitizedGlobalConfig } from '../../../globals/config/types.js'
import type { MergeInfo, RequestContext } from '../../../index.js'
import type { FieldOperation, JsonObject, PayloadRequest } from '../../../types/index.js'
import type { Field, TabAsField } from '../../config/types.js'
import type { GetFieldValidator } from './index.js'

import { promise } from './promise.js'

type Args = {
  allowLocalizedFallback?: boolean
  /**
   * Data of the nearest parent block. If no parent block exists, this will be the `undefined`
   */
  blockData?: JsonObject
  blockFields?: Field[]
  collection: null | SanitizedCollectionConfig
  context: RequestContext
  data: JsonObject
  /**
   * The original data (not modified by any hooks)
   */
  doc: JsonObject
  /**
   * The original data with locales (not modified by any hooks)
   */
  docWithLocales: JsonObject
  draft: boolean | undefined
  errors: ValidationFieldError[]
  /**
   * Built up labels of parent fields
   *
   * @example "Group Field > Tab Field > Text Field"
   */
  fieldLabelPath: string
  fields: (Field | TabAsField)[]
  getFieldValidator?: GetFieldValidator
  global: null | SanitizedGlobalConfig
  id?: number | string
  isValidationOperation?: boolean
  merge?: MergeInfo
  mergeLocaleActions: (() => Promise<void> | void)[]
  operation: FieldOperation
  overrideAccess: boolean
  parentIndexPath: string
  /**
   * @todo make required in v4.0
   */
  parentIsLocalized?: boolean
  parentPath: string
  parentSchemaPath: string
  /** Validate a complete stored locale without preparing data for a write. */
  readOnly?: boolean
  req: PayloadRequest
  siblingData: JsonObject
  /**
   * The original siblingData (not modified by any hooks)
   */
  siblingDoc: JsonObject
  /**
   * The original siblingData with locales (not modified by any hooks)
   */
  siblingDocWithLocales: JsonObject
  skipHooks?: boolean
  skipValidation?: boolean
  submittedTopLevelFieldNames?: ReadonlySet<string>
}

/**
 * This function is responsible for the following actions, in order:
 * - Run condition
 * - Execute field hooks
 * - Validate data
 * - Transform data for storage
 * - Unflatten locales. The input `data` is the normal document for one locale. The output result will become the document with locales.
 */
export const traverseFields = async ({
  id,
  allowLocalizedFallback,
  blockData,
  blockFields,
  collection,
  context,
  data,
  doc,
  docWithLocales,
  draft,
  errors,
  fieldLabelPath,
  fields,
  getFieldValidator,
  global,
  isValidationOperation,
  merge,
  mergeLocaleActions,
  operation,
  overrideAccess,
  parentIndexPath,
  parentIsLocalized,
  parentPath,
  parentSchemaPath,
  readOnly,
  req,
  siblingData,
  siblingDoc,
  siblingDocWithLocales,
  skipHooks,
  skipValidation,
  submittedTopLevelFieldNames,
}: Args): Promise<void> => {
  const promises: Promise<void>[] = []

  fields.forEach((field, fieldIndex) => {
    promises.push(
      promise({
        id,
        allowLocalizedFallback,
        blockData,
        blockFields,
        collection,
        context,
        data,
        doc,
        docWithLocales,
        draft,
        errors,
        field,
        fieldIndex,
        fieldLabelPath,
        getFieldValidator,
        global,
        isValidationOperation: isValidationOperation!,
        merge,
        mergeLocaleActions,
        operation,
        overrideAccess,
        parentIndexPath,
        parentIsLocalized: parentIsLocalized!,
        parentPath,
        parentSchemaPath,
        readOnly,
        req,
        siblingData,
        siblingDoc,
        siblingDocWithLocales,
        siblingFields: fields,
        skipHooks: readOnly || skipHooks!,
        skipValidation: skipValidation!,
        submittedTopLevelFieldNames,
      }),
    )
  })

  await Promise.all(promises)
}
