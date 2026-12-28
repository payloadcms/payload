import type { PipelineStage } from 'mongoose'
import type { FindDistinct, FlattenedField } from 'payload'

import { getFieldByPath } from 'payload'

import type { MongooseAdapter } from './index.js'

import { buildQuery } from './queries/buildQuery.js'
import { buildSortParam } from './queries/buildSortParam.js'
import { getCollection } from './utilities/getEntity.js'
import { getSession } from './utilities/getSession.js'

const sanitizeGroupID = (id: any) => {
  if (id && typeof id === 'object' && '_field' in id) {
    return id._field
  }

  return id
}

const getSortAggregation = ({
  fieldPath,
  hasSortAggregationAndHasMany,
  sortDirection,
  sortProperty,
}: {
  fieldPath: string
  hasSortAggregationAndHasMany: boolean
  sortDirection: -1 | 1
  sortProperty: string
}): Record<string, -1 | 1> => {
  let resolvedSortProperty: string

  if (hasSortAggregationAndHasMany) {
    if (sortProperty === fieldPath) {
      resolvedSortProperty = `_id._field`
    } else {
      resolvedSortProperty = `_id._sort`
    }
  } else {
    resolvedSortProperty = sortProperty === fieldPath ? '_id' : '_sort'
  }

  return { [`${resolvedSortProperty}`]: sortDirection }
}

export const findDistinct: FindDistinct = async function (this: MongooseAdapter, args) {
  const { collectionConfig, Model } = getCollection({
    adapter: this,
    collectionSlug: args.collection,
  })

  const { where = {} } = args

  let sortAggregation: PipelineStage[] = []

  const sort = buildSortParam({
    adapter: this,
    config: this.payload.config,
    fields: collectionConfig.flattenedFields,
    locale: args.locale,
    sort: args.sort ?? args.field,
    sortAggregation,
    timestamps: true,
  })

  const query = await buildQuery({
    adapter: this,
    collectionSlug: args.collection,
    fields: collectionConfig.flattenedFields,
    locale: args.locale,
    where,
  })

  const fieldPathResult = getFieldByPath({
    config: this.payload.config,
    fields: collectionConfig.flattenedFields,
    includeRelationships: true,
    path: args.field,
  })
  let fieldPath = args.field
  if (fieldPathResult?.pathHasLocalized && args.locale) {
    fieldPath = fieldPathResult.localizedPath.replace('<locale>', args.locale)
  }

  const page = args.page || 1

  const sortKey = Object.keys(sort)[0]! // buildSortParam always returns at least one key.
  const sortDirection = sort[sortKey] === 'asc' ? 1 : -1
  let sortProperty = sortKey === args.field ? fieldPath : sortKey

  let currentFields = collectionConfig.flattenedFields
  let foundField: FlattenedField | null = null

  const pathsToUnwind: {
    fieldPath: string
    relationTo?: string
  }[] = []

  let currentPath = ''
  let lastRelationshipPath: string | undefined

  const segments = args.field.split('.')

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const field = currentFields.find((e) => e.name === segment)
    if (!field) {
      break
    }

    currentPath = currentPath ? `${currentPath}.${field.name}` : field.name

    if ('flattenedFields' in field) {
      if (field.localized && args.locale) {
        currentPath += `.${args.locale}`
      }
      if (field.type === 'array' && i < segments.length - 1) {
        pathsToUnwind.push({ fieldPath: currentPath })
      }
      currentFields = field.flattenedFields
      continue
    }

    if (
      i < segments.length - 1 &&
      (field.type === 'relationship' || field.type === 'upload') &&
      typeof field.relationTo === 'string'
    ) {
      if (i === segments.length - 2 && segments[i + 1] === 'id') {
        foundField = field
        fieldPath = currentPath
        break
      }
      lastRelationshipPath = currentPath
      pathsToUnwind.push({ fieldPath: currentPath, relationTo: field.relationTo })
      currentFields = this.payload.collections[field.relationTo]?.config
        .flattenedFields as FlattenedField[]
      continue
    }
    foundField = field
  }

  const resolvedField = foundField || fieldPathResult?.field
  const isHasManyValue = resolvedField && 'hasMany' in resolvedField && resolvedField

  const pathStages: PipelineStage[] = []

  if (pathsToUnwind.length) {
    if (lastRelationshipPath && sortProperty.startsWith('_')) {
      const sortWithoutRelationPrefix = sortProperty.replace(/^_+/, '')
      if (sortWithoutRelationPrefix.startsWith(lastRelationshipPath)) {
        sortProperty = sortWithoutRelationPrefix
      }
    }
    // Expand each array in path order, before looking up relationships in its rows.
    for (const { fieldPath, relationTo } of pathsToUnwind) {
      if (!relationTo) {
        pathStages.push({ $unwind: { path: `$${fieldPath}`, preserveNullAndEmptyArrays: true } })
        continue
      }

      sortAggregation = sortAggregation.filter((each) => {
        if ('$lookup' in each && each.$lookup.as.replace(/^_+/, '') === fieldPath) {
          return false
        }

        return true
      })
      const { collectionConfig: foreignCollectionConfig, Model: foreignModel } = getCollection({
        adapter: this,
        collectionSlug: relationTo,
      })
      const relatedAccess = args.relatedAccess?.[fieldPath]
      const relatedAccessQuery = relatedAccess
        ? await buildQuery({
            adapter: this,
            collectionSlug: relationTo,
            fields: foreignCollectionConfig.flattenedFields,
            locale: args.locale,
            where: relatedAccess,
          })
        : null

      pathStages.push({
        $lookup: {
          as: fieldPath,
          from: foreignModel.collection.name,
          ...(relatedAccessQuery
            ? {
                let: { relatedIDs: `$${fieldPath}` },
                pipeline: [
                  {
                    $match: {
                      $and: [
                        {
                          $expr: {
                            $cond: {
                              else: { $eq: ['$_id', '$$relatedIDs'] },
                              if: { $isArray: '$$relatedIDs' },
                              then: { $in: ['$_id', '$$relatedIDs'] },
                            },
                          },
                        },
                        relatedAccessQuery,
                      ],
                    },
                  },
                ],
              }
            : {
                foreignField: '_id',
                localField: fieldPath,
              }),
        },
      })
      pathStages.push({ $unwind: `$${fieldPath}` })
    }
  }

  let $unwind: any = ''
  let $group: any = null
  if (
    isHasManyValue &&
    sortAggregation.length &&
    sortAggregation[0] &&
    '$lookup' in sortAggregation[0]
  ) {
    $unwind = { path: `$${sortAggregation[0].$lookup.as}`, preserveNullAndEmptyArrays: true }
    $group = {
      _id: {
        _field: `$${sortAggregation[0].$lookup.as}._id`,
        _sort: `$${sortProperty}`,
      },
    }
  } else if (isHasManyValue) {
    $unwind = { path: `$${args.field}`, preserveNullAndEmptyArrays: true }
  }

  if (!$group) {
    $group = {
      _id: `$${fieldPath}`,
      ...(sortProperty === fieldPath
        ? {}
        : {
            _sort: { $max: `$${sortProperty}` },
          }),
    }
  }

  const groupPipeline: PipelineStage[] = [
    { $match: query },
    ...sortAggregation,
    ...pathStages,
    ...($unwind ? [{ $unwind }] : []),
    { $group },
  ]

  const pipeline: PipelineStage[] = [
    ...groupPipeline,
    {
      $sort: getSortAggregation({
        fieldPath,
        hasSortAggregationAndHasMany: Boolean(isHasManyValue) && Boolean(sortAggregation.length),
        sortDirection,
        sortProperty,
      }),
    },
  ]

  const session = await getSession(this, args.req)

  const getValues = async () => {
    return Model.aggregate(pipeline, { session }).then((res) =>
      res.map((each) => ({
        [args.field]: JSON.parse(JSON.stringify(sanitizeGroupID(each._id))),
      })),
    )
  }

  if (args.limit) {
    pipeline.push({
      $skip: (page - 1) * args.limit,
    })
    pipeline.push({ $limit: args.limit })

    const countPipeline: PipelineStage[] = [...groupPipeline, { $count: 'count' }]

    const totalDocs = await Model.aggregate(countPipeline, {
      session,
    }).then((res) => res[0]?.count ?? 0)
    const totalPages = Math.ceil(totalDocs / args.limit)
    const hasPrevPage = page > 1
    const hasNextPage = totalPages > page
    const pagingCounter = (page - 1) * args.limit + 1

    return {
      hasNextPage,
      hasPrevPage,
      limit: args.limit,
      nextPage: hasNextPage ? page + 1 : null,
      page,
      pagingCounter,
      prevPage: hasPrevPage ? page - 1 : null,
      totalDocs,
      totalPages,
      values: await getValues(),
    }
  }

  const values = await getValues()

  return {
    hasNextPage: false,
    hasPrevPage: false,
    limit: 0,
    page: 1,
    pagingCounter: 1,
    totalDocs: values.length,
    totalPages: 1,
    values,
  }
}
