import type { SQLChunk } from 'drizzle-orm'

import {
  aliasedTable,
  aliasedTableColumn,
  Column,
  getTableColumns,
  getTableName,
  is,
  SQL,
  sql,
} from 'drizzle-orm'

import type { BaseSQLiteAdapter, GenericTable, Insert } from './types.js'

export const insert: Insert = async function (
  // Here 'this' is not a parameter. See:
  // https://www.typescriptlang.org/docs/handbook/2/classes.html#this-parameters
  this: BaseSQLiteAdapter,
  { db, onConflictDoNothing, onConflictDoUpdate, tableName, values },
): Promise<Record<string, unknown>[]> {
  const table = this.tables[tableName]
  const columns = getTableColumns(table)
  // Reuse inserted values instead of binding wide rows twice on D1.
  // Explicit conflict values and SQL update expressions retain their original behavior.
  const conflictUpdate =
    this.limitedBoundParameters && onConflictDoUpdate && !Array.isArray(values)
      ? {
          ...onConflictDoUpdate,
          set: Object.fromEntries(
            Object.entries(onConflictDoUpdate.set).map(([key, value]) => [
              key,
              value !== undefined && value === values[key] && columns[key] && !is(value, SQL)
                ? sql`excluded.${sql.identifier(columns[key].name)}`
                : value,
            ]),
          ),
        }
      : onConflictDoUpdate

  const shouldAliasTarget = Boolean(
    this.limitedBoundParameters &&
    conflictUpdate &&
    !onConflictDoNothing &&
    getTableName(table).toLowerCase() === 'excluded',
  )

  // Batch insert if limitedBoundParameters: true
  if (this.limitedBoundParameters && Array.isArray(values)) {
    const results: Record<string, unknown>[] = []
    // Drizzle emits a value for every table column per row, not just the keys present on the row —
    // omitted columns fall back to their default / defaultFn, which is also a bound parameter
    const colsPerRow = Math.max(1, Object.keys(columns).length)
    const maxParams = 100
    const maxRowsPerBatch = Math.max(1, Math.floor(maxParams / colsPerRow))

    for (let i = 0; i < values.length; i += maxRowsPerBatch) {
      const batch = values.slice(i, i + maxRowsPerBatch)

      const insertQuery = buildInsertQuery({ db, shouldAliasTarget, table, values: batch })
      const batchResult = onConflictDoNothing
        ? await insertQuery.onConflictDoNothing(onConflictDoNothing).returning()
        : conflictUpdate
          ? await insertQuery.onConflictDoUpdate(conflictUpdate).returning()
          : await insertQuery.returning()

      results.push(...(batchResult as Record<string, unknown>[]))
    }

    return results
  }

  const insertQuery = buildInsertQuery({ db, shouldAliasTarget, table, values })
  const result = onConflictDoNothing
    ? await insertQuery.onConflictDoNothing(onConflictDoNothing).returning()
    : conflictUpdate
      ? await insertQuery.onConflictDoUpdate(conflictUpdate).returning()
      : await insertQuery.returning()

  // See https://github.com/payloadcms/payload/pull/11831#discussion_r2010431908
  return result as Record<string, unknown>[]
}

const buildInsertQuery = ({
  db,
  shouldAliasTarget,
  table,
  values,
}: {
  shouldAliasTarget: boolean
  table: GenericTable
} & Pick<Parameters<Insert>[0], 'db' | 'values'>) => {
  const query = db.insert(table).values(values)

  if (shouldAliasTarget) {
    // Drizzle has no INSERT target-alias API. Rewrite only table/column SQL chunks,
    // preserving bound values, SQL expressions, and Drizzle's returning-row decoders.
    const getSQL = query.getSQL.bind(query)

    query.getSQL = () => {
      const statement = getSQL()

      statement.queryChunks = statement.queryChunks.map((chunk) =>
        chunk === table
          ? sql`${table} as ${sql.identifier('target')}`
          : aliasTargetReferences({ chunk, table }),
      )

      return statement
    }
  }

  return query
}

const aliasTargetReferences = ({
  chunk,
  table,
}: {
  chunk: SQLChunk
  table: GenericTable
}): SQLChunk => {
  if (chunk === table) {
    return aliasedTable(table, 'target')
  }

  if (is(chunk, Column) && chunk.table === table) {
    return aliasedTableColumn(chunk, 'target')
  }

  if (Array.isArray(chunk)) {
    return chunk.map((chunk) => aliasTargetReferences({ chunk, table }))
  }

  if (is(chunk, SQL)) {
    const queryChunks = chunk.queryChunks.map((chunk) => aliasTargetReferences({ chunk, table }))

    return Object.assign(new SQL(queryChunks), chunk, { queryChunks })
  }

  if (is(chunk, SQL.Aliased)) {
    const sql = aliasTargetReferences({ chunk: chunk.sql, table }) as SQL

    return Object.assign(new SQL.Aliased(sql, chunk.fieldAlias), chunk, { sql })
  }

  return chunk
}
