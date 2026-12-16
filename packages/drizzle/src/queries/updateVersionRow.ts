import type { TypeWithID, Where } from 'payload'

import { and, sql } from 'drizzle-orm'

import type { DrizzleAdapter, DrizzleTransaction } from '../types.js'
import type { Args } from '../upsertRow/types.js'

import { upsertRow } from '../upsertRow/index.js'
import { shouldUseOptimizedUpsertRow } from '../upsertRow/shouldUseOptimizedUpsertRow.js'
import { buildQuery } from './buildQuery.js'
import { selectDistinct } from './selectDistinct.js'

type VersionArgs = {
  locale?: string
  where?: Where
} & Omit<Extract<Args, { operation: 'update' }>, 'operation' | 'updateOnlyWhere' | 'where'>

export async function updateVersionRow<T extends TypeWithID>({
  db,
  locale,
  where: whereArg,
  ...args
}: VersionArgs) {
  if (args.id != null) {
    return upsertRow<T>({ ...args, db, operation: 'update' })
  }
  if (!whereArg) {
    return null
  }

  const { adapter, data, fields, tableName } = args
  const { joins, where } = buildQuery({ adapter, fields, locale, tableName, where: whereArg })
  const table = adapter.tables[tableName]

  const write = (connection: DrizzleAdapter['drizzle'] | DrizzleTransaction) => {
    // Keep selection inside UPDATE, including predicates that need joined tables.
    const candidate = selectDistinct({
      adapter,
      db: connection,
      forceRun: true,
      joins,
      query: ({ query }) => query.limit(1),
      selectFields: { id: table.id },
      tableName,
      where,
    })

    return upsertRow<T>({
      ...args,
      db: connection,
      operation: 'update',
      updateOnlyWhere: and(sql`${table.id} = (${candidate})`, joins.length ? undefined : where),
    })
  }

  // D1 cannot open interactive transactions. Only allow single-table changes there.
  if ('binding' in adapter && shouldUseOptimizedUpsertRow({ data, fields })) {
    return write(db)
  }

  // Roll back failed companion writes, using a savepoint inside a request transaction.
  // The driver infers a concrete schema while DrizzleTransaction uses the shared schema.
  return db.transaction((tx) => write(tx as DrizzleTransaction))
}
