import type { DefaultDocumentIDType, Locale } from '../index.js'
import type { PayloadRequest, Where } from '../types/index.js'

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
  /** Always read in the caller's transaction, also on MongoDB, to include uncommitted writes. */
  shouldUseTransaction?: boolean
  where: Where
}

/** Whether another document in `collection` matches `where`. */
export const documentMatchingWhereExists = async ({
  id,
  collection,
  draftsEnabled,
  locale,
  overrideAccess = false,
  req,
  shouldUseTransaction = false,
  where,
}: DocumentMatchingWhereExistsArgs): Promise<boolean> => {
  const queryReq = isolateObjectProperty(req, ['query', 'transactionID'])
  queryReq.query = { ...req.query }

  // Field hooks can run this read in parallel with others, which fails on a new MongoDB transaction.
  // Elsewhere it has to share the transaction's connection, or concurrent saves can exhaust the pool.
  if (!shouldUseTransaction && req.payload.db.name === 'mongoose') {
    delete queryReq.transactionID
  }

  const includeTrashed = Boolean(req.payload.collections[collection]?.config.trash)

  const { docs } = await req.payload.find({
    collection,
    depth: 0,
    disableErrors: true,
    draft: Boolean(draftsEnabled),
    limit: 2,
    locale,
    overrideAccess,
    pagination: false,
    req: queryReq,
    trash: includeTrashed,
    where,
  })

  return docs.some((doc) => doc.id !== id)
}
