import type { PipelineStage } from 'mongoose'

import {
  APIError,
  appendVersionToQueryKey,
  buildVersionCollectionFields,
  type CollectionSlug,
  combineQueries,
  type FlattenedField,
  getLocalizedPaths,
  getQueryDraftsSort,
  type JoinQuery,
  type SanitizedCollectionConfig,
  type Where,
} from 'payload'
import { polymorphicJoinWhereKey } from 'payload/internal'
import { fieldShouldBeLocalized, hasDraftsEnabled } from 'payload/shared'

import type { MongooseAdapter } from '../index.js'
import type { CollectionModel } from '../types.js'

import { buildQuery } from '../queries/buildQuery.js'
import { buildSortParam } from '../queries/buildSortParam.js'
import { getCollection } from './getEntity.js'
import { resolveWhereForCollection } from './resolveWhereForCollection.js'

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

    const whereByCollection = (
      joins?.[join.joinPath] as { [polymorphicJoinWhereKey]?: Map<string, Where> } | undefined
    )?.[polymorphicJoinWhereKey]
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
      sort: sortJoin,
      timestamps: true,
    })

    const sortProperty = Object.keys(sort)[0]! // assert because buildSortParam always returns at least 1 key.
    const sortDirection = sort[sortProperty] === 'asc' ? 1 : -1

    const projectSort = sortProperty !== '_id' && sortProperty !== 'relationTo'

    const aliases: string[] = []

    for (const collectionSlug of join.field.collection) {
      const collectionWhere = whereByCollection?.get(collectionSlug)

      if (whereByCollection && !collectionWhere) {
        continue
      }

      const { collectionConfig: targetConfig, Model: JoinModel } = getCollection({
        adapter,
        collectionSlug,
      })
      const condition = resolveWhereForCollection({
        collectionSlug,
        flattenedFields: targetConfig.flattenedFields,
        // Access filters may query hidden fields. Caller paths were validated before reaching the adapter.
        isQueryablePath: (path) => {
          const paths = getLocalizedPaths({
            collectionSlug,
            fields: targetConfig.flattenedFields,
            incomingPath: path,
            locale,
            parentIsLocalized: false,
            payload: adapter.payload,
            showHiddenFields: true,
          })

          return paths.length > 0 && paths.every(({ complete, invalid }) => complete && !invalid)
        },
        shouldResolveRelationTo: false,
        usesObjectIDs: !adapter.payload.collections[collectionSlug]?.customIDType,
        where: omitEmptyConditions({ where: collectionWhere ?? whereJoin }),
      })

      if (condition.matches === 'no-documents') {
        continue
      }

      const $match = await buildQuery({
        adapter,
        collectionSlug,
        fields: targetConfig.flattenedFields,
        locale,
        where: condition.matches === 'documents-matching-where' ? condition.where : {},
      })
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
        { $match },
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
                [sortProperty]: sortDirection,
                ...(sortProperty === '_id' ? {} : { _id: 1 }),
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
                ...(projectSort && {
                  [sortProperty]: 1,
                }),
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
        [`${as}.docs`]: aliases.length
          ? { $concatArrays: aliases.map((alias) => `$${alias}`) }
          : [],
      },
    })

    if (count) {
      aggregate.push({
        $addFields: {
          [`${as}.totalDocs`]: aliases.length
            ? {
                $add: aliases.map((alias) => ({
                  $ifNull: [
                    {
                      $first: `$${as}.totalDocs.${alias}.result`,
                    },
                    0,
                  ],
                })),
              }
            : 0,
        },
      })
    }

    aggregate.push({
      $set: {
        [`${as}.docs`]: {
          $sortArray: {
            input: `$${as}.docs`,
            sortBy: {
              [sortProperty]: sortDirection,
              ...(sortProperty === 'relationTo' ? {} : { relationTo: 1 }),
              ...(sortProperty === '_id' ? {} : { _id: 1 }),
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
      const sortProperty = Object.keys(sort)[0]!
      const sortDirection = sort[sortProperty] === 'asc' ? 1 : -1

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
          $sort: { [sortProperty]: sortDirection },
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

// MongoDB's query builder ignores empty clauses. Keep them from making an OR match all documents.
function omitEmptyConditions({ where }: { where: Where }): Where {
  return Object.fromEntries(
    Object.entries(where).flatMap<[string, Where[string]]>(([key, value]) => {
      if (Array.isArray(value) && ['and', 'or'].includes(key.toLowerCase())) {
        const conditions = value
          .map((condition) => omitEmptyConditions({ where: condition }))
          .filter((condition) => Object.keys(condition).length > 0)

        return conditions.length ? [[key, conditions]] : []
      }

      return value && Object.keys(value).length === 0 ? [] : [[key, value]]
    }),
  )
}
