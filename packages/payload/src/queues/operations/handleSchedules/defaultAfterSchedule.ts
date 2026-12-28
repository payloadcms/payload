import type { Where } from '../../../types/index.js'
import type { AfterScheduleFn } from '../../config/types/index.js'

import { jobStatsCollectionSlug, type JobStatsRow } from '../../config/statsCollection.js'
import { getCurrentDate } from '../../utilities/getCurrentDate.js'

export const defaultAfterSchedule: AfterScheduleFn = async ({ queueable, req }) => {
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

  const where: Where = {
    and: [{ queue: { equals: queue } }, { kind: { equals: kind } }, { slug: { equals: slug } }],
  }

  const updateExisting = async (existing: JobStatsRow) => {
    const existingRun =
      existing.lastScheduledRun instanceof Date
        ? existing.lastScheduledRun.toISOString()
        : existing.lastScheduledRun
    if (existingRun && existingRun >= lastScheduledRun) {
      return
    }
    await req.payload.db.updateOne({
      ...(existing.id != null ? { id: existing.id } : { where }),
      collection: jobStatsCollectionSlug,
      data: {
        lastScheduledRun,
        updatedAt: lastScheduledRun,
      },
      req,
      returning: false,
    })
  }

  const found = await req.payload.db.find({
    collection: jobStatsCollectionSlug,
    limit: 1,
    pagination: false,
    req,
    where,
  })

  if (found.docs[0]) {
    await updateExisting(found.docs[0] as JobStatsRow)
    return
  }

  try {
    await req.payload.db.create({
      collection: jobStatsCollectionSlug,
      data: {
        slug,
        createdAt: lastScheduledRun,
        kind,
        lastScheduledRun,
        queue,
        updatedAt: lastScheduledRun,
      },
      req,
      returning: false,
    })
  } catch (error) {
    // Another worker may have inserted the same (queue, kind, slug) row concurrently.
    const retryFound = await req.payload.db.find({
      collection: jobStatsCollectionSlug,
      limit: 1,
      pagination: false,
      req,
      where,
    })
    if (!retryFound.docs[0]) {
      throw error
    }
    await updateExisting(retryFound.docs[0] as JobStatsRow)
  }
}
