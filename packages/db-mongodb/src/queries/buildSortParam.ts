import type { PipelineStage } from 'mongoose'

import {
  APIError,
  type FlattenedField,
  getFieldByPath,
  type SanitizedConfig,
  type Sort,
} from 'payload'

import type { MongooseAdapter } from '../index.js'

import { getCollection } from '../utilities/getEntity.js'
import { getLocalizedSortProperty } from './getLocalizedSortProperty.js'

type Args = {
  adapter: MongooseAdapter
  config: SanitizedConfig
  fields: FlattenedField[]
  locale?: string
  parentIsLocalized?: boolean
  sort?: Sort
  sortAggregation?: PipelineStage[]
  timestamps: boolean
  versions?: boolean
}

export type SortArgs = {
  direction: SortDirection
  property: string
}[]

export type SortDirection = 'asc' | 'desc'

const relationshipSort = ({
  adapter,
  fields,
  locale,
  path,
  previousField = '',
  sortAggregation,
}: {
  adapter: MongooseAdapter
  fields: FlattenedField[]
  locale?: string
  path: string
  previousField?: string
  sortAggregation: PipelineStage[]
  versions?: boolean
}): null | string => {
  let currentFields = fields
  const segments = path.split('.')
  if (segments.length < 2) {
    return null
  }

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const field = currentFields.find((each) => each.name === segment)

    if (!field) {
      return null
    }

    if ('fields' in field) {
      currentFields = field.flattenedFields
    } else if (
      (field.type === 'relationship' || field.type === 'upload') &&
      i !== segments.length - 1
    ) {
      const relationshipPath = segments.slice(0, i + 1).join('.')
      const nextPath = segments.slice(i + 1, segments.length)
      const relationshipFieldResult = getFieldByPath({ fields, path: relationshipPath })

      if (
        !relationshipFieldResult ||
        !('relationTo' in relationshipFieldResult.field) ||
        typeof relationshipFieldResult.field.relationTo !== 'string'
      ) {
        return null
      }

      const { collectionConfig, Model } = getCollection({
        adapter,
        collectionSlug: relationshipFieldResult.field.relationTo,
      })

      let localizedRelationshipPath: string = relationshipFieldResult.localizedPath

      if (locale && relationshipFieldResult.pathHasLocalized) {
        localizedRelationshipPath = relationshipFieldResult.localizedPath.replace(
          '<locale>',
          locale,
        )
      }

      if (nextPath.join('.') === 'id') {
        return `${previousField}${localizedRelationshipPath}`
      }

      const hasRelatedField = collectionConfig.flattenedFields.some(
        (each) => each.name === nextPath[0],
      )

      if (!hasRelatedField) {
        return null
      }

      const as = `__${previousField}${localizedRelationshipPath}`

      sortAggregation.push({
        $lookup: {
          as: `__${previousField}${localizedRelationshipPath}`,
          foreignField: '_id',
          from: Model.collection.name,
          localField: `${previousField}${localizedRelationshipPath}`,
        },
      })

      if (nextPath.length > 1) {
        const nextRes = relationshipSort({
          adapter,
          fields: collectionConfig.flattenedFields,
          locale,
          path: nextPath.join('.'),
          previousField: `${as}.`,
          sortAggregation,
        })

        if (nextRes) {
          return nextRes
        }

        return `${as}.${nextPath.join('.')}`
      }

      const nextField = getFieldByPath({
        fields: collectionConfig.flattenedFields,
        path: nextPath[0]!,
      })

      if (nextField && nextField.pathHasLocalized && locale) {
        return `${as}.${nextField.localizedPath.replace('<locale>', locale)}`
      }

      return `${as}.${nextPath[0]}`
    }
  }

  return null
}

const parseSortItem = (item: string): { direction: SortDirection; property: string } =>
  item.indexOf('-') === 0
    ? { direction: 'desc', property: item.substring(1) }
    : { direction: 'asc', property: item }

/**
 * Whether every document holds a distinct value at `path`, so sorting by it is already a total order.
 * Optional and localized unique fields get a sparse index (see `buildSchema`), so documents without a
 * value tie. The path may only go through groups and named tabs. A relationship, upload, array or
 * blocks field in between means many documents can share the value.
 */
const isUniqueSortPath = ({
  fields,
  path,
}: {
  fields: FlattenedField[]
  path: string
}): boolean => {
  const segments = path.split('.')
  let currentFields = fields

  for (let i = 0; i < segments.length; i++) {
    const field = currentFields.find((each) => each.name === segments[i])

    if (!field || field.localized) {
      return false
    }

    if (i === segments.length - 1) {
      return Boolean(field.unique && 'required' in field && field.required)
    }

    if (field.type !== 'group' && field.type !== 'tab') {
      return false
    }

    currentFields = field.flattenedFields
  }

  return false
}

export const buildSortParam = ({
  adapter,
  config,
  fields,
  locale,
  parentIsLocalized = false,
  sort,
  sortAggregation,
  timestamps,
  versions,
}: Args): Record<string, string> => {
  if (!sort) {
    if (timestamps) {
      sort = '-createdAt'
    } else {
      sort = '-id'
    }
  }

  if (typeof sort === 'string') {
    sort = [sort]
  }

  // We use this flag to determine if the sort is unique or not to decide whether to add a fallback sort.
  // Version collections are built without unique indexes, and everything under a localized parent is localized.
  const isUniqueSort =
    !versions &&
    !parentIsLocalized &&
    sort.some((item) => isUniqueSortPath({ fields, path: parseSortItem(item).property }))

  // In the case of Mongo, when sorting by a field that is not unique, the results are not guaranteed to be in the same order each time.
  // So we add a fallback sort to ensure that the results are always in the same order.
  let fallbackSort = '-id'

  if (timestamps) {
    fallbackSort = '-createdAt'
  }

  const includeFallbackSort =
    !adapter.disableFallbackSort &&
    !isUniqueSort &&
    !(sort.includes(fallbackSort) || sort.includes(fallbackSort.replace('-', '')))

  if (includeFallbackSort) {
    sort.push(fallbackSort)
  }

  // Draft queries run against the versions collection, where the snapshot fields live under the
  // `version` group. A sort property that names a snapshot field but is not prefixed (for example
  // the collection defaultSort reaching queryDrafts without a sort from findByID) is prefixed here,
  // matching the `version.`-prefixed sorts the find operation already passes for drafts. Properties
  // already prefixed, and top-level version fields such as `parent`, are left alone.
  const versionGroupField = versions
    ? fields.find(
        (field) => field.name === 'version' && (field.type === 'group' || field.type === 'tab'),
      )
    : undefined
  const versionFieldNames =
    versionGroupField && 'flattenedFields' in versionGroupField
      ? new Set(versionGroupField.flattenedFields.map((field) => field.name))
      : undefined

  const sorting = sort.reduce<Record<string, string>>((acc, item) => {
    const { direction: sortDirection, property: rawSortProperty } = parseSortItem(item)
    let sortProperty = rawSortProperty

    if (sortProperty === 'id') {
      acc['_id'] = sortDirection
      return acc
    }

    if (versionFieldNames && !sortProperty.startsWith('version.')) {
      const [firstSegment] = sortProperty.split('.')
      const isTopLevelField = fields.some((field) => field.name === firstSegment)

      if (!isTopLevelField && firstSegment && versionFieldNames.has(firstSegment)) {
        sortProperty = `version.${sortProperty}`
      }
    }

    if (sortAggregation) {
      const sortRelProperty = relationshipSort({
        adapter,
        fields,
        locale,
        path: sortProperty,
        sortAggregation,
        versions,
      })

      if (sortRelProperty) {
        acc[sortRelProperty] = sortDirection
        return acc
      }
    }

    const localizedProperty = getLocalizedSortProperty({
      config,
      fields,
      locale,
      parentIsLocalized,
      segments: sortProperty.split('.'),
    })
    acc[localizedProperty] = sortDirection

    return acc
  }, {})

  return sorting
}
