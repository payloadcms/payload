import type { PipelineStage } from 'mongoose'

import {
  APIError,
  appendVersionToQueryKey,
  buildVersionCollectionFields,
  type CollectionSlug,
  combineQueries,
  type FlattenedField,
  getQueryDraftsSort,
  type JoinQuery,
  type SanitizedCollectionConfig,
} from 'payload'
import { fieldShouldBeLocalized, hasDraftsEnabled } from 'payload/shared'

import type { MongooseAdapter } from '../index.js'
import type { CollectionModel } from '../types.js'

import { buildQuery } from '../queries/buildQuery.js'
import { buildSortParam } from '../queries/buildSortParam.js'
import { getCollection } from './getEntity.js'

type BuildJoinAggregationArgs = {
  adapter: MongooseAdapter
  collection: CollectionSlug
  collectionConfig: SanitizedCollectionConfig
  draftsEnabled?: boolean
  joins?: JoinQuery
  locale?: string
  projection?: Record<string, true>
  // the where clause for the top collection
  query?: Record<string, unknown>
  /** whether the query is from drafts */
  versions?: boolean
}

export const buildJoinAggregation = async ({
  adapter,
  collection,
  collectionConfig,
  draftsEnabled,
  joins,
  locale,
  projection,
  versions,
}: BuildJoinAggregationArgs): Promise<PipelineStage[]> => {
  if (!adapter.useJoinAggregations) {
    return []
  }
  if (
    (Object.keys(collectionConfig.joins).length === 0 &&
      collectionConfig.polymorphicJoins.length == 0) ||
    joins === false
  ) {
    return []
  }

  const joinConfig = adapter.payload.collections[collection]?.config?.joins

  if (!joinConfig) {
    throw new APIError(`Could not retrieve sanitized join config for ${collection}.`)
  }

  const aggregate: PipelineStage[] = []
  const polymorphicJoinsConfig = adapter.payload.collections[collection]?.config?.polymorphicJoins

  if (!polymorphicJoinsConfig) {
    throw new APIError(`Could not retrieve sanitized polymorphic joins config for ${collection}.`)
  }

  for (const join of polymorphicJoinsConfig) {
    const as = versions ? `version.${join.joinPath}` : join.joinPath

    if (projection && !projection[as]) {
      continue
    }

    if (joins?.[join.joinPath] === false) {
      continue
    }

    const {
      count = false,
      limit: limitJoin = join.field.defaultLimit ?? 10,
      page,
      sort: sortJoin = join.field.defaultSort || collectionConfig.defaultSort,
      where: whereJoin = {},
    } = joins?.[join.joinPath] || {}

    const pageEnd = (page || 1) * limitJoin
    const aggregatedFields: FlattenedField[] = []
    for (const collectionSlug of join.field.collection) {
      const { collectionConfig } = getCollection({ adapter, collectionSlug })

      for (const field of collectionConfig.flattenedFields) {
        if (!aggregatedFields.some((eachField) => eachField.name === field.name)) {
          aggregatedFields.push(field)
        }
      }
    }

    const sort = buildSortParam({
      adapter,
      config: adapter.payload.config,
      fields: aggregatedFields,
      locale,
      // Polymorphic joins already have stable relationTo and _id tiebreakers.
      omitFallbackSort: true,
      sort: sortJoin,
      timestamps: true,
    })

    const $match = await buildQuery({
      adapter,
      fields: aggregatedFields,
      locale,
      where: whereJoin,
    })

    const sortSpec = buildMultiKeySortSpec(sort)
    const sortEntries = Object.entries(sortSpec).map(([property, direction], index) => ({
      direction,
      property,
      sortKey: property === '_id' || property === 'relationTo' ? property : `_joinSort${index}`,
    }))
    // Keep temporary sort values separate from the polymorphic reference's value field.
    const projectSort = Object.fromEntries(
      sortEntries
        .filter(({ property }) => property !== '_id' && property !== 'relationTo')
        .map(({ direction, property, sortKey }) => [
          sortKey,
          // A dotted path may traverse an array of documents, where a native
          // document sort and an expression path resolve values differently.
          // Keep the existing projection for those paths.
          property.includes('.') ? `$${property}` : buildProjectedSortKey(property, direction),
        ]),
    )
    const projectedSortSpec = Object.fromEntries(
      sortEntries.map(({ direction, sortKey }) => [sortKey, direction]),
    )

    const aliases: string[] = []

    for (const collectionSlug of join.field.collection) {
      const alias = `${as}.docs.${collectionSlug}`
      aliases.push(alias)

      const { collectionConfig, Model } = getCollection({ adapter, collectionSlug })
      const readLatestChildVersion =
        (draftsEnabled || versions) && hasDraftsEnabled(collectionConfig)
      const JoinModel = readLatestChildVersion ? adapter.versions[collectionSlug] : Model

      if (!JoinModel) {
        throw new APIError(`Join Model was not found for ${collectionSlug}`)
      }

      const basePipeline: Exclude<PipelineStage, PipelineStage.Merge | PipelineStage.Out>[] = [
        ...(readLatestChildVersion
          ? [
              { $match: { latest: true } },
              {
                $replaceRoot: {
                  newRoot: { $mergeObjects: ['$version', { _id: '$parent' }] },
                },
              },
            ]
          : []),
        {
          $addFields: {
            relationTo: {
              $literal: collectionSlug,
            },
          },
        },
        {
          $match,
        },
      ]

      aggregate.push({
        $lookup: {
          as: alias,
          foreignField: readLatestChildVersion ? `version.${join.field.on}` : join.field.on,
          from: JoinModel.collection.name,
          localField: versions ? 'parent' : '_id',
          pipeline: [
            ...basePipeline,
            {
              $sort: {
                ...sortSpec,
                ...('_id' in sortSpec ? {} : { _id: 1 }),
              },
            },
            ...(limitJoin > 0
              ? [
                  {
                    // Unfortunately, we can't use $skip here because we can lose data, instead we do $slice then
                    $limit: pageEnd + 1,
                  },
                ]
              : []),
            {
              $project: {
                value: '$_id',
                ...projectSort,
                relationTo: 1,
              },
            },
          ],
        },
      })

      if (count) {
        aggregate.push({
          $lookup: {
            as: `${as}.totalDocs.${alias}`,
            foreignField: readLatestChildVersion ? `version.${join.field.on}` : join.field.on,
            from: JoinModel.collection.name,
            localField: versions ? 'parent' : '_id',
            pipeline: [
              ...basePipeline,
              {
                $count: 'result',
              },
            ],
          },
        })
      }
    }

    aggregate.push({
      $addFields: {
        [`${as}.docs`]: {
          $concatArrays: aliases.map((alias) => `$${alias}`),
        },
      },
    })

    if (count) {
      aggregate.push({
        $addFields: {
          [`${as}.totalDocs`]: {
            $add: aliases.map((alias) => ({
              $ifNull: [
                {
                  $first: `$${as}.totalDocs.${alias}.result`,
                },
                0,
              ],
            })),
          },
        },
      })
    }

    aggregate.push({
      $set: {
        [`${as}.docs`]: {
          $sortArray: {
            input: `$${as}.docs`,
            sortBy: {
              ...projectedSortSpec,
              ...('relationTo' in sortSpec ? {} : { relationTo: 1 }),
              ...('_id' in sortSpec ? {} : { _id: 1 }),
            },
          },
        },
      },
    })

    const sliceValue = page ? [(page - 1) * limitJoin, limitJoin] : [limitJoin]

    aggregate.push({
      $addFields: {
        [`${as}.hasNextPage`]:
          limitJoin > 0
            ? {
                $gt: [{ $size: `$${as}.docs` }, pageEnd],
              }
            : false,
      },
    })

    if (limitJoin > 0) {
      aggregate.push({
        $set: {
          [`${as}.docs`]: {
            $slice: [`$${as}.docs`, ...sliceValue],
          },
        },
      })
    }

    aggregate.push({
      $set: {
        [`${as}.docs`]: {
          $map: {
            as: 'doc',
            in: { relationTo: '$$doc.relationTo', value: '$$doc.value' },
            input: `$${as}.docs`,
          },
        },
      },
    })
  }

  for (const slug of Object.keys(joinConfig)) {
    const joinsList = joinConfig[slug]

    if (!joinsList) {
      throw new APIError(`Failed to retrieve array of joins for ${slug} in collectio ${collection}`)
    }

    for (const join of joinsList) {
      const projectionPath = versions ? `version.${join.joinPath}` : join.joinPath
      if (projection && !projection[projectionPath]) {
        continue
      }

      if (joins?.[join.joinPath] === false) {
        continue
      }

      const collectionConfig = adapter.payload.collections[join.field.collection as string]?.config

      if (!collectionConfig) {
        throw new APIError(
          `Collection config for ${join.field.collection.toString()} was not found`,
        )
      }

      let JoinModel: CollectionModel | undefined

      const useDrafts = (draftsEnabled || versions) && hasDraftsEnabled(collectionConfig)

      if (useDrafts) {
        JoinModel = adapter.versions[collectionConfig.slug]
      } else {
        JoinModel = adapter.collections[collectionConfig.slug]
      }

      if (!JoinModel) {
        throw new APIError(`Join Model was not found for ${collectionConfig.slug}`)
      }

      const {
        count,
        limit: limitJoin = join.field.defaultLimit ?? 10,
        page,
        sort: sortJoin = join.field.defaultSort || collectionConfig.defaultSort,
        where: whereJoin = {},
      } = joins?.[join.joinPath] || {}

      if (Array.isArray(join.field.collection)) {
        throw new Error('Unreachable')
      }

      const fields = useDrafts
        ? buildVersionCollectionFields(adapter.payload.config, collectionConfig, true)
        : collectionConfig.flattenedFields

      const sort = buildSortParam({
        adapter,
        config: adapter.payload.config,
        fields,
        locale,
        sort: useDrafts ? getQueryDraftsSort({ collectionConfig, sort: sortJoin }) : sortJoin,
        timestamps: true,
      })
      const sortSpec = buildMultiKeySortSpec(sort)

      const $match = await JoinModel.buildQuery({
        locale,
        payload: adapter.payload,
        where: useDrafts
          ? combineQueries(appendVersionToQueryKey(whereJoin), {
              latest: {
                equals: true,
              },
            })
          : whereJoin,
      })

      const pipeline: Exclude<PipelineStage, PipelineStage.Merge | PipelineStage.Out>[] = [
        { $match },
        {
          $sort: sortSpec,
        },
      ]

      if (page) {
        pipeline.push({
          $skip: (page - 1) * limitJoin,
        })
      }

      if (limitJoin > 0) {
        pipeline.push({
          $limit: limitJoin + 1,
        })
      }

      let polymorphicSuffix = ''
      if (Array.isArray(join.targetField.relationTo)) {
        polymorphicSuffix = '.value'
      }

      const addTotalDocsAggregation = (as: string, foreignField: string) =>
        aggregate.push(
          {
            $lookup: {
              as: `${as}.totalDocs`,
              foreignField,
              from: JoinModel.collection.name,
              localField: versions ? 'parent' : '_id',
              pipeline: [
                {
                  $match,
                },
                {
                  $count: 'result',
                },
              ],
            },
          },
          {
            $addFields: {
              [`${as}.totalDocs`]: { $ifNull: [{ $first: `$${as}.totalDocs.result` }, 0] },
            },
          },
        )

      let foreignFieldPrefix = ''

      if (useDrafts) {
        foreignFieldPrefix = 'version.'
      }

      if (adapter.payload.config.localization && locale === 'all') {
        adapter.payload.config.localization.localeCodes.forEach((code) => {
          const as = `${versions ? `version.${join.joinPath}` : join.joinPath}${code}`

          aggregate.push(
            {
              $lookup: {
                as: `${as}.docs`,
                foreignField: `${foreignFieldPrefix}${join.field.on}${code}${polymorphicSuffix}`,
                from: JoinModel.collection.name,
                localField: versions ? 'parent' : '_id',
                pipeline,
              },
            },
            {
              $addFields: {
                [`${as}.docs`]: {
                  $map: {
                    as: 'doc',
                    in: useDrafts ? `$$doc.parent` : '$$doc._id',
                    input: `$${as}.docs`,
                  },
                }, // Slicing the docs to match the limit
                [`${as}.hasNextPage`]: limitJoin
                  ? { $gt: [{ $size: `$${as}.docs` }, limitJoin] }
                  : false,
                // Boolean indicating if more docs than limit
              },
            },
          )

          if (limitJoin > 0) {
            aggregate.push({
              $addFields: {
                [`${as}.docs`]: {
                  $slice: [`$${as}.docs`, limitJoin],
                },
              },
            })
          }

          if (count) {
            addTotalDocsAggregation(
              as,
              `${foreignFieldPrefix}${join.field.on}${code}${polymorphicSuffix}`,
            )
          }
        })
      } else {
        const localeSuffix =
          fieldShouldBeLocalized({
            field: join.field,
            parentIsLocalized: join.parentIsLocalized,
          }) &&
          adapter.payload.config.localization &&
          locale
            ? `.${locale}`
            : ''
        const as = `${versions ? `version.${join.joinPath}` : join.joinPath}${localeSuffix}`

        let foreignField: string

        if (join.getForeignPath) {
          foreignField = `${join.getForeignPath({ locale })}${polymorphicSuffix}`
        } else {
          foreignField = `${join.field.on}${polymorphicSuffix}`
        }

        aggregate.push(
          {
            $lookup: {
              as: `${as}.docs`,
              foreignField: `${foreignFieldPrefix}${foreignField}`,
              from: JoinModel.collection.name,
              localField: versions ? 'parent' : '_id',
              pipeline,
            },
          },
          {
            $addFields: {
              [`${as}.docs`]: {
                $map: {
                  as: 'doc',
                  in: useDrafts ? `$$doc.parent` : '$$doc._id',
                  input: `$${as}.docs`,
                },
              }, // Slicing the docs to match the limit
              [`${as}.hasNextPage`]: {
                $gt: [{ $size: `$${as}.docs` }, limitJoin || Number.MAX_VALUE],
              }, // Boolean indicating if more docs than limit
            },
          },
        )

        if (count) {
          addTotalDocsAggregation(as, `${foreignFieldPrefix}${foreignField}`)
        }

        if (limitJoin > 0) {
          aggregate.push({
            $addFields: {
              [`${as}.docs`]: {
                $slice: [`$${as}.docs`, limitJoin],
              },
            },
          })
        }
      }
    }
  }

  return aggregate
}

const buildMultiKeySortSpec = (sort: Record<string, string>): Record<string, -1 | 1> =>
  Object.fromEntries(
    Object.entries(sort).map(([property, direction]) => [property, direction === 'asc' ? 1 : -1]),
  )

// A document sort uses the smallest array element for ascending order and the
// largest for descending order. $sortArray instead compares whole array values
// lexicographically. Project comparable keys so lookup pagination and the
// merged sort use the same ordering, without discarding the lookup's limit.
// Empty arrays sort before null/missing in MongoDB, so distinguish them from
// ordinary values; null and missing share the same sort key.
const buildProjectedSortKey = (property: string, direction: -1 | 1) => ({
  $let: {
    vars: { source: `$${property}` },
    in: {
      $cond: [
        { $isArray: '$$source' },
        {
          $cond: [
            { $eq: [{ $size: '$$source' }, 0] },
            { rank: 0, value: null },
            {
              rank: 1,
              value: {
                $arrayElemAt: [{ $sortArray: { input: '$$source', sortBy: direction } }, 0],
              },
            },
          ],
        },
        { rank: 1, value: { $ifNull: ['$$source', null] } },
      ],
    },
  },
})
