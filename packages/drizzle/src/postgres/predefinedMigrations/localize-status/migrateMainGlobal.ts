import type { Payload } from 'payload'

import toSnakeCase from 'to-snake-case'

/**
 * Migrates main global document from _status to per-locale status object
 */
export async function migrateMainGlobalStatus({
  db,
  globalSlug,
  locales,
  payload,
  sql,
  versionsTable,
}: {
  db: any
  globalSlug: string
  locales: string[]
  payload: Payload
  sql: any
  versionsTable: string
}): Promise<void> {
  const globalTable = toSnakeCase(globalSlug)
  const globalLocalesTable = `${globalTable}_locales`

  payload.logger.info({ msg: `Migrating main global locales for: ${globalLocalesTable}` })

  // Get the global document ID from the globals table
  const globalDoc = await db.execute({
    drizzle: db.drizzle,
    sql: sql`
      SELECT id, _status FROM ${sql.identifier(globalTable)} LIMIT 1
    `,
  })

  if (globalDoc.rows.length === 0) {
    payload.logger.warn({ msg: `No global document found for ${globalSlug}, skipping` })
    return
  }

  const globalId = globalDoc.rows[0].id
  const globalStatus = globalDoc.rows[0]._status

  const latestVersionResult = await db.execute({
    drizzle: db.drizzle,
    sql: sql`
      SELECT l._locale, l.version__status as _status
      FROM ${sql.identifier(versionsTable)} v
      JOIN ${sql.raw(`${versionsTable}_locales`)} l ON l._parent_id = v.id
      WHERE v.id = (
        SELECT id
        FROM ${sql.identifier(versionsTable)}
        ORDER BY created_at DESC
        LIMIT 1
      )
    `,
  })

  const latestHasPublished = latestVersionResult.rows.some(
    (row: any) => row._status === 'published',
  )
  let sourceRows = latestVersionResult.rows

  if (globalStatus === 'published' && !latestHasPublished) {
    const latestPublishedResult = await db.execute({
      drizzle: db.drizzle,
      sql: sql`
        SELECT l._locale, l.version__status as _status
        FROM ${sql.identifier(versionsTable)} v
        JOIN ${sql.raw(`${versionsTable}_locales`)} l ON l._parent_id = v.id
        WHERE v.id = (
          SELECT v2.id
          FROM ${sql.identifier(versionsTable)} v2
          JOIN ${sql.raw(`${versionsTable}_locales`)} l2 ON l2._parent_id = v2.id
          WHERE l2.version__status = 'published'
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
  const fallbackStatus = globalStatus === 'published' ? 'published' : 'draft'

  for (const locale of locales) {
    const status = statusByLocale.get(locale) || fallbackStatus

    // Update the global's locales table with this status
    await db.execute({
      drizzle: db.drizzle,
      sql: sql`
        UPDATE ${sql.identifier(globalLocalesTable)}
        SET _status = ${status}
        WHERE _parent_id = ${globalId}
        AND _locale = ${locale}
      `,
    })
  }

  payload.logger.info({ msg: 'Migrated global document' })
}
