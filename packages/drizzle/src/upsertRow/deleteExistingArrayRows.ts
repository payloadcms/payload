import { and, eq, notInArray } from 'drizzle-orm'

import type { DrizzleAdapter, DrizzleTransaction } from '../types.js'

type Args = {
  adapter: DrizzleAdapter
  db: DrizzleAdapter['drizzle'] | DrizzleTransaction
  parentID: unknown
  preserveLocales?: string[]
  tableName: string
}

export const deleteExistingArrayRows = async ({
  adapter,
  db,
  parentID,
  preserveLocales,
  tableName,
}: Args): Promise<void> => {
  const table = adapter.tables[tableName]

  const whereConstraints = [eq(table._parentID, parentID)]

  if (preserveLocales?.length) {
    whereConstraints.push(notInArray(table._locale, preserveLocales))
  }

  await adapter.deleteWhere({
    db,
    tableName,
    where: and(...whereConstraints),
  })
}
