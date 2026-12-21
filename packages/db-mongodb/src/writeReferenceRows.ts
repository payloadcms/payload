import type { BaseDatabaseAdapter } from 'payload'

import type { MongooseAdapter } from './index.js'

import { getCollection } from './utilities/getEntity.js'
import { getSession } from './utilities/getSession.js'

export const writeReferenceRows: NonNullable<BaseDatabaseAdapter['writeReferenceRows']> =
  async function (this: MongooseAdapter, { collection, deleteKeys, req, rows }) {
    const { Model } = getCollection({ adapter: this, collectionSlug: collection })
    const session = await getSession(this, req)
    // The MongoDB driver also splits these operations at its negotiated BSON message-size limit.
    for (let i = 0; i < rows.length; i += 1000) {
      await Model.bulkWrite(
        rows.slice(i, i + 1000).map((row) => ({
          updateOne: { filter: { edgeKey: row.edgeKey }, update: { $set: row }, upsert: true },
        })),
        { session },
      )
    }
    for (let i = 0; i < deleteKeys.length; i += 1000) {
      await Model.deleteMany({ edgeKey: { $in: deleteKeys.slice(i, i + 1000) } }, { session })
    }
  }
