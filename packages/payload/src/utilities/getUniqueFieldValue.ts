import type { DefaultDocumentIDType, Locale } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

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

// Suffixes tried one at a time before the search below takes over.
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
  const isTaken = (candidate: string) =>
    fieldValueExists({
      id,
      collection,
      draftsEnabled,
      field,
      locale,
      overrideAccess,
      req,
      value: candidate,
    })

  for (let index = startIndex; index <= startIndex + MAX_SUFFIX_ATTEMPTS; index++) {
    const candidate = index === 0 ? value : `${value}-${index}`

    if (!(await isTaken(candidate))) {
      return candidate
    }
  }

  // Every suffix tried is taken. Double the suffix until one is free, then halve the gap between
  // the last taken and the first free suffix: a few checks find a free suffix right after a taken one.
  let taken = startIndex + MAX_SUFFIX_ATTEMPTS
  let free = taken * 2

  while (await isTaken(`${value}-${free}`)) {
    taken = free
    free *= 2
  }

  while (free - taken > 1) {
    const middle = Math.floor((taken + free) / 2)

    if (await isTaken(`${value}-${middle}`)) {
      taken = middle
    } else {
      free = middle
    }
  }

  return `${value}-${free}`
}
