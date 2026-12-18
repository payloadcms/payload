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

// Serialize cold-start row creation per adapter instance to avoid unnecessary
// SQLITE_BUSY contention within the same process, while a single atomic
// INSERT ... SELECT ... WHERE NOT EXISTS statement below prevents duplicate rows
// across separate SQLite connections and remains compatible with Cloudflare D1.
const pendingInits = new WeakMap<object, Promise<void>>()

/**
 * Atomically merges a single `lastScheduledRun` timestamp into `payload_jobs_stats.stats`
 * using SQLite `json_patch` (RFC 7396 recursive merge) and exact-key `json_each` lookup,
 * preserving sibling queues and retaining any newer existing timestamp even when queue or
 * task names contain quotes or dots.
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

  const runAtomicUpdate = async (targetDb: LibSQLDatabase): Promise<boolean> => {
    const existingLeaf = sql`(
      SELECT json_extract(s.value, '$.lastScheduledRun')
      FROM json_each(
        CASE
          WHEN json_type(${table.stats}) = 'object'
            AND json_type(json_extract(${table.stats}, '$.scheduledRuns.queues')) = 'object'
            THEN json_extract(${table.stats}, '$.scheduledRuns.queues')
          ELSE '{}'
        END
      ) AS q
      JOIN json_each(CASE WHEN json_type(q.value) = 'object' THEN q.value ELSE '{}' END) AS k
        ON k.key = ${kind}
      JOIN json_each(CASE WHEN json_type(k.value) = 'object' THEN k.value ELSE '{}' END) AS s
        ON s.key = ${slug}
      WHERE q.key = ${queue}
      LIMIT 1
    )`

    const nextTimestamp = sql`
      CASE
        WHEN COALESCE(${existingLeaf}, '') > ${lastScheduledRun}
          THEN ${existingLeaf}
        ELSE ${lastScheduledRun}
      END
    `

    const nextStats = sql`
      json_patch(
        CASE WHEN json_type(${table.stats}) = 'object' THEN ${table.stats} ELSE '{}' END,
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

    const updated = await targetDb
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

  const initOrUpdate = async () => {
    if (hasActiveTransaction) {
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

    const initialStatsJSON = JSON.stringify(initialData.stats)
    const statsCol = sql.identifier(table.stats.name)
    const createdAtCol = sql.identifier(table.createdAt.name)
    const updatedAtCol = sql.identifier(table.updatedAt.name)

    // Avoid db.transaction() here: Cloudflare D1 rejects explicit BEGIN/COMMIT
    // statements through Worker bindings. A single INSERT ... SELECT ... WHERE NOT EXISTS
    // executes atomically in both SQLite/libSQL and D1 without creating duplicate rows.
    if (typeof table.id?.defaultFn === 'function') {
      const idCol = sql.identifier(table.id.name)
      await db.run(sql`
        INSERT INTO ${table} (${idCol}, ${statsCol}, ${createdAtCol}, ${updatedAtCol})
        SELECT ${table.id.defaultFn()}, ${initialStatsJSON}, ${lastScheduledRun}, ${lastScheduledRun}
        WHERE NOT EXISTS (SELECT 1 FROM ${table})
      `)
    } else {
      await db.run(sql`
        INSERT INTO ${table} (${statsCol}, ${createdAtCol}, ${updatedAtCol})
        SELECT ${initialStatsJSON}, ${lastScheduledRun}, ${lastScheduledRun}
        WHERE NOT EXISTS (SELECT 1 FROM ${table})
      `)
    }

    // Re-run atomic update in case another connection inserted the initial row first
    // with a different queue/slug.
    if (!(await runAtomicUpdate(db))) {
      markWrite(adapter)
    }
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
