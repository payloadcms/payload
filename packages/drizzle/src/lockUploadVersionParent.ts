import type { BaseDatabaseAdapter } from 'payload'

import { sql } from 'drizzle-orm'
import { APIError, NotFound } from 'payload'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from './types.js'

import { beginTransaction } from './transactions/beginTransaction.js'

export const lockUploadVersionParent: NonNullable<BaseDatabaseAdapter['lockUploadVersionParent']> =
  async function (this: DrizzleAdapter, { id, collection, req }) {
    const existingID = await req.transactionID
    const started = existingID === undefined
    try {
      if (started) {
        // SQLite normally runs without a request transaction. Start one only for this save.
        const transactionID = await beginTransaction.call(this)
        if (transactionID == null) {
          return undefined
        }
        req.transactionID = transactionID
      }
      const transaction = this.sessions[(await req.transactionID)!]
      if (!transaction) {
        throw new APIError(req.t('general:documentOutOfDate'), 409)
      }
      const db = transaction.db as DrizzleAdapter['drizzle']
      const table = this.tables[this.tableNameMap.get(toSnakeCase(collection))!]
      // Updating the same row serializes both saves. PostgreSQL also detects stale snapshots
      // at REPEATABLE READ; a SELECT FOR UPDATE alone would leave the row's revision unchanged.
      const updated = await this.execute({
        db,
        sql: sql`UPDATE ${table} SET ${sql.identifier(table.id.name)} = ${table.id} WHERE ${table.id} = ${id} RETURNING ${table.id}`,
      })
      if (!updated.rows.length) {
        throw new NotFound(req.t)
      }
    } catch (error) {
      const cause = error instanceof Error && error.cause ? error.cause : error
      if (
        (typeof cause === 'object' &&
          cause &&
          'code' in cause &&
          ['40001', '40P01', '55P03', 'SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT'].includes(
            String(cause.code),
          )) ||
        (cause instanceof Error && /SQLITE_BUSY|database is locked/.test(cause.message))
      ) {
        throw new APIError(req.t('general:documentOutOfDate'), 409)
      }
      throw error
    }
    return started
  }
