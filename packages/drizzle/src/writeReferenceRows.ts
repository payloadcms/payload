import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { BaseDatabaseAdapter } from 'payload'

import { getTableColumns, inArray, sql } from 'drizzle-orm'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter, GenericTable } from './types.js'

import { getPrimaryDb } from './utilities/getPrimaryDb.js'
import { getTransaction } from './utilities/getTransaction.js'
import { markWrite } from './utilities/readAfterWrite.js'

export const writeReferenceRows: NonNullable<BaseDatabaseAdapter['writeReferenceRows']> =
  async function (this: DrizzleAdapter, { collection, deleteKeys, req, rows }) {
    const db = getPrimaryDb(this, await getTransaction(this, req)) as LibSQLDatabase
    const table = this.tables[this.tableNameMap.get(toSnakeCase(collection))]
    const columns = getTableColumns<GenericTable>(table)
    const maxParameters = this.limitedBoundParameters ? 100 : 32766
    const batchSize = Math.min(
      1000,
      Math.max(1, Math.floor(maxParameters / Object.keys(columns).length)),
    )

    // Replace occurrence data from the inserted row. Let the adapter's generated primary key stand.
    const set = Object.fromEntries(
      Object.entries(columns)
        .filter(([key]) => key !== 'id' && key !== 'edgeKey')
        .map(([key, column]) => [key, sql`excluded.${sql.identifier(column.name)}`]),
    )
    markWrite(this)
    for (let i = 0; i < rows.length; i += batchSize) {
      await db
        .insert(table)
        .values(rows.slice(i, i + batchSize))
        .onConflictDoUpdate({ set, target: table.edgeKey })
    }
    const deleteBatchSize = Math.min(maxParameters, 1000)
    for (let i = 0; i < deleteKeys.length; i += deleteBatchSize) {
      await db.delete(table).where(inArray(table.edgeKey, deleteKeys.slice(i, i + deleteBatchSize)))
    }
  }
