import type { DefaultDocumentIDType, Locale } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { findDocumentsMatchingWhere } from './documentMatchingWhereExists.js'
import { escapeRegExp } from './escapeRegExp.js'
import { fieldValueExists } from './fieldValueExists.js'

type Args = {
  collection: string
  /** Also treat a value taken by a draft-only version as unavailable. */
  draftsEnabled?: boolean
  /** Field name to check for uniqueness. */
  field: string
  /** Exclude this doc from the check when updating; omit for a new doc. */
  id?: DefaultDocumentIDType
  /** Locale to scope the check to, for localized fields. */
  locale?: Locale['code']
  overrideAccess?: boolean
  req: PayloadRequest
  /**
   * Index the search starts from. `0` (default) tries the bare `value` first, then `value-1`, …
   * `1` always suffixes: `value-1`, `value-2`, … — useful for a counter that reads as `value-N`.
   */
  startIndex?: number
  value: string
}

// Suffixes tried one query at a time. Past them, one query finds the highest suffix in use.
const MAX_SUFFIX_ATTEMPTS = 50

/**
 * Returns the first available value for `field` in `collection` — either the bare `value` or a
 * `value-N` variant. Useful when a unique field value is minted outside the operation pipeline.
 */
export const getUniqueFieldValue = async ({
  id,
  collection,
  draftsEnabled,
  field,
  locale,
  overrideAccess = false,
  req,
  startIndex = 0,
  value,
}: Args): Promise<string> => {
  for (let index = startIndex; index <= startIndex + MAX_SUFFIX_ATTEMPTS; index++) {
    const candidate = index === 0 ? value : `${value}-${index}`

    const taken = await fieldValueExists({
      id,
      collection,
      draftsEnabled,
      field,
      locale,
      overrideAccess,
      req,
      value: candidate,
    })

    if (!taken) {
      return candidate
    }
  }

  // Every suffix tried is taken: continue after the highest suffix any document holds.
  const holders = await findDocumentsMatchingWhere({
    collection,
    draftsEnabled,
    limit: 0,
    locale,
    overrideAccess,
    req,
    select: { [field]: true },
    // A `hidden` field is stripped from read results, so the scan would see no holder.
    showHiddenFields: true,
    where: { [field]: { contains: `${value}-` } },
  })
  const suffixPattern = new RegExp(`^${escapeRegExp(value)}-(\\d+)$`)
  // BigInt: a suffix can have more digits than a number holds exactly.
  let highest = BigInt(startIndex + MAX_SUFFIX_ATTEMPTS)

  for (const doc of holders) {
    const match = doc.id !== id && typeof doc[field] === 'string' && suffixPattern.exec(doc[field])

    if (match && BigInt(match[1]!) > highest) {
      highest = BigInt(match[1]!)
    }
  }

  return `${value}-${highest + 1n}`
}
