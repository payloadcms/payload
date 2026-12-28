import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { UpdateJobStatsScheduledRun } from 'payload'

import { sql } from 'drizzle-orm'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from '../types.js'

import { getTransaction } from '../utilities/getTransaction.js'

const JOB_STATS_COLLECTION_SLUG = 'payload-jobs-stats'

export const updateJobStatsScheduledRun: UpdateJobStatsScheduledRun =
  async function updateJobStatsScheduledRun(
    this: DrizzleAdapter,
    { slug, kind, lastScheduledRun, queue, req },
  ) {
    const tableName = this.tableNameMap.get(toSnakeCase(JOB_STATS_COLLECTION_SLUG))
    const table = tableName ? this.tables[tableName] : undefined

    if (!table) {
      return
    }

    const db = (await getTransaction(this, req)) as LibSQLDatabase

    await db
      .insert(table)
      .values({
        slug,
        createdAt: lastScheduledRun,
        kind,
        lastScheduledRun,
        queue,
        updatedAt: lastScheduledRun,
      })
      .onConflictDoUpdate({
        set: {
          lastScheduledRun: sql`CASE WHEN ${table.lastScheduledRun} > ${lastScheduledRun} THEN ${table.lastScheduledRun} ELSE ${lastScheduledRun} END`,
          updatedAt: lastScheduledRun,
        },
        target: [table.queue, table.kind, table.slug],
      })
  }
