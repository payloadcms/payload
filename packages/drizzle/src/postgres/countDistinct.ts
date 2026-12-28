import type { PgTableWithColumns } from 'drizzle-orm/pg-core'

import { count, sql } from 'drizzle-orm'

import type { BasePostgresAdapter, CountDistinct } from './types.js'

export const countDistinct: CountDistinct = async function countDistinct(
  this: BasePostgresAdapter,
  { column, db, joins, locale, tableName, where },
) {
  // A join only forces us to deduplicate base rows when it can match more than one joined row per
  // base row — array/block rows, hasMany values, or a locale-aware join when querying every locale
  // (`locale: 'all'`). Those row-multiplying joins are flagged with `fansOut`; locale-aware joins
  // are the exception, since they only fan out for `locale: 'all'` and are otherwise pinned to a
  // single locale.
  const canMultiplyRows =
    joins.length > 0 && (locale === 'all' || joins.some((join) => join.fansOut))

  // `findDistinct` passes the column whose distinct values are counted. The GROUP BY path treats a
  // NULL value as its own group, but `COUNT(DISTINCT column)` drops NULLs — so when a column is
  // selected alongside joins, keep grouping to preserve a NULL value in the total.
  const mustGroupForDistinctColumn = joins.length > 0 && Boolean(column)

  // Otherwise no join can duplicate a base row, so every matching row is counted exactly once: a
  // plain COUNT(*) (or COUNT(DISTINCT column) for the no-join case) is correct and far cheaper than
  // the GROUP BY below.
  if (!canMultiplyRows && !mustGroupForDistinctColumn) {
    let query = db
      .select({
        count: column ? count(sql`DISTINCT ${column}`) : count(),
      })
      .from(this.tables[tableName])
      .where(where)
      .$dynamic()

    joins.forEach(({ type, condition, table }) => {
      query = query[type ?? 'leftJoin'](table as PgTableWithColumns<any>, condition)
    })

    const countResult = await query

    return Number(countResult?.[0]?.count ?? 0)
  }

  let query = db
    .select({
      count: sql`COUNT(1) OVER()`,
    })
    .from(this.tables[tableName])
    .where(where)
    .groupBy(column || this.tables[tableName].id)
    .limit(1)
    .$dynamic()

  joins.forEach(({ type, condition, table }) => {
    query = query[type ?? 'leftJoin'](table as PgTableWithColumns<any>, condition)
  })

  // When a join can duplicate rows, we need to count each individual ID only once.
  // COUNT(*) doesn't work for this well in this case, as it also counts joined tables.
  // SELECT (COUNT DISTINCT id) has a very slow performance on large tables.
  // Instead, COUNT (GROUP BY id) can be used which is still slower than COUNT(*) but acceptable.
  const countResult = await query

  return Number(countResult?.[0]?.count ?? 0)
}
