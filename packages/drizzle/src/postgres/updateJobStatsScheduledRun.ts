import type { SQL } from 'drizzle-orm'
import type { UpdateJobStatsScheduledRunArgs } from 'payload'

import { sql } from 'drizzle-orm'
import { jobStatsGlobalSlug } from 'payload'
import toSnakeCase from 'to-snake-case'

import type { BasePostgresAdapter } from './types.js'

import { upsertRow } from '../upsertRow/index.js'
import { getPrimaryDb } from '../utilities/getPrimaryDb.js'
import { getTransaction } from '../utilities/getTransaction.js'
import { markWrite } from '../utilities/readAfterWrite.js'

const INIT_LOCK_KEY = 'payload-jobs-stats:init'

function jsonbObjectOrEmpty(expr: SQL): SQL {
  return sql`CASE WHEN jsonb_typeof(${expr}) = 'object' THEN ${expr} ELSE '{}'::jsonb END`
}

/**
 * Atomically merges a single `lastScheduledRun` timestamp into `payload_jobs_stats.stats`
 * using PostgreSQL `jsonb` merge (`||`) and `GREATEST`, preventing lost updates across
 * concurrent queues, processes, and servers.
 */
export async function updateJobStatsScheduledRun(
  this: BasePostgresAdapter,
  { slug, kind, lastScheduledRun, queue, req }: UpdateJobStatsScheduledRunArgs,
): Promise<void> {
  const tableName = this.tableNameMap.get(toSnakeCase(jobStatsGlobalSlug))
  const table = this.tables[tableName]

  if (!table) {
    return
  }

  const transactionID = await req?.transactionID
  const hasActiveTransaction = Boolean(transactionID && this.sessions[transactionID]?.db)
  const db = getPrimaryDb(this, await getTransaction(this, req)) as BasePostgresAdapter['drizzle']

  const runAtomicUpdate = async (targetDb: typeof db): Promise<boolean> => {
    const rootObj = jsonbObjectOrEmpty(sql`${table.stats}`)
    const scheduledRunsObj = jsonbObjectOrEmpty(sql`${rootObj}->'scheduledRuns'`)
    const queuesObj = jsonbObjectOrEmpty(sql`${scheduledRunsObj}->'queues'`)
    const queueObj = jsonbObjectOrEmpty(sql`${queuesObj}->${queue}::text`)
    const kindObj = jsonbObjectOrEmpty(sql`${queueObj}->${kind}::text`)
    const existingLeaf = sql`${kindObj}->${slug}::text->>'lastScheduledRun'`
    const nextStats = sql`
      ${rootObj} || jsonb_build_object(
        'scheduledRuns',
        ${scheduledRunsObj} || jsonb_build_object(
          'queues',
          ${queuesObj} || jsonb_build_object(
            ${queue}::text,
            ${queueObj} || jsonb_build_object(
              ${kind}::text,
              ${kindObj} || jsonb_build_object(
                ${slug}::text,
                jsonb_build_object(
                  'lastScheduledRun',
                  to_jsonb(GREATEST(COALESCE(${existingLeaf}, ''), ${lastScheduledRun}::text))
                )
              )
            )
          )
        )
      )
    `

    const updated = await targetDb
      .update(table)
      .set({
        stats: nextStats,
        updatedAt: lastScheduledRun,
      })
      .where(sql`${table.id} = (SELECT ${table.id} FROM ${table} ORDER BY ${table.id} ASC LIMIT 1)`)
      .returning({ id: table.id })

    if (updated.length > 0) {
      markWrite(this)
      return true
    }

    return false
  }

  // Fast path: row already exists (99.99%+ of calls)
  if (await runAtomicUpdate(db)) {
    return
  }

  const initialData = {
    createdAt: lastScheduledRun,
    stats: {
      scheduledRuns: {
        queues: {
          [queue]: {
            [kind]: {
              [slug]: {
                lastScheduledRun,
              },
            },
          },
        },
      },
    },
    updatedAt: lastScheduledRun,
  }

  // Cold-start path: serialize first-row creation with a transaction-scoped advisory lock
  // so concurrent processes never insert duplicate global rows.
  if (hasActiveTransaction) {
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${INIT_LOCK_KEY}))`)
    if (await runAtomicUpdate(db)) {
      return
    }
    await this.createGlobal({
      slug: jobStatsGlobalSlug,
      data: initialData,
      req,
      returning: false,
    })
    return
  }

  const globalConfig = this.payload.globals.config.find(
    (config) => config.slug === jobStatsGlobalSlug,
  )

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${INIT_LOCK_KEY}))`)
    if (await runAtomicUpdate(tx)) {
      return
    }
    if (globalConfig) {
      await upsertRow({
        adapter: this,
        data: initialData,
        db: tx,
        fields: globalConfig.flattenedFields,
        globalSlug: jobStatsGlobalSlug,
        ignoreResult: true,
        operation: 'create',
        req,
        tableName,
      })
    }
  })
}
