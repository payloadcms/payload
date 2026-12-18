import type { Payload } from '../../../types/index.js'
import type { AfterScheduleFn } from '../../config/types/index.js'

import { type JobStats, jobStatsGlobalSlug } from '../../config/global.js'
import { getCurrentDate } from '../../utilities/getCurrentDate.js'

type JobStatsScheduledRuns = NonNullable<
  NonNullable<NonNullable<JobStats['stats']>['scheduledRuns']>['queues']
>[string]

type QueueMap = NonNullable<NonNullable<NonNullable<JobStats['stats']>['scheduledRuns']>['queues']>

// Fallback serialization per Payload instance when a custom DB adapter does not
// implement atomic `updateJobStatsScheduledRun`.
const pendingWrites = new WeakMap<Payload, Promise<void>>()

export const defaultAfterSchedule: AfterScheduleFn = async ({ jobStats, queueable, req }) => {
  const kind: 'tasks' | 'workflows' | null = queueable.taskConfig
    ? 'tasks'
    : queueable.workflowConfig
      ? 'workflows'
      : null
  const slug = queueable.taskConfig?.slug ?? queueable.workflowConfig?.slug

  if (!kind || !slug) {
    return
  }

  const queue = queueable.scheduleConfig.queue
  const lastScheduledRun = getCurrentDate().toISOString()

  if (req.payload.db.updateJobStatsScheduledRun) {
    await req.payload.db.updateJobStatsScheduledRun({
      slug,
      kind,
      lastScheduledRun,
      queue,
      req,
    })
    return
  }

  const writeStats = async () => {
    const latestStats = (await req.payload.db.findGlobal({
      slug: jobStatsGlobalSlug,
      req,
    })) as JobStats | null

    const baseStats = latestStats ?? jobStats
    const mergedQueues = mergeQueueMaps(
      jobStats?.stats?.scheduledRuns?.queues,
      latestStats?.stats?.scheduledRuns?.queues,
    )

    const existingQueueConfig = mergedQueues[queue] || {}
    const existingKindEntries = existingQueueConfig[kind] || {}
    const existingRun = existingKindEntries[slug]?.lastScheduledRun
    const nextRun = existingRun && existingRun > lastScheduledRun ? existingRun : lastScheduledRun

    const queueConfig: JobStatsScheduledRuns = {
      ...existingQueueConfig,
      [kind]: {
        ...existingKindEntries,
        [slug]: {
          lastScheduledRun: nextRun,
        },
      },
    }

    const nextQueues: QueueMap = {
      ...mergedQueues,
      [queue]: queueConfig,
    }

    // Add to payload-jobs-stats global regardless of the status
    if (baseStats) {
      await req.payload.db.updateGlobal({
        slug: jobStatsGlobalSlug,
        data: {
          ...baseStats,
          stats: {
            ...(baseStats.stats || {}),
            scheduledRuns: {
              ...(baseStats.stats?.scheduledRuns || {}),
              queues: nextQueues,
            },
          },
          updatedAt: lastScheduledRun,
        } as JobStats,
        req,
        returning: false,
      })
    } else {
      await req.payload.db.createGlobal({
        slug: jobStatsGlobalSlug,
        data: {
          createdAt: lastScheduledRun,
          stats: {
            scheduledRuns: {
              queues: nextQueues,
            },
          },
        } as JobStats,
        req,
        returning: false,
      })
    }
  }

  // Bypass in-process serialization when already inside an explicit transaction
  // so transactional callers do not deadlock waiting on an unrelated write.
  if (req.transactionID) {
    await writeStats()
    return
  }

  const previous = pendingWrites.get(req.payload) ?? Promise.resolve()
  const current = previous.catch(() => {}).then(writeStats)
  pendingWrites.set(req.payload, current)
  await current
}

function mergeQueueMaps(a?: QueueMap, b?: QueueMap): QueueMap {
  const result: QueueMap = {}

  for (const source of [a, b]) {
    if (!source) {
      continue
    }
    for (const [queueName, queueConfig] of Object.entries(source)) {
      const target = Object.hasOwn(result, queueName)
        ? result[queueName]!
        : (() => {
            const next: JobStatsScheduledRuns = {}
            Object.defineProperty(result, queueName, {
              configurable: true,
              enumerable: true,
              value: next,
              writable: true,
            })
            return next
          })()
      for (const kind of ['tasks', 'workflows'] as const) {
        const entries = queueConfig?.[kind]
        if (!entries) {
          continue
        }
        const targetEntries = (target[kind] ??= {})
        for (const [entrySlug, entryValue] of Object.entries(entries)) {
          const incoming = entryValue?.lastScheduledRun
          const existing = Object.hasOwn(targetEntries, entrySlug)
            ? targetEntries[entrySlug]?.lastScheduledRun
            : undefined
          if (incoming && (!existing || incoming > existing)) {
            Object.defineProperty(targetEntries, entrySlug, {
              configurable: true,
              enumerable: true,
              value: { lastScheduledRun: incoming },
              writable: true,
            })
          }
        }
      }
    }
  }

  return result
}
