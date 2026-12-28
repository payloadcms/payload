import type { CollectionConfig } from '../../collections/config/types.js'
import type { TaskSlug } from './types/taskTypes.js'
import type { WorkflowSlug } from './types/workflowTypes.js'

export const jobStatsCollectionSlug = 'payload-jobs-stats'

export type JobStatsRow = {
  id?: number | string
  kind: 'tasks' | 'workflows'
  lastScheduledRun: Date | string
  queue: string
  slug: string
}

/**
 * Aggregated schedule statistics shape passed to `beforeSchedule` and `afterSchedule` hooks.
 * Reconstructed from per-(queue, kind, slug) rows in the `payload-jobs-stats` collection.
 */
export type JobStats = {
  stats?: {
    scheduledRuns?: {
      queues?: {
        [queueSlug: string]: {
          tasks?: {
            [taskSlug: TaskSlug]: {
              lastScheduledRun: string
            }
          }
          workflows?: {
            [workflowSlug: WorkflowSlug]: {
              lastScheduledRun: string
            }
          }
        }
      }
    }
  }
}

/**
 * Builds the `JobStats` structure from rows in the `payload-jobs-stats` collection.
 * Uses `Object.defineProperty` so queue or slug names like `__proto__` cannot pollute prototypes.
 */
export function buildJobStatsFromRows(rows: JobStatsRow[]): JobStats {
  const queues: NonNullable<
    NonNullable<NonNullable<JobStats['stats']>['scheduledRuns']>['queues']
  > = {}

  for (const row of rows) {
    if (!row?.queue || !row?.kind || !row?.slug || !row?.lastScheduledRun) {
      continue
    }

    const lastScheduledRun =
      row.lastScheduledRun instanceof Date
        ? row.lastScheduledRun.toISOString()
        : row.lastScheduledRun

    let queueEntry = Object.hasOwn(queues, row.queue) ? queues[row.queue] : undefined
    if (!queueEntry) {
      queueEntry = {}
      Object.defineProperty(queues, row.queue, {
        configurable: true,
        enumerable: true,
        value: queueEntry,
        writable: true,
      })
    }

    const kindEntries = (queueEntry[row.kind] ??= {})
    const existing = Object.hasOwn(kindEntries, row.slug)
      ? kindEntries[row.slug]?.lastScheduledRun
      : undefined
    if (!existing || lastScheduledRun > existing) {
      Object.defineProperty(kindEntries, row.slug, {
        configurable: true,
        enumerable: true,
        value: { lastScheduledRun },
        writable: true,
      })
    }
  }

  if (Object.keys(queues).length === 0) {
    return {}
  }

  return {
    stats: {
      scheduledRuns: {
        queues,
      },
    },
  }
}

/**
 * Internal collection config for normalized per-(queue, kind, slug) job schedule statistics.
 */
export const getJobStatsCollection: () => CollectionConfig = () => {
  return {
    slug: jobStatsCollectionSlug,
    access: {
      create: () => false,
      delete: () => false,
      read: () => false,
      update: () => false,
    },
    admin: {
      group: 'System',
      hidden: true,
    },
    authorship: false,
    fields: [
      {
        name: 'queue',
        type: 'text',
        index: true,
        required: true,
      },
      {
        name: 'kind',
        type: 'select',
        options: ['tasks', 'workflows'],
        required: true,
      },
      {
        name: 'slug',
        type: 'text',
        required: true,
      },
      {
        name: 'lastScheduledRun',
        type: 'date',
        required: true,
      },
    ],
    indexes: [
      {
        fields: ['queue', 'kind', 'slug'],
        unique: true,
      },
    ],
    lockDocuments: false,
    timestamps: true,
    versions: false,
  }
}
