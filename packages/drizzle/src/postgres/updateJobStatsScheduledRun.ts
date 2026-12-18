import type { UpdateJobStatsScheduledRun } from 'payload'

import { sql } from 'drizzle-orm'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter, PostgresDB } from '../types.js'

import { getPrimaryDb } from '../utilities/getPrimaryDb.js'
import { getTransaction } from '../utilities/getTransaction.js'
import { markWrite } from '../utilities/readAfterWrite.js'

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

    const db = getPrimaryDb(this, await getTransaction(this, req)) as PostgresDB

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
          lastScheduledRun: sql`GREATEST(${table.lastScheduledRun}, ${lastScheduledRun})`,
          updatedAt: lastScheduledRun,
        },
        target: [table.queue, table.kind, table.slug],
      })

    markWrite(this)
  }
