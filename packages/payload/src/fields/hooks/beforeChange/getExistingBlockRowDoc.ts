import type { JsonObject } from '../../../types/index.js'

import { getExistingRowDoc } from './getExistingRowDoc.js'

/**
 * Matches an incoming blocks row to its stored row, like `getExistingRowDoc`.
 * A row whose `blockType` changed is treated as a new row,
 * because the stored values belong to a different block's fields.
 */
export const getExistingBlockRowDoc = ({
  existingRows,
  incomingRow,
}: {
  existingRows?: unknown
  incomingRow: JsonObject
}): JsonObject => {
  const existingRow = getExistingRowDoc(incomingRow, existingRows)

  if (incomingRow.blockType && existingRow.blockType !== incomingRow.blockType) {
    return {}
  }

  return existingRow
}
