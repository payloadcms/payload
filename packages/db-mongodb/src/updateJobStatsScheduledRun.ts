import type { UpdateJobStatsScheduledRun } from 'payload'

import type { MongooseAdapter } from './index.js'

import { getSession } from './utilities/getSession.js'

const JOB_STATS_COLLECTION_SLUG = 'payload-jobs-stats'

export const updateJobStatsScheduledRun: UpdateJobStatsScheduledRun =
  async function updateJobStatsScheduledRun(
    this: MongooseAdapter,
    { slug, kind, lastScheduledRun, queue, req },
  ) {
    const Model = this.collections[JOB_STATS_COLLECTION_SLUG]
    if (!Model) {
      return
    }

    const session = await getSession(this, req)
    const date = new Date(lastScheduledRun)

    await Model.updateOne(
      { slug, kind, queue },
      {
        $max: { lastScheduledRun: date },
        $set: { updatedAt: date },
        $setOnInsert: {
          slug,
          createdAt: date,
          kind,
          queue,
        },
      },
      { session, upsert: true },
    )
  }
