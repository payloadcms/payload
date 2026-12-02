import type { Payload } from 'payload'

import toSnakeCase from 'to-snake-case'

/**
 * Migrates main collection documents from _status to per-locale status object
 */
export async function migrateMainCollectionStatus({
  collectionSlug,
  db,
  locales,
  payload,
  sql,
  versionsTable,
}: {
  collectionSlug: string
  db: any
  locales: string[]
  payload: Payload
  sql: any
  versionsTable: string
}): Promise<void> {
  const mainTable = toSnakeCase(collectionSlug)
  const mainLocalesTable = `${mainTable}_locales`

  payload.logger.info({ msg: `Migrating main collection locales for: ${mainLocalesTable}` })

  // Get all documents
  const documents = await db.execute({
    drizzle: db.drizzle,
    sql: sql`
      SELECT DISTINCT id, _status
      FROM ${sql.identifier(mainTable)}
    `,
  })

  for (const doc of documents.rows) {
    const latestVersionResult = await db.execute({
      drizzle: db.drizzle,
      sql: sql`
        SELECT l._locale, l.version__status as _status
        FROM ${sql.identifier(versionsTable)} v
        JOIN ${sql.raw(`${versionsTable}_locales`)} l ON l._parent_id = v.id
        WHERE v.parent_id = ${doc.id}
        AND v.id = (
          SELECT id
          FROM ${sql.identifier(versionsTable)}
          WHERE parent_id = ${doc.id}
          ORDER BY created_at DESC
          LIMIT 1
        )
      `,
    })

    const latestHasPublished = latestVersionResult.rows.some(
      (row: any) => row._status === 'published',
    )
    let sourceRows = latestVersionResult.rows

    if (doc._status === 'published' && !latestHasPublished) {
      const latestPublishedResult = await db.execute({
        drizzle: db.drizzle,
        sql: sql`
          SELECT l._locale, l.version__status as _status
          FROM ${sql.identifier(versionsTable)} v
          JOIN ${sql.raw(`${versionsTable}_locales`)} l ON l._parent_id = v.id
          WHERE v.parent_id = ${doc.id}
          AND v.id = (
            SELECT v2.id
            FROM ${sql.identifier(versionsTable)} v2
            JOIN ${sql.raw(`${versionsTable}_locales`)} l2 ON l2._parent_id = v2.id
            WHERE v2.parent_id = ${doc.id}
            AND l2.version__status = 'published'
            ORDER BY v2.created_at DESC
            LIMIT 1
          )
        `,
      })

      if (latestPublishedResult.rows.length > 0) {
        sourceRows = latestPublishedResult.rows
      }
    }

    const statusByLocale = new Map<string, string>(
      sourceRows.map((row: any) => [row._locale as string, row._status as string]),
    )
    const fallbackStatus = doc._status === 'published' ? 'published' : 'draft'

    for (const locale of locales) {
      const status = statusByLocale.get(locale) || fallbackStatus

      // Update the main collection's locales table with this status
      await db.execute({
        drizzle: db.drizzle,
        sql: sql`
          UPDATE ${sql.identifier(mainLocalesTable)}
          SET _status = ${status}
          WHERE _parent_id = ${doc.id}
          AND _locale = ${locale}
        `,
      })
    }
  }

  payload.logger.info({ msg: `Migrated ${documents.rows.length} collection documents` })
}
