import type { QueryOptions, UpdateQuery } from 'mongoose'

import { flattenWhereToOperators, type UpdateMany } from 'payload'

import type { MongooseAdapter } from './index.js'

import { buildQuery } from './queries/buildQuery.js'
import { buildSortParam } from './queries/buildSortParam.js'
import { buildProjectionFromSelect } from './utilities/buildProjectionFromSelect.js'
import { getCollection } from './utilities/getEntity.js'
import { getSession } from './utilities/getSession.js'
import { handleError } from './utilities/handleError.js'
import { transform } from './utilities/transform.js'

export const updateMany: UpdateMany = async function updateMany(
  this: MongooseAdapter,
  {
    collection: collectionSlug,
    data,
    limit,
    locale,
    options: optionsArgs = {},
    req,
    returning,
    select,
    sort: sortArg,
    where,
  },
) {
  let hasNearConstraint = false

  if (where) {
    const constraints = flattenWhereToOperators(where)
    hasNearConstraint = constraints.some((prop) => Object.keys(prop).some((key) => key === 'near'))
  }

  const { collectionConfig, Model } = getCollection({ adapter: this, collectionSlug })

  let sort: Record<string, unknown> | undefined
  if (!hasNearConstraint) {
    sort = buildSortParam({
      adapter: this,
      config: this.payload.config,
      fields: collectionConfig.flattenedFields,
      locale,
      sort: sortArg || collectionConfig.defaultSort,
      timestamps: true,
    })
  }

  let query = await buildQuery({
    adapter: this,
    collectionSlug,
    fields: collectionConfig.flattenedFields,
    locale,
    where,
  })

  const $inc: Record<string, number> = {}
  const $push: Record<string, { $each: any[] } | any> = {}
  const $addToSet: Record<string, { $each: any[] } | any> = {}
  const $pull: Record<string, { $in: any[] } | any> = {}

  transform({
    $addToSet,
    $inc,
    $pull,
    $push,
    adapter: this,
    data,
    fields: collectionConfig.fields,
    operation: 'write',
  })

  const updateOps: UpdateQuery<any> = {}

  if (Object.keys($inc).length) {
    updateOps.$inc = $inc
  }
  if (Object.keys($push).length) {
    updateOps.$push = $push
  }
  if (Object.keys($addToSet).length) {
    updateOps.$addToSet = $addToSet
  }
  if (Object.keys($pull).length) {
    updateOps.$pull = $pull
  }
  if (Object.keys(updateOps).length) {
    updateOps.$set = data
    data = updateOps
  }

  const baseOptions = {
    ...optionsArgs,
    session: await getSession(this, req),
    // Timestamps are manually added by the write transform
    timestamps: false,
  } satisfies QueryOptions

  const findOptions: QueryOptions = {
    ...baseOptions,
    lean: true,
    projection: buildProjectionFromSelect({
      adapter: this,
      fields: collectionConfig.flattenedFields,
      select,
    }),
  }

  try {
    if (typeof limit === 'number' && limit > 0) {
      const documentsToUpdate = await Model.find(
        query,
        {},
        { ...findOptions, limit, projection: { _id: 1 }, sort },
      )
      if (documentsToUpdate.length === 0) {
        return null
      }

      // Selecting IDs yields to reload. Check the session and binding again before writing.
      if ((await getSession(this, req)) !== baseOptions.session) {
        throw new Error('MongoDB transaction changed during the update.')
      }
      if (this.collections[collectionSlug]?.collection.name !== Model.collection.name) {
        throw new Error('MongoDB collection binding changed during the update.')
      }
      query = { _id: { $in: documentsToUpdate.map((doc) => doc._id) } }
    }

    await Model.updateMany(query, data, baseOptions)
  } catch (error) {
    handleError({ collection: collectionSlug, error, req })
  }

  if (returning === false) {
    return null
  }

  const result = await Model.find(
    query,
    {},
    {
      ...findOptions,
      sort,
    },
  )

  transform({
    adapter: this,
    data: result,
    fields: collectionConfig.fields,
    operation: 'read',
  })

  return result
}
