import type { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { UpdateJobStatsScheduledRunArgs } from 'payload'

import { sql } from 'drizzle-orm'
import { jobStatsGlobalSlug } from 'payload'
import toSnakeCase from 'to-snake-case'

import type { DrizzleAdapter } from '../types.js'
import type { BaseSQLiteAdapter } from './types.js'

import { getPrimaryDb } from '../utilities/getPrimaryDb.js'
import { getTransaction } from '../utilities/getTransaction.js'
import { markWrite } from '../utilities/readAfterWrite.js'

// Serialize cold-start row creation per adapter instance so concurrent first-tick
// calls never insert duplicate rows into `payload_jobs_stats`.
const pendingInits = new WeakMap<object, Promise<void>>()

function escapeJsonPathSegment(segment: string): string {
  return `"${segment.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * Atomically merges a single `lastScheduledRun` timestamp into `payload_jobs_stats.stats`
 * using SQLite `json_patch` (RFC 7396 recursive merge), preserving sibling queues and
 * retaining any newer existing timestamp.
 */
export async function updateJobStatsScheduledRun(
  this: BaseSQLiteAdapter,
  { slug, kind, lastScheduledRun, queue, req }: UpdateJobStatsScheduledRunArgs,
): Promise<void> {
  const tableName = this.tableNameMap.get(toSnakeCase(jobStatsGlobalSlug))
  const table = this.tables[tableName]

  if (!table) {
    return
  }

  const adapter = this as unknown as DrizzleAdapter
  const transactionID = await req?.transactionID
  const hasActiveTransaction = Boolean(transactionID && adapter.sessions[transactionID]?.db)
  const db = getPrimaryDb(adapter, await getTransaction(adapter, req)) as LibSQLDatabase
  const jsonPath = `$.scheduledRuns.queues.${escapeJsonPathSegment(queue)}.${kind}.${escapeJsonPathSegment(slug)}.lastScheduledRun`

  const runAtomicUpdate = async (): Promise<boolean> => {
    const nextTimestamp = sql`
      CASE
        WHEN COALESCE(json_extract(${table.stats}, ${jsonPath}), '') > ${lastScheduledRun}
          THEN json_extract(${table.stats}, ${jsonPath})
        ELSE ${lastScheduledRun}
      END
    `

    const nextStats = sql`
      json_patch(
        COALESCE(${table.stats}, '{}'),
        json_object(
          'scheduledRuns',
          json_object(
            'queues',
            json_object(
              ${queue},
              json_object(
                ${kind},
                json_object(
                  ${slug},
                  json_object('lastScheduledRun', ${nextTimestamp})
                )
              )
            )
          )
        )
      )
    `

    const updated = await db
      .update(table)
      .set({
        stats: nextStats,
        updatedAt: lastScheduledRun,
      })
      .where(sql`${table.id} = (SELECT ${table.id} FROM ${table} ORDER BY ${table.id} ASC LIMIT 1)`)
      .returning({ id: table.id })

    if (updated.length > 0) {
      markWrite(adapter)
      return true
    }

    return false
  }

  // Fast path: row already exists
  if (await runAtomicUpdate()) {
    return
  }

  const initOrUpdate = async () => {
    if (await runAtomicUpdate()) {
      return
    }

    await this.createGlobal({
      slug: jobStatsGlobalSlug,
      data: {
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
      },
      req,
      returning: false,
    })
  }

  if (hasActiveTransaction) {
    await initOrUpdate()
    return
  }

  const previous = pendingInits.get(this) ?? Promise.resolve()
  const current = previous.catch(() => {}).then(initOrUpdate)
  pendingInits.set(this, current)
  await current
}
