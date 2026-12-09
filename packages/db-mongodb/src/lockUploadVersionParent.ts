import type { BaseDatabaseAdapter } from 'payload'

import { APIError, NotFound } from 'payload'

import type { MongooseAdapter } from './index.js'

import { getCollection } from './utilities/getEntity.js'
import { getSession } from './utilities/getSession.js'

export const lockUploadVersionParent: NonNullable<BaseDatabaseAdapter['lockUploadVersionParent']> =
  async function (this: MongooseAdapter, { id, collection, req }) {
    const started = !(await req.transactionID)
    if (started) {
      const transactionID = await this.beginTransaction()
      if (transactionID == null) {
        return undefined
      }
      req.transactionID = transactionID
    }
    const session = await getSession(this, req)
    if (!session?.inTransaction()) {
      throw new APIError(req.t('general:documentOutOfDate'), 409)
    }
    const { Model } = getCollection({ adapter: this, collectionSlug: collection })
    // MongoDB needs a real write to detect a stale snapshot. Its internal version key is omitted
    // from Payload documents, so acquiring the lock does not alter a published field or timestamp.
    try {
      const { matchedCount } = await Model.updateOne(
        { _id: id },
        { $inc: { __v: 1 } },
        { session, strict: false, timestamps: false },
      )
      if (!matchedCount) {
        throw new NotFound(req.t)
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 112) {
        throw new APIError(req.t('general:documentOutOfDate'), 409)
      }
      throw error
    }
    return started
  }
