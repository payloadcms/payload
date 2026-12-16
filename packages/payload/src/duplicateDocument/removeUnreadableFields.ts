import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { afterRead } from '../fields/hooks/afterRead/index.js'
import { deepCopyObjectSimple } from '../utilities/deepCopyObject.js'

type RemoveUnreadableFieldsArgs = {
  collection: SanitizedCollectionConfig
  /**
   * The source document with all locales. Values the user cannot read are removed from it.
   */
  doc: JsonObject
  draft: boolean
  req: PayloadRequest
}

/**
 * Removes every value the user cannot read from a document that is about to be duplicated.
 *
 * A copy of the source is read the same way as a `locale: 'all'` read, without field hooks, so
 * nested values such as rich text sub-fields are filtered by the same read access rules.
 * Only values that read removes are removed from `doc`. Values it adds or transforms are ignored,
 * except in lists whose rows can't be paired with the readable rows.
 */
export const removeUnreadableFields = async ({
  collection,
  doc,
  draft,
  req,
}: RemoveUnreadableFieldsArgs): Promise<JsonObject> => {
  const readableDoc = await afterRead({
    collection,
    context: req.context,
    depth: 0,
    doc: deepCopyObjectSimple(doc),
    draft,
    fallbackLocale: null,
    flattenLocales: false,
    global: null,
    locale: 'all',
    overrideAccess: false,
    req,
    showHiddenFields: true,
    triggerHooks: false,
  })

  return removeMissingValues({ doc, readableDoc })
}

const removeMissingValues = ({
  doc,
  readableDoc,
}: {
  doc: JsonObject
  readableDoc: JsonObject
}): JsonObject => {
  for (const key of Object.keys(doc)) {
    if (!Object.hasOwn(readableDoc, key)) {
      delete doc[key]
      continue
    }

    const value: unknown = doc[key]
    const readableValue: unknown = readableDoc[key]

    if (Array.isArray(value) && Array.isArray(readableValue)) {
      doc[key] = removeMissingRows({ readableRows: readableValue, rows: value })
      continue
    }

    if (isJsonObject(value) && isJsonObject(readableValue)) {
      removeMissingValues({ doc: value, readableDoc: readableValue })
    }
  }

  return doc
}

/**
 * Pairs each row with its readable counterpart.
 *
 * - When every row on both sides has a unique `id`, such as array and block rows, rows are paired
 *   by `id`, so rows that read removes or reorders are never compared with the wrong row.
 * - Otherwise, such as rich text nodes where only some nodes have an `id`, or JSON items that
 *   share an `id`, rows are paired by position when read kept every row.
 * - When read changed the number of rows that can't be paired by `id`, the readable rows are
 *   used as is.
 */
const removeMissingRows = ({
  readableRows,
  rows,
}: {
  readableRows: unknown[]
  rows: unknown[]
}): unknown[] => {
  if (hasUniqueRowIDs(rows) && hasUniqueRowIDs(readableRows)) {
    const readableRowsByID = new Map(
      readableRows.map((readableRow) => [readableRow.id, readableRow]),
    )

    return rows.filter((row) => {
      const readableRow = readableRowsByID.get(row.id)

      if (!readableRow) {
        return false
      }

      removeMissingValues({ doc: row, readableDoc: readableRow })

      return true
    })
  }

  if (rows.length !== readableRows.length) {
    return readableRows
  }

  rows.forEach((row, index) => {
    const readableRow = readableRows[index]

    if (isJsonObject(row) && isJsonObject(readableRow)) {
      removeMissingValues({ doc: row, readableDoc: readableRow })
    }
  })

  return rows
}

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

type RowWithID = { id: number | string } & JsonObject

const hasRowID = (value: unknown): value is RowWithID =>
  isJsonObject(value) && (typeof value.id === 'string' || typeof value.id === 'number')

const hasUniqueRowIDs = (rows: unknown[]): rows is RowWithID[] =>
  rows.every(hasRowID) && new Set(rows.map((row) => row.id)).size === rows.length
