import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../../../globals/config/types.js'
import type { MergeInfo, RequestContext } from '../../../index.js'
import type { BeforeValidateOperation, JsonObject, PayloadRequest } from '../../../types/index.js'

import { traverseFields } from './traverseFields.js'

type Args<T extends JsonObject> = {
  collection: null | SanitizedCollectionConfig
  context: RequestContext
  data: T
  doc?: T
  docForHooks?: T
  draft: boolean | undefined
  duplicate?: boolean
  fallbackDoc?: JsonObject
  global: null | SanitizedGlobalConfig
  id?: number | string
  merge?: MergeInfo
  onFieldAccess?: (args: { accessResult: boolean; path: string }) => void
  operation: BeforeValidateOperation
  overrideAccess: boolean
  req: PayloadRequest
  /** Skips field access already checked by the caller without changing overrideAccess for hooks. */
  skipAccessControl?: boolean
}

/**
 * This function is responsible for the following actions, in order:
 * - Sanitize incoming data
 * - Execute field hooks
 * - Execute field access control
 * - Merge original document data into incoming data
 * - Compute default values for undefined fields
 */
export const beforeValidate = async <T extends JsonObject>({
  id,
  collection,
  context,
  data: incomingData,
  doc,
  docForHooks,
  draft,
  fallbackDoc,
  global,
  merge,
  onFieldAccess,
  operation,
  overrideAccess,
  req,
  skipAccessControl,
}: Args<T>): Promise<T> => {
  await traverseFields({
    id,
    collection,
    context,
    data: incomingData,
    doc,
    docForHooks,
    draft,
    fields: (collection?.fields || global?.fields)!,
    global,
    merge,
    onFieldAccess,
    operation,
    overrideAccess,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    req,
    siblingData: incomingData,
    siblingDoc: doc!,
    siblingDocForFallback: fallbackDoc,
    skipAccessControl,
  })

  return incomingData
}
