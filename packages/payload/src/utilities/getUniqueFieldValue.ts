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

// Suffixes tried one by one, so a small gap is reused, before switching to larger steps.
const MAX_SEQUENTIAL_ATTEMPTS = 50

/**
 * Returns an available value for `field` in `collection` — either the bare `value` or a `value-N`
 * variant. Useful when a unique field value is minted outside the operation pipeline.
 *
 * The first suffixes are tried in order. If they are all taken, the step doubles until a free suffix
 * is found, then the range is halved back down to a free suffix that directly follows a taken one.
 * This keeps the number of queries logarithmic, however many documents share the value.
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
  const getCandidate = (index: number) => (index === 0 ? value : `${value}-${index}`)

  const isTaken = (index: number) =>
    fieldValueExists({
      id,
      collection,
      draftsEnabled,
      field,
      locale,
      overrideAccess,
      req,
      value: getCandidate(index),
    })

  let lastTaken = startIndex + MAX_SEQUENTIAL_ATTEMPTS

  for (let index = startIndex; index <= lastTaken; index++) {
    if (!(await isTaken(index))) {
      return getCandidate(index)
    }
  }

  let step = 1

  // The safe integer check guards against looping forever if every lookup reports a match.
  while (Number.isSafeInteger(lastTaken + step) && (await isTaken(lastTaken + step))) {
    lastTaken += step
    step *= 2
  }

  let firstFree = lastTaken + step

  while (firstFree - lastTaken > 1) {
    const middle = Math.floor((lastTaken + firstFree) / 2)

    if (await isTaken(middle)) {
      lastTaken = middle
    } else {
      firstFree = middle
    }
  }

  return getCandidate(firstFree)
}
