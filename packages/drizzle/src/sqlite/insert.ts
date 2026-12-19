import type { SQLiteTable } from 'drizzle-orm/sqlite-core'

import { getTableColumns, getTableName, is, SQL, sql } from 'drizzle-orm'

import type { BaseSQLiteAdapter, Insert } from './types.js'

export const insert: Insert = async function (
  // Here 'this' is not a parameter. See:
  // https://www.typescriptlang.org/docs/handbook/2/classes.html#this-parameters
  this: BaseSQLiteAdapter,
  { db, onConflictDoNothing, onConflictDoUpdate, returningInOrder, tableName, values },
): Promise<Record<string, unknown>[]> {
  const table: SQLiteTable = this.tables[tableName]

  if (this.limitedBoundParameters && onConflictDoUpdate && !Array.isArray(values)) {
    return upsertD1Row({ db, onConflictDoUpdate, table, values })
  }

  const insertRows = (rows: typeof values) => {
    const query = db.insert(table).values(rows)
    if (onConflictDoNothing) {
      return query.onConflictDoNothing(onConflictDoNothing).returning()
    }
    return onConflictDoUpdate
      ? query.onConflictDoUpdate(onConflictDoUpdate).returning()
      : query.returning()
  }

  if (!Array.isArray(values) || (!returningInOrder && !this.limitedBoundParameters)) {
    return insertRows(values)
  }

  if (values.length === 0) {
    return []
  }

  // D1 allows 100 bind parameters. Drizzle can bind a default for every omitted column.
  const columnsPerRow = Math.max(1, Object.keys(getTableColumns(table)).length)
  const rowsPerStatement = returningInOrder ? 1 : Math.max(1, Math.floor(100 / columnsPerRow))
  if (values.length <= rowsPerStatement) {
    return insertRows(values)
  }

  const first = insertRows(values.slice(0, rowsPerStatement))
  const statements: [typeof first, ...(typeof first)[]] = [first]
  for (let offset = rowsPerStatement; offset < values.length; offset += rowsPerStatement) {
    statements.push(insertRows(values.slice(offset, offset + rowsPerStatement)))
  }

  // A database batch rolls back every chunk on conflict. An active transaction already does so.
  if (typeof db.batch === 'function') {
    return (await db.batch(statements)).flat()
  }
  const inserted = []
  for (const statement of statements) {
    inserted.push(...(await statement))
  }
  return inserted
}

// D1 counts each binding toward its 100-parameter limit, even when the update repeats the insert.
function upsertD1Row({
  db,
  onConflictDoUpdate,
  table,
  values,
}: {
  db: Parameters<Insert>[0]['db']
  onConflictDoUpdate: NonNullable<Parameters<Insert>[0]['onConflictDoUpdate']>
  table: SQLiteTable
  values: Record<string, unknown>
}) {
  const columns = getTableColumns(table)
  const set = { ...onConflictDoUpdate.set }
  const row = { ...values }
  const bindings: SQL[] = []
  // A table named "excluded" hides SQLite's incoming row. Share its values through a
  // one-row CTE with a unique name so it can't shadow a table in a caller's subquery.
  const incoming = getTableName(table).toLowerCase() === 'excluded' ? crypto.randomUUID() : null

  for (const [key, value] of Object.entries(set)) {
    const column = columns[key]

    if (!column || value === undefined || value !== values[key] || is(value, SQL)) {
      continue
    }

    const name = sql.identifier(column.name)

    if (incoming) {
      bindings.push(sql`${sql.param(value, column)} as ${name}`)
      row[key] = sql`(select ${name} from ${sql.identifier(incoming)})`
      set[key] = row[key]
    } else {
      set[key] = sql`excluded.${name}`
    }
  }

  const query =
    incoming && bindings.length
      ? db.with(db.$with(incoming, {}).as(sql`select ${sql.join(bindings, sql`, `)}`))
      : db

  return query
    .insert(table)
    .values(row)
    .onConflictDoUpdate({ ...onConflictDoUpdate, set })
    .returning()
}
