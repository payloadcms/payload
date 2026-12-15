import type { Column, SQL } from 'drizzle-orm'

import { sql } from 'drizzle-orm'
import { QueryError } from 'payload'

import type { DrizzleAdapter } from '../types.js'

import { getPostgresJSONPath } from '../postgres/createJSONQuery/index.js'

type Args = {
  adapter: DrizzleAdapter
  column: Column | SQL
  pathSegments: string[]
  value: string
}

export function buildJSONStringEquals({ adapter, column, pathSegments, value }: Args): SQL {
  if (adapter.name === 'postgres') {
    const path = `${getPostgresJSONPath({ pathSegments })} ? (@ == $value)`

    return sql`jsonb_path_exists(${column}, ${path}::jsonpath, jsonb_build_object('value', ${value}::text))`
  }

  if (!adapter.convertPathToJSONTraversal) {
    throw new QueryError([{ path: pathSegments.join('.') }])
  }

  const jsonTraversal = adapter.convertPathToJSONTraversal(pathSegments, { asText: false })
  const textTraversal = adapter.convertPathToJSONTraversal(pathSegments)

  return sql`(json_type(${column}${sql.raw(jsonTraversal)}) = 'text' AND ${column}${sql.raw(textTraversal)} = ${value})`
}
