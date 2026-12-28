import type { DefaultDocumentIDType, Locale } from '../index.js'
import type { PayloadRequest, Where } from '../types/index.js'

import { isolateObjectProperty } from './isolateObjectProperty.js'

export type DocumentMatchingWhereExistsArgs = {
  collection: string
  /**
   * When true, matches documents in either their latest draft version or their persisted non-draft
   * state. A versioned collection keeps draft data in `_versions`, while the main collection may
   * still hold an earlier published value that a draft-only query would miss.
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

  if (!shouldUseTransaction) {
    delete queryReq.transactionID
  }

  const includeTrashed = Boolean(req.payload.collections[collection]?.config.trash)

  const findMatches = async (draft: boolean): Promise<boolean> => {
    const { docs } = await req.payload.find({
      collection,
      depth: 0,
      disableErrors: true,
      draft,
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

  if (draftsEnabled && (await findMatches(true))) {
    return true
  }

  return findMatches(false)
}
