import type { PgSchema } from 'drizzle-orm/pg-core'
import type { FlattenedField, Payload, PayloadRequest } from 'payload'

import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'

import type { BasePostgresAdapter, PostgresDB } from '../../types.js'
import type { DocsToResave, PathsToQuery } from './types.js'

import { fetchAndResave } from './fetchAndResave/index.js'

type Args = {
  adapter: BasePostgresAdapter
  collectionSlug?: string
  db: PostgresDB
  debug: boolean
  fields: FlattenedField[]
  globalSlug?: string
  isVersions: boolean
  pathsToQuery: PathsToQuery
  payload: Payload
  req?: Partial<PayloadRequest>
  tableName: string
}

const pgDialect = new PgDialect()

export const migrateRelationships = async ({
  adapter,
  collectionSlug,
  db,
  debug,
  fields,
  globalSlug,
  isVersions,
  pathsToQuery,
  payload,
  req,
  tableName,
}: Args) => {
  if (pathsToQuery.size === 0) {
    return
  }

  let offset = 0

  let paginationResult

  const schemaName = (adapter.pgSchema as PgSchema).schemaName ?? 'public'

  const relationshipsTable = sql`${sql.identifier(schemaName)}.${sql.identifier(`${tableName}${adapter.relationshipsSuffix}`)}`

  const where = sql.join(
    Array.from(pathsToQuery).map((path) => sql`${relationshipsTable}."path" LIKE ${path}`),
    sql` OR `,
  )

  while (typeof paginationResult === 'undefined' || paginationResult.rows.length > 0) {
    paginationResult = await db.execute(
      sql`SELECT DISTINCT parent_id FROM ${relationshipsTable} WHERE ${where} ORDER BY parent_id LIMIT 500 OFFSET ${offset * 500}`,
    )

    if (paginationResult.rows.length === 0) {
      return
    }

    offset += 1

    // Parent IDs can be user-chosen text, so they are bound as parameters
    const parentIDs = sql.join(
      paginationResult.rows.map((row) => sql`${row.parent_id}`),
      sql`, `,
    )

    const statement = sql`SELECT * FROM ${relationshipsTable} WHERE (${where}) AND parent_id IN (${parentIDs})`

    if (debug) {
      const { params, sql: statementSQL } = pgDialect.sqlToQuery(statement)

      payload.logger.info('FINDING ROWS TO MIGRATE')
      payload.logger.info({ msg: statementSQL, params })
    }

    const result = await db.execute(statement)

    const docsToResave: DocsToResave = {}

    result.rows.forEach((row) => {
      const parentID = row.parent_id

      if (typeof parentID === 'string' || typeof parentID === 'number') {
        if (!docsToResave[parentID]) {
          docsToResave[parentID] = []
        }
        docsToResave[parentID].push(row)
      }
    })

    await fetchAndResave({
      adapter,
      collectionSlug,
      db,
      debug,
      docsToResave,
      fields,
      globalSlug,
      isVersions,
      payload,
      req,
      tableName,
    })
  }

  const deleteStatement = sql`DELETE FROM ${relationshipsTable} WHERE ${where}`
  if (debug) {
    const { params, sql: statementSQL } = pgDialect.sqlToQuery(deleteStatement)

    payload.logger.info('DELETING ROWS')
    payload.logger.info({ msg: statementSQL, params })
  }
  await db.execute(deleteStatement)
}
