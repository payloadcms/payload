import type { CollectionSlug, GlobalSlug } from '../../index.js'

export type SchedulePublishTaskUser =
  | {
      relationTo: CollectionSlug
      value: number | string
    }
  | number
  | string

/**
 * The latest version of the document or global when the publish was scheduled.
 */
export type ScheduledVersionStamp = {
  id: string
  updatedAt: string
}

export type SchedulePublishTaskInput = {
  doc?: {
    relationTo: CollectionSlug
    value: string
  }
  global?: GlobalSlug
  locale?: string
  type?: string
  user?: SchedulePublishTaskUser
  /**
   * When set, the job publishes only if this is still the latest version. A draft saved after the
   * publish was scheduled is not published by it; the job fails instead.
   */
  version?: ScheduledVersionStamp
}
