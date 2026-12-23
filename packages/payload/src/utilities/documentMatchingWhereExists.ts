import type { DefaultDocumentIDType, Locale } from '../index.js'
import type { JsonObject, PayloadRequest, SelectType, Where } from '../types/index.js'

import { isolateObjectProperty } from './isolateObjectProperty.js'

export type DocumentMatchingWhereExistsArgs = {
  collection: string
  /**
   * When true, also matches documents whose value only exists in a draft version. A versioned
   * collection keeps draft data in `_versions`, which the main-collection query — and the unique
   * index — would miss.
   */
  draftsEnabled?: boolean
  /** Exclude this document, so a document does not conflict with itself on update. */
  id?: DefaultDocumentIDType
  locale?: Locale['code']
  overrideAccess?: boolean
  req: PayloadRequest
  /** Include uncommitted writes when validating within the caller's transaction. */
  shouldUseTransaction?: boolean
  where: Where
}

/** Whether another document in `collection` matches `where`. */
export const documentMatchingWhereExists = async (
  args: DocumentMatchingWhereExistsArgs,
): Promise<boolean> => {
  const docs = await findDocumentsMatchingWhere({ ...args, limit: 2 })

  return docs.some((doc) => doc.id !== args.id)
}

/**
 * The documents in `collection` that match `where`, found the way {@link documentMatchingWhereExists}
 * looks for them. `id` is not excluded here. `limit` of `0` returns every match.
 */
export const findDocumentsMatchingWhere = async ({
  collection,
  draftsEnabled,
  limit,
  locale,
  overrideAccess = false,
  req,
  select,
  shouldUseTransaction = false,
  showHiddenFields,
  where,
}: {
  limit: number
  select?: SelectType
  /** Return `hidden` fields too, for a caller that reads the matched values. */
  showHiddenFields?: boolean
} & DocumentMatchingWhereExistsArgs): Promise<JsonObject[]> => {
  const queryReq = isolateObjectProperty(req, ['query', 'transactionID'])
  queryReq.query = { ...req.query }

  if (!shouldUseTransaction) {
    delete queryReq.transactionID
  }

  const includeTrashed = Boolean(req.payload.collections[collection]?.config.trash)

  const { docs } = await req.payload.find({
    collection,
    depth: 0,
    disableErrors: true,
    draft: Boolean(draftsEnabled),
    limit,
    locale,
    overrideAccess,
    pagination: false,
    req: queryReq,
    select,
    showHiddenFields,
    trash: includeTrashed,
    where,
  })

  return docs
}
