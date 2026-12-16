import type { FlattenedField, Where } from 'payload'

import type { DrizzleAdapter, DrizzleTransaction } from '../types.js'

import { buildQuery } from './buildQuery.js'
import { selectDistinct } from './selectDistinct.js'

export async function getVersionToUpdate({
  id,
  adapter,
  db,
  fields,
  locale,
  tableName,
  where: whereArg,
}: {
  adapter: DrizzleAdapter
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  fields: FlattenedField[]
  id?: number | string
  locale?: string
  tableName: string
  where?: Where
}) {
  if (id != null) {
    return { id }
  }

  if (!whereArg) {
    return null
  }

  // upsertRow inserts when it receives no ID. A version update must only target an existing row.
  const { joins, selectFields, where } = buildQuery({
    adapter,
    fields,
    locale,
    tableName,
    where: whereArg,
  })
  const [match] = await selectDistinct({
    adapter,
    db,
    forceRun: true,
    joins,
    query: ({ query }) => query.limit(1),
    selectFields,
    tableName,
    where,
  })

  if (!match) {
    return null
  }

  // Recheck the predicate on write unless it references joined tables, as in updateOne.
  return { id: match.id, where: joins.length ? undefined : where }
}
