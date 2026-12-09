import type { LibSQLDatabase } from 'drizzle-orm/libsql'

import { and, count, eq, lt, sql } from 'drizzle-orm'

import type { ArrayRowToInsert, RowToInsert } from '../transform/write/types.js'
import type { DrizzleAdapter, DrizzleTransaction } from '../types.js'

import { hasCompanionRelation } from '../utilities/hasCompanionRelation.js'

type RowsByParent = { parentID: unknown; rows: RowToInsert['arrays'] }[]

export const insertArrayAndBlockRows = async ({
  adapter,
  blockRows = false,
  db,
  rowsByParent,
  sqliteAppend = false,
}: {
  adapter: DrizzleAdapter
  blockRows?: boolean
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  rowsByParent: RowsByParent
  sqliteAppend?: boolean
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
    const localeColumn = adapter.rawTables[tableName]!.columns._locale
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
    const rowKeys = sqliteAppend ? [] : items.map(getRowKey)
    const returningInOrder = sqliteAppend || new Set(rowKeys).size !== rowKeys.length
    const table = adapter.tables[tableName]
    const values = items.map(({ hasCustomOrder, row }) => {
      if (!sqliteAppend || hasCustomOrder) {
        return row
      }
      const where = and(
        eq(table._parentID, row._parentID),
        isLocalized ? eq(table._locale, row._locale) : undefined,
      )
      // Each ordered INSERT sees the preceding row, including across D1 batch chunks.
      return {
        ...row,
        _order: sql`(SELECT COALESCE(MAX(${table._order}), 0) + 1 FROM ${table} WHERE ${where})`,
      }
    })
    const inserted = await adapter.insert({
      db,
      returningInOrder,
      tableName,
      values,
    })
    const storageIDsByPosition = returningInOrder
      ? undefined
      : new Map(inserted.map((row) => [getRowKey({ row }), row.id]))
    const locales: Record<string, unknown>[] = []
    const selects: RowToInsert['selects'] = {}
    const nestedRows: RowsByParent = []

    let existingCount: number | undefined
    for (const [index, item] of items.entries()) {
      if (sqliteAppend && item.setAppendIndex) {
        const order = Number(inserted[index]!._order)
        if (!isLocalized && existingCount === undefined) {
          // Nonlocalized reads use array indexes. Older rows may share a stored position.
          const [row] = await (db as LibSQLDatabase)
            .select({ count: count() })
            .from(table)
            .where(
              and(eq(table._parentID, item.row._parentID), lt(table._order, inserted[0]!._order)),
            )
          existingCount = row!.count
        }
        item.setAppendIndex(isLocalized ? order - 1 : existingCount! + index)
      }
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
