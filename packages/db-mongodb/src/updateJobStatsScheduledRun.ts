import type { UpdateJobStatsScheduledRun } from 'payload'

import { jobStatsGlobalSlug } from 'payload'

import type { MongooseAdapter } from './index.js'

import { getGlobal } from './utilities/getEntity.js'
import { getSession } from './utilities/getSession.js'

function isSafeDotPathSegment(segment: string): boolean {
  return segment.length > 0 && !segment.includes('.') && !segment.startsWith('$')
}

/**
 * Atomically updates a single `lastScheduledRun` leaf in the `payload-jobs-stats` global
 * using MongoDB `$max` + `upsert: true`, preserving sibling queues across concurrent
 * processes and never regressing a newer timestamp.
 */
export const updateJobStatsScheduledRun: UpdateJobStatsScheduledRun =
  async function updateJobStatsScheduledRun(
    this: MongooseAdapter,
    { slug, kind, lastScheduledRun, queue, req },
  ) {
    const { Model } = getGlobal({ adapter: this, globalSlug: jobStatsGlobalSlug })
    const session = await getSession(this, req)
    const nowDate = new Date(lastScheduledRun)

    if (isSafeDotPathSegment(queue) && isSafeDotPathSegment(slug)) {
      const leafPath = `stats.scheduledRuns.queues.${queue}.${kind}.${slug}.lastScheduledRun`

      await Model.updateOne(
        { globalType: jobStatsGlobalSlug },
        {
          $max: {
            [leafPath]: lastScheduledRun,
          },
          $set: {
            updatedAt: nowDate,
          },
          $setOnInsert: {
            createdAt: nowDate,
            globalType: jobStatsGlobalSlug,
          },
        },
        {
          session,
          timestamps: false,
          upsert: true,
        },
      )
      return
    }

    // Fallback for queue/slug names containing '.' or leading '$':
    // use MongoDB 5+ aggregation pipeline with $setField/$getField.
    const existingStats = { $ifNull: ['$stats', {}] }
    const existingScheduledRuns = { $ifNull: ['$stats.scheduledRuns', {}] }
    const existingQueues = { $ifNull: ['$stats.scheduledRuns.queues', {}] }
    const existingQueue = {
      $ifNull: [{ $getField: { field: { $literal: queue }, input: existingQueues } }, {}],
    }
    const existingKindMap = {
      $ifNull: [{ $getField: { field: { $literal: kind }, input: existingQueue } }, {}],
    }
    const existingEntry = {
      $ifNull: [{ $getField: { field: { $literal: slug }, input: existingKindMap } }, {}],
    }
    const existingTimestamp = {
      $ifNull: [{ $getField: { field: 'lastScheduledRun', input: existingEntry } }, ''],
    }
    const nextTimestamp = {
      $cond: [
        { $gt: [existingTimestamp, { $literal: lastScheduledRun }] },
        existingTimestamp,
        { $literal: lastScheduledRun },
      ],
    }

    const nextKindMap = {
      $setField: {
        field: { $literal: slug },
        input: existingKindMap,
        value: { lastScheduledRun: nextTimestamp },
      },
    }
    const nextQueue = {
      $setField: {
        field: { $literal: kind },
        input: existingQueue,
        value: nextKindMap,
      },
    }
    const nextQueues = {
      $setField: {
        field: { $literal: queue },
        input: existingQueues,
        value: nextQueue,
      },
    }
    const nextScheduledRuns = {
      $setField: {
        field: 'queues',
        input: existingScheduledRuns,
        value: nextQueues,
      },
    }
    const nextStats = {
      $setField: {
        field: 'scheduledRuns',
        input: existingStats,
        value: nextScheduledRuns,
      },
    }

    await Model.updateOne(
      { globalType: jobStatsGlobalSlug },
      [
        {
          $set: {
            createdAt: { $ifNull: ['$createdAt', nowDate] },
            globalType: { $literal: jobStatsGlobalSlug },
            stats: nextStats,
            updatedAt: nowDate,
          },
        },
      ],
      {
        session,
        timestamps: false,
        updatePipeline: true,
        upsert: true,
      },
    )
  }
