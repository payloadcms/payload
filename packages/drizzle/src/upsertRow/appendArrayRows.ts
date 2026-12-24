import { count, eq, max, sql } from 'drizzle-orm'

import type { RowToInsert } from '../transform/write/types.js'
import type { DrizzleAdapter, DrizzleTransaction, PostgresDB } from '../types.js'

import { insertArrayAndBlockRows } from './insertArrayAndBlockRows.js'

export async function appendArrayRows({
  adapter,
  appends,
  db,
  parentID,
  parentTableName,
}: {
  adapter: DrizzleAdapter
  appends: RowToInsert['arraysToPush']
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  parentID: unknown
  parentTableName: string
}): Promise<void> {
  if (!Object.keys(appends).length) {
    return
  }
  const rows = Object.fromEntries(
    Object.entries(appends).map(([table, append]) => [table, append.rows]),
  )
  const rowsByParent = [{ parentID, rows }]
  if (adapter.name === 'postgres') {
    const parent = adapter.tables[parentTableName]
    await (db as PostgresDB).transaction(async (tx) => {
      // Serialize appends to this document before reading its last position.
      await tx
        .select({ id: parent.id })
        .from(parent)
        .where(eq(parent.id, parentID))
        .for('no key update')
      for (const [tableName, items] of Object.entries(rows)) {
        const table = adapter.tables[tableName]
        const localeColumn = adapter.rawTables[tableName]!.columns._locale
        const localized = localeColumn && 'locale' in localeColumn && localeColumn.locale
        const query = tx
          .select({
            lastOrder: max(table._order),
            length: count(),
            locale: localized ? table._locale : sql`NULL`,
          })
          .from(table)
          .where(eq(table._parentID, parentID))
        const groups = await (localized ? query.groupBy(table._locale) : query)
        const positions = new Map(
          groups.map(({ lastOrder, length, locale }) => [
            locale,
            { lastOrder: Number(lastOrder), length },
          ]),
        )
        for (const item of items) {
          const locale = localized ? item.row._locale : null
          const position = positions.get(locale) ?? { lastOrder: 0, length: 0 }
          if (!item.hasCustomOrder) {
            item.row._order = position.lastOrder + 1
          }
          position.lastOrder = Math.max(position.lastOrder, Number(item.row._order))
          item.setAppendIndex?.(localized ? Number(item.row._order) - 1 : position.length)
          position.length++
          positions.set(locale, position)
        }
      }
      await insertArrayAndBlockRows({ adapter, db: tx, rowsByParent })
    })
  } else {
    await insertArrayAndBlockRows({ adapter, db, rowsByParent, sqliteAppend: true })
  }
}
