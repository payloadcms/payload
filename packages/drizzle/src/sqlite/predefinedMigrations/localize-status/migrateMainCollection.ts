import type { Payload } from 'payload'

import { sql } from 'drizzle-orm'
import toSnakeCase from 'to-snake-case'

/**
 * Migrates main collection documents from _status to per-locale status object
 */
export async function migrateMainCollectionStatus({
  collectionSlug,
  db,
  locales,
  payload,
  versionsTable,
}: {
  collectionSlug: string
  db: any
  locales: string[]
  payload: Payload
  versionsTable: string
}): Promise<void> {
  const mainTable = toSnakeCase(collectionSlug)
  const mainLocalesTable = `${mainTable}_locales`

  payload.logger.info({ msg: `Migrating main collection locales for: ${mainLocalesTable}` })

  const documents: any[] = await db.all(sql`SELECT DISTINCT id FROM ${sql.identifier(mainTable)}`)

  // Document IDs can be user-chosen text, so every stored value is bound as a parameter
  for (const doc of documents) {
    for (const locale of locales) {
      const latestVersionRows: any[] = await db.all(
        sql`SELECT l.version__status as _status FROM ${sql.identifier(versionsTable)} v JOIN ${sql.identifier(`${versionsTable}_locales`)} l ON l._parent_id = v.id WHERE v.parent_id = ${doc.id} AND l._locale = ${locale} ORDER BY v.created_at DESC LIMIT 1`,
      )

      const status = latestVersionRows[0]?._status || 'draft'

      await db.run(
        sql`UPDATE ${sql.identifier(mainLocalesTable)} SET _status = ${status} WHERE _parent_id = ${doc.id} AND _locale = ${locale}`,
      )
    }
  }

  payload.logger.info({ msg: `Migrated ${documents.length} collection documents` })
}
