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

  const documents: any[] = await db.all(sql.raw(`SELECT DISTINCT id, _status FROM "${mainTable}"`))

  for (const doc of documents) {
    const latestVersionRows: any[] = await db.all(
      sql.raw(
        `SELECT l._locale, l.version__status as _status FROM "${versionsTable}" v JOIN "${versionsTable}_locales" l ON l._parent_id = v.id WHERE v.parent_id = ${doc.id} AND v.id = (SELECT id FROM "${versionsTable}" WHERE parent_id = ${doc.id} ORDER BY created_at DESC LIMIT 1)`,
      ),
    )

    const latestHasPublished = latestVersionRows.some((row) => row._status === 'published')
    let sourceRows = latestVersionRows

    if (doc._status === 'published' && !latestHasPublished) {
      const latestPublishedRows: any[] = await db.all(
        sql.raw(
          `SELECT l._locale, l.version__status as _status FROM "${versionsTable}" v JOIN "${versionsTable}_locales" l ON l._parent_id = v.id WHERE v.parent_id = ${doc.id} AND v.id = (SELECT v2.id FROM "${versionsTable}" v2 JOIN "${versionsTable}_locales" l2 ON l2._parent_id = v2.id WHERE v2.parent_id = ${doc.id} AND l2.version__status = 'published' ORDER BY v2.created_at DESC LIMIT 1)`,
        ),
      )

      if (latestPublishedRows.length > 0) {
        sourceRows = latestPublishedRows
      }
    }

    const statusByLocale = new Map<string, string>(
      sourceRows.map((row) => [row._locale as string, row._status as string]),
    )
    const fallbackStatus = doc._status === 'published' ? 'published' : 'draft'

    for (const locale of locales) {
      const status = statusByLocale.get(locale) || fallbackStatus

      await db.run(
        sql.raw(
          `UPDATE "${mainLocalesTable}" SET _status = '${status}' WHERE _parent_id = ${doc.id} AND _locale = '${locale}'`,
        ),
      )
    }
  }

  payload.logger.info({ msg: `Migrated ${documents.length} collection documents` })
}
