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
  const latestStatusByLocale = new Map<string, string>(
    latestVersionResult.rows.map((row: any) => [row._locale as string, row._status as string]),
  )
  const latestMissingLocale = locales.some((locale) => !latestStatusByLocale.has(locale))
  let publishedStatusByLocale: Map<string, string> | undefined

  if (globalStatus === 'published' && (!latestHasPublished || latestMissingLocale)) {
    const latestPublishedResult = await db.execute({
      drizzle: db.drizzle,
      sql: sql`
        SELECT l._locale, l.version__status as _status
        FROM ${sql.identifier(versionsTable)} v
        JOIN ${sql.raw(`${versionsTable}_locales`)} l ON l._parent_id = v.id
        WHERE EXISTS (
          SELECT 1
          FROM ${sql.raw(`${versionsTable}_locales`)} l2
          WHERE l2._parent_id = v.id
          AND l2.version__status = 'published'
        )
        ORDER BY v.created_at DESC
      `,
    })

    if (latestPublishedResult.rows.length > 0) {
      publishedStatusByLocale = new Map<string, string>()
      for (const row of latestPublishedResult.rows as Array<{
        _locale: string
        _status: string
      }>) {
        if (!publishedStatusByLocale.has(row._locale)) {
          publishedStatusByLocale.set(row._locale, row._status)
        }
      }
    }
  }

  const fallbackStatus = globalStatus === 'published' ? 'published' : 'draft'

  for (const locale of locales) {
    const status =
      publishedStatusByLocale?.get(locale) ||
      (publishedStatusByLocale || globalStatus !== 'published' || latestHasPublished
        ? latestStatusByLocale.get(locale)
        : undefined) ||
      fallbackStatus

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
