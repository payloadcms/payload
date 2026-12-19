import type { PaginateOptions, PipelineStage } from 'mongoose'
import type { Find } from 'payload'

import {
  applyBranchIDProjection,
  flattenWhereToOperators,
  resolveBranchQuery,
  resolveBranchReadState,
  rewriteBranchIDs,
  withBranchIDSelect,
} from 'payload'

import type { MongooseAdapter } from './index.js'

import { buildBranchVisibilityStages } from './queries/buildBranchVisibility.js'
import { buildQuery } from './queries/buildQuery.js'
import { buildSortParam } from './queries/buildSortParam.js'
import { aggregatePaginate } from './utilities/aggregatePaginate.js'
import { buildJoinAggregation } from './utilities/buildJoinAggregation.js'
import { buildProjectionFromSelect } from './utilities/buildProjectionFromSelect.js'
import { getCollection } from './utilities/getEntity.js'
import { getSession } from './utilities/getSession.js'
import { resolveJoins } from './utilities/resolveJoins.js'
import { transform } from './utilities/transform.js'

export const find: Find = async function find(
  this: MongooseAdapter,
  {
    branch,
    collection: collectionSlug,
    draftsEnabled,
    joins = {},
    limit = 0,
    locale,
    page,
    pagination,
    projection,
    req,
    select,
    sort: sortArg,
    where = {},
  },
) {
  const { collectionConfig, Model } = getCollection({ adapter: this, collectionSlug })
  const branchReadState = resolveBranchReadState({ branch, collectionSlug, req })

  where = branchReadState.useBranching
    ? (rewriteBranchIDs(where) ?? {})
    : ((await resolveBranchQuery({ branch, collectionSlug, req, where })) ?? {})
  const branchVisibility = branchReadState.useBranching
    ? buildBranchVisibilityStages({
        adapter: this,
        branch: branchReadState.branch,
        collectionSlug,
      })
    : []

  let hasNearConstraint = false

  if (where) {
    const constraints = flattenWhereToOperators(where)
    hasNearConstraint = constraints.some((prop) => Object.keys(prop).some((key) => key === 'near'))
  }

  const sortAggregation: PipelineStage[] = []

  let sort
  if (!hasNearConstraint) {
    sort = buildSortParam({
      adapter: this,
      config: this.payload.config,
      fields: collectionConfig.flattenedFields,
      locale,
      sort: sortArg || collectionConfig.defaultSort,
      sortAggregation,
      timestamps: collectionConfig.timestamps || false,
    })
  }

  const query = await buildQuery({
    adapter: this,
    branch,
    collectionSlug,
    fields: collectionConfig.flattenedFields,
    locale,
    req,
    where,
  })

  const session = await getSession(this, req)

  // useEstimatedCount is faster, but not accurate, as it ignores any filters. It is thus set to true if there are no filters.
  const useEstimatedCount =
    !branchVisibility.length && (hasNearConstraint || !query || Object.keys(query).length === 0)
  const paginationOptions: PaginateOptions = {
    lean: true,
    leanWithId: true,
    options: {
      session,
    },
    page,
    pagination,
    projection,
    sort,
    useEstimatedCount,
  }

  const selectWithBranchID = withBranchIDSelect({ branch, collectionSlug, req, select })

  if (selectWithBranchID) {
    paginationOptions.projection = buildProjectionFromSelect({
      adapter: this,
      fields: collectionConfig.flattenedFields,
      select: selectWithBranchID,
    })
  }

  if (this.collation) {
    const localizationConfig = this.payload.config.localization
    const defaultLocale =
      (typeof localizationConfig === 'object' && localizationConfig?.defaultLocale) || 'en'

    paginationOptions.collation = {
      locale: locale && locale !== 'all' && locale !== '*' ? locale : defaultLocale,
      ...this.collation,
    }
  }

  if (!useEstimatedCount && Object.keys(query).length === 0 && this.disableIndexHints !== true) {
    // Improve the performance of the countDocuments query which is used if useEstimatedCount is set to false by adding
    // a hint. By default, if no hint is provided, MongoDB does not use an indexed field to count the returned documents,
    // which makes queries very slow. This only happens when no query (filter) is provided. If one is provided, it uses
    // the correct indexed field
    paginationOptions.useCustomCountFn = () => {
      return Promise.resolve(
        Model.countDocuments(query, {
          collation: paginationOptions.collation,
          hint: { _id: 1 },
          session,
        }),
      )
    }
  } else if (!useEstimatedCount && this.collation) {
    // Workaround for mongoose-paginate-v2 bug: chaining .collation() on countDocuments breaks
    // session context in transactions (mongoose 8.x). Provide custom count function that passes
    // collation as an option instead. See: https://github.com/aravindnc/mongoose-paginate-v2/pull/240
    // TODO: Remove this workaround once mongoose-paginate-v2 is updated with the fix.
    paginationOptions.useCustomCountFn = () => {
      return Promise.resolve(
        Model.countDocuments(query, {
          collation: paginationOptions.collation,
          session,
        }),
      )
    }
  }

  if (limit >= 0) {
    paginationOptions.limit = limit
    // limit must also be set here, it's ignored when pagination is false

    paginationOptions.options!.limit = limit

    // Disable pagination if limit is 0
    if (limit === 0) {
      paginationOptions.pagination = false
    }
  }

  let result

  const aggregate = await buildJoinAggregation({
    adapter: this,
    branch,
    collection: collectionSlug,
    collectionConfig,
    draftsEnabled,
    joins,
    locale,
    projection: paginationOptions.projection,
    query,
    req,
  })

  if (aggregate.length > 0 || branchVisibility.length > 0 || sortAggregation.length > 0) {
    result = await aggregatePaginate({
      adapter: this,
      branchVisibility,
      collation: paginationOptions.collation,
      joinAggregation: aggregate,
      limit: paginationOptions.limit,
      Model,
      page: paginationOptions.page,
      pagination: paginationOptions.pagination,
      projection: paginationOptions.projection,
      query,
      session: paginationOptions.options?.session ?? undefined,
      sort: paginationOptions.sort as object,
      sortAggregation,
      useEstimatedCount: paginationOptions.useEstimatedCount,
    })
  } else {
    result = await Model.paginate(query, paginationOptions)
  }

  if (!this.useJoinAggregations) {
    await resolveJoins({
      adapter: this,
      branch,
      collectionSlug,
      docs: result.docs as Record<string, unknown>[],
      draftsEnabled,
      joins,
      locale,
      req,
    })
  }

  transform({
    adapter: this,
    data: result.docs,
    fields: collectionConfig.fields,
    operation: 'read',
  })

  applyBranchIDProjection({
    branch,
    collectionSlug,
    docs: result.docs as Record<string, unknown>[],
    req,
  })

  return result
}
