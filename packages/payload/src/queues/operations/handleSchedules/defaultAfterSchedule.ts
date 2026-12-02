import type { AfterScheduleFn } from '../../config/types/index.js'

import { type JobStats, jobStatsGlobalSlug } from '../../config/global.js'
import { getCurrentDate } from '../../utilities/getCurrentDate.js'

type JobStatsQueues = NonNullable<
  NonNullable<NonNullable<JobStats['stats']>['scheduledRuns']>['queues']
>

type JobStatsScheduledRuns = JobStatsQueues[string]

/**
 * The last pending stats write of each Payload instance. Every write waits for the previous one,
 * so read-merge-write of the shared `payload-jobs-stats` global never interleaves within a process.
 */
const pendingStatsWrites = new WeakMap<object, Promise<void>>()

/**
 * Records when a schedule was last considered, in the `payload-jobs-stats` global.
 *
 * Queues tick independently (for example one `autoRun` entry per queue), so several ticks can
 * finish at the same moment. The global is re-read right before writing, and writes outside a
 * transaction are serialized, so each tick changes only its own queue's task or workflow and never puts back
 * another queue's older `lastScheduledRun`. Writing the `jobStats` snapshot the tick read at its
 * start would do exactly that, and the other queue's schedule would then run again.
 *
 * The stamps read are merged with the tick's own `jobStats`, keeping the later run of each task or
 * workflow, so a stamp written earlier in the same tick survives a read that hasn't seen it yet
 * (for example from a read replica).
 */
export const defaultAfterSchedule: AfterScheduleFn = async ({ jobStats, queueable, req }) => {
  // A write in the caller's transaction holds the row lock until the caller commits. Waiting on
  // another call's write from inside it could deadlock with that write, so it isn't chained.
  if (req.transactionID) {
    return writeLastScheduledRun({ jobStats, queueable, req })
  }

  const previousWrite = pendingStatsWrites.get(req.payload) ?? Promise.resolve()

  const write = previousWrite.then(() => writeLastScheduledRun({ jobStats, queueable, req }))
  const settledWrite = write.catch(() => undefined)

  pendingStatsWrites.set(req.payload, settledWrite)

  try {
    await write
  } finally {
    if (pendingStatsWrites.get(req.payload) === settledWrite) {
      pendingStatsWrites.delete(req.payload)
    }
  }
}

async function writeLastScheduledRun({
  jobStats: tickJobStats,
  queueable,
  req,
}: Pick<Parameters<AfterScheduleFn>[0], 'jobStats' | 'queueable' | 'req'>): Promise<void> {
  const jobStats: JobStats | null = await req.payload.db.findGlobal({
    slug: jobStatsGlobalSlug,
    req,
  })

  const queues = mergeLatestScheduledRuns(
    jobStats?.stats?.scheduledRuns?.queues,
    tickJobStats?.stats?.scheduledRuns?.queues,
  )

  const queueConfig: JobStatsScheduledRuns = {
    ...queues[queueable.scheduleConfig.queue],
  }
  const lastScheduledRun = getCurrentDate().toISOString()

  if (queueable.taskConfig) {
    queueConfig.tasks = {
      ...queueConfig.tasks,
      [queueable.taskConfig.slug]: { lastScheduledRun },
    }
  } else if (queueable.workflowConfig) {
    queueConfig.workflows = {
      ...queueConfig.workflows,
      [queueable.workflowConfig.slug]: { lastScheduledRun },
    }
  }

  queues[queueable.scheduleConfig.queue] = queueConfig
  rememberScheduledRun({ jobStats: tickJobStats, queueable, queueConfig })

  // Add to payload-jobs-stats global regardless of the status
  if (jobStats) {
    await req.payload.db.updateGlobal({
      slug: jobStatsGlobalSlug,
      data: {
        ...(jobStats || {}),
        stats: {
          ...(jobStats?.stats || {}),
          scheduledRuns: {
            ...(jobStats?.stats?.scheduledRuns || {}),
            queues,
          },
        },
        updatedAt: getCurrentDate().toISOString(),
      } as JobStats,
      req,
      returning: false,
    })
  } else {
    await req.payload.db.createGlobal({
      slug: jobStatsGlobalSlug,
      data: {
        createdAt: getCurrentDate().toISOString(),
        stats: {
          scheduledRuns: {
            queues,
          },
        },
      } as JobStats,
      req,
      returning: false,
    })
  }
}

/**
 * Merges two sets of scheduled-run stamps, keeping the later `lastScheduledRun` of each task and
 * workflow. Stamps only ever move forward, so the later one is always the current one.
 */
function mergeLatestScheduledRuns(
  ...sources: (JobStatsQueues | null | undefined)[]
): JobStatsQueues {
  const merged: JobStatsQueues = {}

  for (const source of sources) {
    for (const [queue, queueConfig] of Object.entries(source ?? {})) {
      const mergedQueue: JobStatsScheduledRuns = { ...queueConfig, ...merged[queue] }

      for (const kind of ['tasks', 'workflows'] as const) {
        const runs: Record<string, { lastScheduledRun: string }> = { ...mergedQueue[kind] }
        const sourceRuns: Record<string, { lastScheduledRun: string }> = { ...queueConfig?.[kind] }

        for (const [slug, run] of Object.entries(sourceRuns)) {
          const current = runs[slug]?.lastScheduledRun

          if (!current || (run?.lastScheduledRun && run.lastScheduledRun > current)) {
            runs[slug] = run
          }
        }

        if (Object.keys(runs).length) {
          mergedQueue[kind] = runs
        }
      }

      merged[queue] = mergedQueue
    }
  }

  return merged
}

/**
 * Keeps the new stamp in the tick's `jobStats`, so the next schedule of the same tick carries it
 * even if its read hasn't seen this write yet.
 */
function rememberScheduledRun({
  jobStats,
  queueable,
  queueConfig,
}: {
  jobStats: JobStats | null
  queueable: Parameters<AfterScheduleFn>[0]['queueable']
  queueConfig: JobStatsScheduledRuns
}): void {
  if (!jobStats) {
    return
  }

  const stats = (jobStats.stats ??= {})
  const scheduledRuns = (stats.scheduledRuns ??= {})

  scheduledRuns.queues = {
    ...scheduledRuns.queues,
    [queueable.scheduleConfig.queue]: queueConfig,
  }
}
