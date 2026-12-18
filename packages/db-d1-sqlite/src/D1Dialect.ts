import type { SQL } from 'drizzle-orm'

import { SQLiteAsyncDialect } from 'drizzle-orm/sqlite-core'

const maxParameters = 100

export class D1Dialect extends SQLiteAsyncDialect {
  override sqlToQuery(statement: SQL, invokeSource?: 'indexes') {
    const query = super.sqlToQuery(statement, invokeSource)
    if (query.params.length <= maxParameters || !/^(?:insert|update)\b/i.test(query.sql)) {
      return query
    }

    // An upsert often binds the same values in VALUES and SET. Reuse numbered
    // parameters after Drizzle has encoded each value through its column.
    const positions = new Map<unknown, number>()
    const indices = query.params.map((value) => {
      if (!positions.has(value)) {
        positions.set(value, positions.size)
      }
      return positions.get(value)!
    })
    const params = [...positions.keys()]
    const packed = params.length > maxParameters
    if (packed) {
      // A wide update plus its predicate can exceed the limit even without
      // duplicates. Bind the overflow as JSON so the write stays atomic.
      const overflow = params.slice(maxParameters - 1)
      if (
        !overflow.every(
          (value) => value === null || typeof value === 'string' || Number.isFinite(value),
        )
      ) {
        return query
      }
      params.splice(maxParameters - 1, overflow.length, JSON.stringify(overflow))
    }

    // Render placeholders through Drizzle so question marks in SQL literals,
    // identifiers and comments are never interpreted as parameters.
    const dialect = new SQLiteAsyncDialect()
    dialect.escapeParam = (index) => {
      const position = indices[index]! + 1
      return packed && position >= maxParameters
        ? `json_extract(?${maxParameters}, '$[${position - maxParameters}]')`
        : `?${position}`
    }
    return { params, sql: dialect.sqlToQuery(statement, invokeSource).sql }
  }
}
