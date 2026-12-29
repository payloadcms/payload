import { isDeepStrictEqual } from 'node:util'

import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'

type Args = {
  collection: null | SanitizedCollectionConfig
  data: JsonObject
  doc: JsonObject
  global: null | SanitizedGlobalConfig
  id?: number | string
  operation: 'create' | 'update'
  req: PayloadRequest
}

/**
 * Field access governs authoring on the branch. Changing the document's
 * publication status is a release operation and still requires permission.
 */
export const checkPublicationAccess = async ({
  id,
  collection,
  data,
  doc,
  global,
  operation,
  req,
}: Args): Promise<boolean> => {
  const entity = collection ?? global
  if (
    !entity ||
    !hasDraftsEnabled(entity) ||
    !Object.hasOwn(data, '_status') ||
    isDeepStrictEqual(data._status, doc._status)
  ) {
    return true
  }
  const status = entity.flattenedFields.find((field) => field.name === '_status')
  const access = status?.access?.[operation]
  if (!access) {
    return true
  }
  const args = { id, data, doc, req, siblingData: data }
  return access(collection ? { ...args, collection } : { ...args, global: global! })
}
