import type { ArrayRowToInsert, RowToInsert } from '../transform/write/types.js'
import type { DrizzleAdapter, DrizzleTransaction } from '../types.js'

import { hasCompanionRelation } from '../utilities/hasCompanionRelation.js'

type RowsByParent = { parentID: unknown; rows: RowToInsert['arrays'] }[]

export const insertArrayAndBlockRows = async ({
  adapter,
  blockRows = false,
  db,
  rowsByParent,
}: {
  adapter: DrizzleAdapter
  blockRows?: boolean
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  rowsByParent: RowsByParent
}): Promise<void> => {
  const multipleParents = rowsByParent.some(({ parentID }) => parentID !== rowsByParent[0].parentID)
  const rowsByTable: Record<string, ArrayRowToInsert[]> = {}
  for (const { parentID, rows } of rowsByParent) {
    for (const [tableName, items] of Object.entries(rows)) {
      for (const item of items) {
        item.row._parentID = parentID
        const tableRows = (rowsByTable[tableName] ??= [])
        tableRows.push(item)
      }
    }
  }

  for (const [tableName, items] of Object.entries(rowsByTable)) {
    const localeColumn = adapter.rawTables[tableName].columns._locale
    const isLocalized = localeColumn && 'locale' in localeColumn && localeColumn.locale
    // RETURNING can reorder a batch. Match by position unless a configured field repeats it.
    // Only nested batches have multiple parents, whose storage IDs came from RETURNING.
    const getRowKey = ({ row }: { row: Record<string, unknown> }) =>
      JSON.stringify([
        multipleParents ? row._parentID : null,
        blockRows ? row._path : null,
        isLocalized ? row._locale : null,
        row._order,
      ])
    const rowKeys = items.map(getRowKey)
    const returningInOrder = new Set(rowKeys).size !== rowKeys.length
    const inserted = await adapter.insert({
      db,
      returningInOrder,
      tableName,
      values: items.map(({ row }) => row),
    })
    const storageIDsByPosition = returningInOrder
      ? undefined
      : new Map(inserted.map((row) => [getRowKey({ row }), row.id]))
    const locales: Record<string, unknown>[] = []
    const selects: RowToInsert['selects'] = {}
    const nestedRows: RowsByParent = []

    for (const [index, item] of items.entries()) {
      const parentID = storageIDsByPosition
        ? storageIDsByPosition.get(rowKeys[index]!)
        : inserted[index]?.id
      if (parentID === undefined) {
        throw new Error(`Could not match an inserted row in ${tableName} to its storage ID.`)
      }
      for (const [locale, data] of Object.entries(item.locales)) {
        locales.push({ ...data, _locale: locale, _parentID: parentID })
      }
      for (const [selectTable, values] of Object.entries(item.selects)) {
        for (const value of values) {
          const selectRows = (selects[selectTable] ??= [])
          selectRows.push({ ...value, parent: parentID })
        }
      }
      if (Object.keys(item.arrays).length) {
        nestedRows.push({ parentID, rows: item.arrays })
      }
    }

    if (locales.length && hasCompanionRelation({ adapter, relation: '_locales', tableName })) {
      await adapter.insert({
        db,
        tableName: `${tableName}${adapter.localesSuffix}`,
        values: locales,
      })
    }
    for (const [selectTable, values] of Object.entries(selects)) {
      await adapter.insert({ db, tableName: selectTable, values })
    }
    if (nestedRows.length) {
      await insertArrayAndBlockRows({ adapter, db, rowsByParent: nestedRows })
    }
  }
}
