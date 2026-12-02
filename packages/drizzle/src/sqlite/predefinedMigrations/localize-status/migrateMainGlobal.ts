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
  let sourceRows = latestVersionRows

  if (globalDoc._status === 'published' && !latestHasPublished) {
    const latestPublishedRows: any[] = await db.all(
      sql.raw(
        `SELECT l._locale, l.version__status as _status FROM "${versionsTable}" v JOIN "${versionsTable}_locales" l ON l._parent_id = v.id WHERE v.id = (SELECT v2.id FROM "${versionsTable}" v2 JOIN "${versionsTable}_locales" l2 ON l2._parent_id = v2.id WHERE l2.version__status = 'published' ORDER BY v2.created_at DESC LIMIT 1)`,
      ),
    )

    if (latestPublishedRows.length > 0) {
      sourceRows = latestPublishedRows
    }
  }

  const statusByLocale = new Map<string, string>(
    sourceRows.map((row) => [row._locale as string, row._status as string]),
  )
  const fallbackStatus = globalDoc._status === 'published' ? 'published' : 'draft'

  for (const locale of locales) {
    const status = statusByLocale.get(locale) || fallbackStatus

    await db.run(
      sql.raw(
        `UPDATE "${globalLocalesTable}" SET _status = '${status}' WHERE _parent_id = ${globalDoc.id} AND _locale = '${locale}'`,
      ),
    )
  }

  payload.logger.info({ msg: 'Migrated global document' })
}
