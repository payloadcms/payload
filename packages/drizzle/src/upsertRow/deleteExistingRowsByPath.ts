import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'

import type { ArrayAppends } from '../transform/write/types.js'
import type { DrizzleAdapter, DrizzleTransaction, GenericColumn } from '../types.js'

type Args = {
  adapter: DrizzleAdapter
  appends?: ArrayAppends
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  isRestoringVersion?: boolean
  localeColumnName?: string
  parentColumnName?: string
  parentID: unknown
  pathColumnName?: string
  /**
   * Paths beginning with any of these prefixes are deleted, on top of the exact paths collected
   * from `rows`. Used to clear rows left at array indexes the incoming data no longer occupies.
   */
  pathPrefixesToDelete?: Set<string>
  rows: Record<string, unknown>[]
  tableName: string
}

/**
 * `_` and `%` are `LIKE` wildcards, and both are legal characters in a Payload field name, so they
 * have to be escaped to keep a prefix from matching sibling paths.
 */
const escapeLikePattern = (value: string): string => value.replace(/[\\%_]/g, '\\$&')

/** A replacement can share a child table and path with an append in a different locale. */
export function excludeAppendedArrayPaths({
  appends,
  localeColumn,
  pathColumn,
}: {
  appends?: ArrayAppends
  localeColumn?: GenericColumn
  pathColumn: GenericColumn
}) {
  if (!appends || !Object.keys(appends).length) {
    return undefined
  }
  const protectedPaths = Object.values(appends).map(({ locales, path }) =>
    and(
      sql`${pathColumn} like ${`${escapeLikePattern(path)}%`} escape '\\'`,
      locales.length && localeColumn ? inArray(localeColumn, locales) : undefined,
    ),
  )
  return sql`NOT COALESCE(${or(...protectedPaths)}, false)`
}

export const deleteExistingRowsByPath = async ({
  adapter,
  appends,
  db,
  isRestoringVersion,
  localeColumnName = '_locale',
  parentColumnName = '_parentID',
  parentID,
  pathColumnName = '_path',
  pathPrefixesToDelete,
  rows,
  tableName,
}: Args): Promise<void> => {
  const table = adapter.tables[tableName]

  // `_texts` / `_numbers` tables only exist when the schema has a hasMany text/number field
  if (!table) {
    return
  }

  const parent = eq(table[parentColumnName], parentID)
  if (isRestoringVersion) {
    // A version is a complete snapshot. Even paths with no remaining values must be cleared.
    await adapter.deleteWhere({ db, tableName, where: parent })
    return
  }

  const pathsByLocale = new Map<string | undefined, Set<string>>()

  const appendedArrays = Object.values(appends ?? {})
  rows.forEach((row) => {
    const path = row[pathColumnName]
    const localeData = row[localeColumnName]
    if (typeof path === 'string') {
      // Appended child rows are new. Their path can already exist in a different locale.
      if (
        appendedArrays.some(
          (append) =>
            path.startsWith(append.path) &&
            (!append.locales.length ||
              (typeof localeData === 'string' && append.locales.includes(localeData))),
        )
      ) {
        return
      }
      const locale = typeof localeData === 'string' ? localeData : undefined
      const paths = pathsByLocale.get(locale) ?? new Set<string>()

      paths.add(path)
      pathsByLocale.set(locale, paths)
    }
  })

  if (pathPrefixesToDelete && pathPrefixesToDelete.size > 0) {
    const prefixConstraints = Array.from(
      pathPrefixesToDelete,
      (prefix) => sql`${table[pathColumnName]} like ${`${escapeLikePattern(prefix)}%`} escape '\\'`,
    )

    await adapter.deleteWhere({
      db,
      tableName,
      where: and(
        parent,
        or(...prefixConstraints),
        excludeAppendedArrayPaths({
          appends,
          localeColumn: table[localeColumnName],
          pathColumn: table[pathColumnName],
        }),
      )!,
    })
  }

  // Keep each locale's paths together. Combining locales with OR can exceed D1's parameter limit.
  const localeColumn = table[localeColumnName]
  for (const [locale, paths] of pathsByLocale) {
    const constraints = [parent, adapter.operators.in(table[pathColumnName], Array.from(paths))]

    if (locale !== undefined) {
      constraints.push(eq(localeColumn, locale))
    } else if (localeColumn) {
      constraints.push(isNull(localeColumn))
    }

    await adapter.deleteWhere({
      db,
      tableName,
      where: and(...constraints)!,
    })
  }
}
