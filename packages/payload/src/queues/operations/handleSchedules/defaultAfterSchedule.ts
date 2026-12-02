import type { AfterScheduleFn } from '../../config/types/index.js'

import { type JobStats, jobStatsGlobalSlug } from '../../config/global.js'
import { getCurrentDate } from '../../utilities/getCurrentDate.js'

type JobStatsScheduledRuns = NonNullable<
  NonNullable<NonNullable<JobStats['stats']>['scheduledRuns']>['queues']
>[string]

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
 */
export const defaultAfterSchedule: AfterScheduleFn = async ({ queueable, req }) => {
  // A write in the caller's transaction holds the row lock until the caller commits. Waiting on
  // another call's write from inside it could deadlock with that write, so it isn't chained.
  if (req.transactionID) {
    return writeLastScheduledRun({ queueable, req })
  }

  const previousWrite = pendingStatsWrites.get(req.payload) ?? Promise.resolve()

  const write = previousWrite.then(() => writeLastScheduledRun({ queueable, req }))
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
  queueable,
  req,
}: Pick<Parameters<AfterScheduleFn>[0], 'queueable' | 'req'>): Promise<void> {
  const jobStats: JobStats | null = await req.payload.db.findGlobal({
    slug: jobStatsGlobalSlug,
    req,
  })

  const existingQueuesConfig =
    jobStats?.stats?.scheduledRuns?.queues?.[queueable.scheduleConfig.queue] || {}

  const queueConfig: JobStatsScheduledRuns = {
    ...existingQueuesConfig,
  }
  if (queueable.taskConfig) {
    queueConfig.tasks = {
      ...queueConfig.tasks,
      [queueable.taskConfig.slug]: {
        lastScheduledRun: getCurrentDate().toISOString(),
      },
    }
  } else if (queueable.workflowConfig) {
    queueConfig.workflows = {
      ...queueConfig.workflows,
      [queueable.workflowConfig.slug]: {
        lastScheduledRun: getCurrentDate().toISOString(),
      },
    }
  }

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
            queues: {
              ...(jobStats?.stats?.scheduledRuns?.queues || {}),
              [queueable.scheduleConfig.queue]: queueConfig,
            },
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
            queues: {
              [queueable.scheduleConfig.queue]: queueConfig,
            },
          },
        },
      } as JobStats,
      req,
      returning: false,
    })
  }
}
