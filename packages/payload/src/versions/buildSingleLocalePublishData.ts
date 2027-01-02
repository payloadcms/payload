import type { Field } from '../fields/config/types.js'
import type { SanitizedConfig } from '../index.js'
import type { JsonObject } from '../types/index.js'

import { mergeLocalizedData } from '../utilities/mergeLocalizedData.js'

type Args = {
  config: SanitizedConfig
  /**
   * The current main doc fetched with `locale: 'all'`.
   * For collections, pass the result of `payload.db.findOne`.
   * For globals, pass the result of `payload.db.findGlobal`.
   */
  currentDoc: JsonObject | null
  fields: Field[]
  /**
   * The locale being saved (e.g. 'en').
   */
  locale: string
  /**
   * The full locale-keyed result from `beforeChange` — used as the version data.
   */
  result: JsonObject
  shouldPreserveOtherLocales?: boolean
}

/**
 * Builds the data object to write to the main collection/global doc when saving
 * a single locale. The version row uses `result` as-is (all locales intact); the
 * main doc retains other locales from the current main doc. Ordinary publications
 * only retain previously published locales to avoid exposing stale draft data.
 *
 * Returns the merged object (with `_status` set), ready for the DB write.
 */
export function buildLocalizedPublishData({
  config,
  currentDoc,
  fields,
  locale,
  result,
  shouldPreserveOtherLocales = false,
}: Args): JsonObject {
  const currentDocStatus =
    currentDoc?._status && typeof currentDoc._status === 'object'
      ? (currentDoc._status as Record<string, unknown>)
      : {}

  const resultStatus =
    result._status && typeof result._status === 'object' && !Array.isArray(result._status)
      ? (result._status as Record<string, unknown>)
      : {}
  const localeStatus = resultStatus[locale] ?? currentDocStatus[locale] ?? 'draft'

  // Ordinary publications discard stale drafts left by create. A branch merge
  // keeps other translations as stored on main, never taking them from the version.
  const localesToPreserve =
    localeStatus === 'published' && !shouldPreserveOtherLocales
      ? Object.keys(currentDocStatus).filter((code) => currentDocStatus[code] === 'published')
      : undefined

  const merged = mergeLocalizedData({
    configBlockReferences: config.blocks,
    dataWithLocales: result,
    docWithLocales: currentDoc ?? {},
    fields,
    localesToPreserve,
    localesToUpdate: [locale],
  })

  // Retain other locales' statuses and apply the saved locale's requested status.
  const mergedStatus: Record<string, unknown> = { ...currentDocStatus }
  mergedStatus[locale] = localeStatus
  merged._status = mergedStatus

  return merged
}
