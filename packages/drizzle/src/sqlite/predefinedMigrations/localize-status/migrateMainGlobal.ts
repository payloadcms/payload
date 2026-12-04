import type { Payload } from 'payload'

import { sql } from 'drizzle-orm'
import toSnakeCase from 'to-snake-case'

/**
 * Migrates main global document from _status to per-locale status object
 */
export async function migrateMainGlobalStatus({
  db,
  globalSlug,
  locales,
  payload,
  versionsTable,
}: {
  db: any
  globalSlug: string
  locales: string[]
  payload: Payload
  versionsTable: string
}): Promise<void> {
  const globalTable = toSnakeCase(globalSlug)
  const globalLocalesTable = `${globalTable}_locales`

  payload.logger.info({ msg: `Migrating main global locales for: ${globalLocalesTable}` })

  const globalDoc: any = await db.get(sql.raw(`SELECT id, _status FROM "${globalTable}" LIMIT 1`))

  if (!globalDoc) {
    payload.logger.warn({ msg: `No global document found for ${globalSlug}, skipping` })
    return
  }

  const latestVersionRows: any[] = await db.all(
    sql.raw(
      `SELECT l._locale, l.version__status as _status FROM "${versionsTable}" v JOIN "${versionsTable}_locales" l ON l._parent_id = v.id WHERE v.id = (SELECT id FROM "${versionsTable}" ORDER BY created_at DESC LIMIT 1)`,
    ),
  )

  const latestHasPublished = latestVersionRows.some((row) => row._status === 'published')
  const latestStatusByLocale = new Map<string, string>(
    latestVersionRows.map((row) => [row._locale as string, row._status as string]),
  )
  const latestMissingLocale = locales.some((locale) => !latestStatusByLocale.has(locale))
  let publishedStatusByLocale: Map<string, string> | undefined

  if (globalDoc._status === 'published' && (!latestHasPublished || latestMissingLocale)) {
    const latestPublishedRows: any[] = await db.all(
      sql.raw(
        `SELECT l._locale, l.version__status as _status FROM "${versionsTable}" v JOIN "${versionsTable}_locales" l ON l._parent_id = v.id WHERE EXISTS (SELECT 1 FROM "${versionsTable}_locales" l2 WHERE l2._parent_id = v.id AND l2.version__status = 'published') ORDER BY v.created_at DESC`,
      ),
    )

    if (latestPublishedRows.length > 0) {
      publishedStatusByLocale = new Map<string, string>()
      for (const row of latestPublishedRows) {
        if (!publishedStatusByLocale.has(row._locale)) {
          publishedStatusByLocale.set(row._locale, row._status)
        }
      }
    }
  }

  const fallbackStatus = globalDoc._status === 'published' ? 'published' : 'draft'

  for (const locale of locales) {
    const status =
      publishedStatusByLocale?.get(locale) ||
      (publishedStatusByLocale || globalDoc._status !== 'published' || latestHasPublished
        ? latestStatusByLocale.get(locale)
        : undefined) ||
      fallbackStatus

    await db.run(
      sql.raw(
        `UPDATE "${globalLocalesTable}" SET _status = '${status}' WHERE _parent_id = ${globalDoc.id} AND _locale = '${locale}'`,
      ),
    )
  }

  payload.logger.info({ msg: 'Migrated global document' })
}
