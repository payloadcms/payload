import type { PipelineStage } from 'mongoose'

import {
  APIError,
  appendVersionToQueryKey,
  buildVersionCollectionFields,
  type CollectionSlug,
  combineQueries,
  type FlattenedField,
  getBranchPredicateSync,
  getQueryDraftsSort,
  type JoinQuery,
  type PayloadRequest,
  resolveBranchReadState,
  resolveBranchVersionQuery,
  rewriteBranchIDs,
  rewriteBranchVersionParents,
  type SanitizedCollectionConfig,
  type Where,
} from 'payload'
import { fieldShouldBeLocalized, hasDraftsEnabled } from 'payload/shared'

import type { MongooseAdapter } from '../index.js'
import type { CollectionModel } from '../types.js'

import { buildBranchVisibilityStages } from '../queries/buildBranchVisibility.js'
import { buildQuery } from '../queries/buildQuery.js'
import { buildSortParam } from '../queries/buildSortParam.js'
import { getCollection } from './getEntity.js'

type BuildJoinAggregationArgs = {
  adapter: MongooseAdapter
  branch?: false | string
  collection: CollectionSlug
  collectionConfig: SanitizedCollectionConfig
  draftsEnabled?: boolean
  joins?: JoinQuery
  locale?: string
  projection?: Record<string, true>
  // the where clause for the top collection
  query?: Record<string, unknown>
  req?: Partial<PayloadRequest>
  /** whether the query is from drafts */
  versions?: boolean
}

export const buildJoinAggregation = async ({
  adapter,
  branch,
  collection,
  collectionConfig,
  draftsEnabled,
  joins,
  locale,
  projection,
  req,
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
  const outerBranchReadState = resolveBranchReadState({ branch, collectionSlug: collection, req })
  const canonicalParentField = '__payloadJoinParentID'
  let localField = versions ? 'parent' : '_id'

  if (outerBranchReadState.useBranching) {
    localField = canonicalParentField
  }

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
      sort: sortJoin,
      timestamps: true,
    })

    const $match = await buildQuery({
      adapter,
      branch,
      fields: aggregatedFields,
      locale,
      req,
      where: whereJoin,
    })

    const sortProperty = Object.keys(sort)[0]! // assert because buildSortParam always returns at least 1 key.
    const sortDirection = sort[sortProperty] === 'asc' ? 1 : -1

    const projectSort = sortProperty !== '_id' && sortProperty !== 'relationTo'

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

      const joinBranchPredicate = getBranchPredicateSync({
        branch,
        collectionSlug,
        req,
      })
      const joinBranchReadState = resolveBranchReadState({
        branch,
        collectionSlug,
        req,
      })
      const branchMatch =
        joinBranchPredicate && !readLatestChildVersion
          ? await buildQuery({
              adapter,
              branch,
              fields: adapter.payload.collections[collectionSlug]!.config.flattenedFields,
              locale,
              req,
              where: joinBranchPredicate,
            })
          : undefined
      const branchVisibility = joinBranchReadState.useBranching
        ? buildBranchVisibilityStages({
            adapter,
            branch: joinBranchReadState.branch,
            collectionSlug,
            mode: readLatestChildVersion ? 'drafts' : 'documents',
          })
        : []
      const versionWhere = readLatestChildVersion
        ? await resolveBranchVersionQuery({
            branch,
            collectionSlug,
            req,
            where: { latest: { equals: true } },
          })
        : undefined
      const versionMatch = readLatestChildVersion
        ? await JoinModel.buildQuery({
            branch,
            locale,
            payload: adapter.payload,
            req,
            where: versionWhere ?? { latest: { equals: true } },
          })
        : undefined
      const basePipeline: Exclude<PipelineStage, PipelineStage.Merge | PipelineStage.Out>[] = [
        ...(readLatestChildVersion
          ? [
              { $match: versionMatch! },
              ...branchVisibility,
              {
                $replaceRoot: {
                  newRoot: {
                    $mergeObjects: [
                      '$version',
                      { _id: { $ifNull: ['$_branchParent', '$parent'] } },
                    ],
                  },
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
          $match: {
            $and: [$match, ...(branchMatch ? [branchMatch] : [])],
          },
        },
        ...(!readLatestChildVersion ? branchVisibility : []),
        ...(joinBranchPredicate || (!readLatestChildVersion && branchVisibility.length)
          ? ([{ $set: { _id: { $ifNull: ['$_branchDocID', '$_id'] } } }] as Exclude<
              PipelineStage,
              PipelineStage.Merge | PipelineStage.Out
            >[])
          : []),
      ]

      aggregate.push({
        $lookup: {
          as: alias,
          foreignField: readLatestChildVersion ? `version.${join.field.on}` : join.field.on,
          from: JoinModel.collection.name,
          localField,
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
            localField,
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

      // A join subquery must carry the same branch predicate as the top-level
      // read, or a branch would see main's related documents.
      const joinBranchPredicate = getBranchPredicateSync({
        branch,
        collectionSlug: collectionConfig.slug,
        req,
      })
      const joinBranchReadState = resolveBranchReadState({
        branch,
        collectionSlug: collectionConfig.slug,
        req,
      })

      const resolvedWhereJoin = useDrafts
        ? joinBranchReadState.useBranching
          ? (rewriteBranchVersionParents(appendVersionToQueryKey(whereJoin)) ?? {})
          : ((await resolveBranchVersionQuery({
              branch,
              collectionSlug: collectionConfig.slug,
              req,
              where: appendVersionToQueryKey(whereJoin),
            })) ?? {})
        : joinBranchReadState.useBranching
          ? (rewriteBranchIDs(whereJoin) ?? {})
          : joinBranchPredicate
            ? ({ and: [whereJoin, joinBranchPredicate] } as Where)
            : whereJoin

      const $match = await JoinModel.buildQuery({
        branch,
        locale,
        payload: adapter.payload,
        req,
        where: useDrafts
          ? combineQueries(resolvedWhereJoin, {
              latest: {
                equals: true,
              },
            })
          : resolvedWhereJoin,
      })
      const branchVisibility = joinBranchReadState.useBranching
        ? buildBranchVisibilityStages({
            adapter,
            branch: joinBranchReadState.branch,
            collectionSlug: collectionConfig.slug,
            mode: useDrafts ? 'drafts' : 'documents',
          })
        : []

      const pipeline: Exclude<PipelineStage, PipelineStage.Merge | PipelineStage.Out>[] = [
        { $match },
        ...branchVisibility,
        // Surface the canonical document ID rather than the shadow row's own
        // primary key, so join results address documents the same way every
        // other read does.
        ...(joinBranchPredicate || branchVisibility.length
          ? ([
              useDrafts
                ? { $set: { parent: { $ifNull: ['$_branchParent', '$parent'] } } }
                : { $set: { _id: { $ifNull: ['$_branchDocID', '$_id'] } } },
            ] as Exclude<PipelineStage, PipelineStage.Merge | PipelineStage.Out>[])
          : []),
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
              localField,
              pipeline: [
                {
                  $match,
                },
                ...branchVisibility,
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
                localField,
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
              localField,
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

  if (aggregate.length && outerBranchReadState.useBranching) {
    aggregate.unshift({
      $set: {
        [canonicalParentField]: versions
          ? { $ifNull: ['$_branchParent', '$parent'] }
          : { $ifNull: ['$_branchDocID', '$_id'] },
      },
    })
    aggregate.push({ $unset: canonicalParentField })
  }

  return aggregate
}
