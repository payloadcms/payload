import type {
  HierarchyViewData,
  PayloadRequest,
  SanitizedCollectionConfig,
  ServerFunction,
  Where,
} from 'payload'

import { executeAccess } from 'payload'
import { HIERARCHY_CONTENTS_FIELD } from 'payload/internal'
import {
  canAccessAdmin,
  combineWhereConstraints,
  DEFAULT_HIERARCHY_LIST_LIMIT,
} from 'payload/shared'

import { getDocumentThumbnail } from '../../utilities/getDocumentThumbnail.js'
import { getDocumentThumbnailPopulate } from '../../utilities/getDocumentThumbnailPopulate.js'
import { getDocumentThumbnailSelect } from '../../utilities/getDocumentThumbnailSelect.js'
import { resolveDocumentListItemURL } from '../List/resolveDocumentListItemURL.js'

type JoinedDocuments = NonNullable<HierarchyViewData['joinedDocuments']>
type JoinedDocument = JoinedDocuments['docs'][number]

export type JoinedHierarchyDocumentsArgs = {
  collectionSlug: string
  page?: number
  parentID: number | string
  search?: string
  typeFilter?: string[]
}

export async function getJoinedHierarchyDocuments({
  collectionSlug,
  page = 1,
  parentID,
  req,
  search,
  typeFilter,
}: { req: PayloadRequest } & JoinedHierarchyDocumentsArgs): Promise<JoinedDocuments | undefined> {
  const { payload, user } = req
  const collectionConfig = payload.collections[collectionSlug]?.config
  const hierarchy = collectionConfig?.hierarchy

  if (!user || !hierarchy || typeof hierarchy !== 'object') {
    return undefined
  }

  const join = collectionConfig.polymorphicJoins.find(
    ({ joinPath }) => joinPath === HIERARCHY_CONTENTS_FIELD,
  )
  const allRelated = Object.entries(hierarchy.relatedCollections)
  const isMongo = payload.db.name === 'mongoose'
  const disablesJoinAggregations =
    'useJoinAggregations' in payload.db && payload.db.useJoinAggregations === false

  if (
    !join ||
    !allRelated.length ||
    !Array.isArray(join.field.collection) ||
    disablesJoinAggregations
  ) {
    return undefined
  }

  const fieldName = hierarchy.parentFieldName
  const targets = join.field.collection.map((slug) => payload.collections[slug])
  const idTypes = new Set(targets.map((target) => target?.customIDType))

  if (idTypes.size > 1) {
    return undefined
  }

  const canJoinRelatedCollections = allRelated.every(([slug]) => {
    const config = payload.collections[slug].config
    const joinOnField = config.flattenedFields.find((field) => field.name === fieldName)

    const isJoinOnFieldUnlocalized = !joinOnField?.localized
    return isJoinOnFieldUnlocalized
  })

  if (!canJoinRelatedCollections) {
    return undefined
  }

  if (
    isMongo &&
    !hasCompatibleFields({ configs: targets.map(({ config }) => config), fieldName })
  ) {
    return undefined
  }

  const related = allRelated.filter(([slug]) => !typeFilter || typeFilter.includes(slug))
  if (!related.length) {
    return { docs: [], hasNextPage: false, page, totalDocs: 0 }
  }

  const limit = DEFAULT_HIERARCHY_LIST_LIMIT
  const filters = await Promise.all(
    related.map(async ([slug]) => {
      const config = payload.collections[slug].config
      const titleField = config.admin.useAsTitle || 'id'
      const baseFilter = await (config.admin.baseFilter ?? config.admin.baseListFilter)?.({
        limit,
        page: 1,
        req,
        sort: '-updatedAt',
      })

      return {
        slug,
        config,
        titleField,
        where: combineWhereConstraints([
          baseFilter,
          search ? { [titleField]: { like: search } } : undefined,
        ]),
      }
    }),
  )

  const readAccessResults = await Promise.all(
    targets.map(async ({ config }) => ({
      access: await executeAccess(
        { slug: config.slug, disableErrors: true, req },
        config.access.read,
      ),
    })),
  )
  // Access predicates are added by the join sanitizer and must share the same
  // supported storage shape as user searches and Admin filters.
  const queryFieldNames = new Set([
    ...filters.flatMap(({ where }) => getQueryFieldNames(where)),
    ...readAccessResults.flatMap(({ access }) =>
      typeof access === 'object' ? getQueryFieldNames(access) : [],
    ),
  ])
  if (
    !hasCompatibleFields({
      configs: targets.map(({ config }) => config),
      fieldName,
      queryFieldNames,
    })
  ) {
    return undefined
  }

  // The Mongo aggregate resolves a field against one schema for all targets.
  // Back-reference cardinality can differ, so these predicates need fallback.
  if (
    isMongo &&
    (filters.some(({ where }) => usesMembershipField(where, fieldName)) ||
      readAccessResults.some(
        ({ access }) => typeof access === 'object' && usesMembershipField(access, fieldName),
      ))
  ) {
    return undefined
  }

  const joinName = join.joinPath
  const parent = await payload.findByID({
    id: parentID,
    collection: collectionSlug,
    depth: 0,
    draft: true,
    fallbackLocale: false,
    joins: {
      [joinName]: {
        count: true,
        limit,
        page,
        sort: '-updatedAt',
        where: {
          or: filters.map(({ slug, where }) =>
            combineWhereConstraints([{ relationTo: { equals: slug } }, where]),
          ),
        },
      },
    },
    locale: req.locale,
    overrideAccess: false,
    req,
    select: { [joinName]: true },
    user,
  })
  const joined = parent[joinName] as
    | {
        docs: { relationTo: string; value: number | string }[]
        hasNextPage?: boolean
        totalDocs: number
      }
    | undefined

  if (!joined || !Array.isArray(joined.docs) || typeof joined.totalDocs !== 'number') {
    return undefined
  }

  const documents = new Map<string, JoinedDocument>()

  await Promise.all(
    filters.map(async ({ slug, config, titleField, where }) => {
      const ids = joined.docs.filter((doc) => doc.relationTo === slug).map((doc) => doc.value)
      if (!ids.length) {
        return
      }

      const thumbnailField = config.admin.useAsThumbnail
      const { docs } = await payload.find({
        collection: slug,
        depth: thumbnailField ? 1 : 0,
        draft: true,
        fallbackLocale: false,
        includeLockStatus: true,
        joins: false,
        locale: req.locale,
        overrideAccess: false,
        pagination: false,
        populate: thumbnailField
          ? getDocumentThumbnailPopulate({
              collectionConfig: config,
              collections: payload.config.collections,
            })
          : undefined,
        req,
        select: config.admin.formatDocURL
          ? undefined
          : getDocumentThumbnailSelect({
              collectionConfig: config,
              select: {
                id: true,
                ...(thumbnailField ? { [thumbnailField]: true } : {}),
                [titleField]: true,
                updatedAt: true,
              },
            }),
        user,
        where: combineWhereConstraints([
          { id: { in: ids } },
          { [fieldName]: { in: [parentID] } },
          where,
        ]),
      })

      for (const doc of docs) {
        documents.set(JSON.stringify([slug, doc.id]), {
          id: doc.id,
          _collectionSlug: slug,
          _documentURL: resolveDocumentListItemURL({
            collectionSlug: slug,
            doc,
            formatDocURL: config.admin.formatDocURL,
            req,
            viewType: 'hierarchy',
          }),
          _isLocked: doc._isLocked,
          _userEditing: doc._userEditing,
          mimeType: doc.mimeType,
          thumbnailURL: getDocumentThumbnail({ doc, useAsThumbnail: thumbnailField }),
          [titleField]: doc[titleField],
          updatedAt: doc.updatedAt,
        })
      }
    }),
  )

  const docs = joined.docs.flatMap(({ relationTo, value }) => {
    const doc = documents.get(JSON.stringify([relationTo, value]))
    return doc ? [doc] : []
  })

  if (docs.length !== joined.docs.length) {
    return undefined
  }

  return { docs, hasNextPage: Boolean(joined.hasNextPage), page, totalDocs: joined.totalDocs }
}

export const getJoinedHierarchyDocumentsHandler: ServerFunction<
  JoinedHierarchyDocumentsArgs,
  Promise<JoinedDocuments | undefined>
> = async ({ collectionSlug, page = 1, parentID, req, search, typeFilter }) => {
  await canAccessAdmin({ req })

  if (
    typeof collectionSlug !== 'string' ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10_000 ||
    (typeof parentID !== 'string' && !Number.isSafeInteger(parentID)) ||
    (search !== undefined && (typeof search !== 'string' || search.length > 200)) ||
    (typeFilter !== undefined &&
      (!Array.isArray(typeFilter) || typeFilter.some((slug) => typeof slug !== 'string')))
  ) {
    return undefined
  }

  return getJoinedHierarchyDocuments({ collectionSlug, page, parentID, req, search, typeFilter })
}

function hasCompatibleFields({
  configs,
  fieldName,
  queryFieldNames,
}: {
  configs: SanitizedCollectionConfig[]
  fieldName: string
  queryFieldNames?: Set<string>
}): boolean {
  // Nested query paths can traverse separate-row fields. Let each collection's
  // own reader handle them rather than assuming their storage shapes match.
  if (queryFieldNames && [...queryFieldNames].some((name) => name.includes('.'))) {
    return false
  }
  const definitions = new Map<string, string>()

  for (const config of configs) {
    for (const field of config.flattenedFields) {
      if (
        (field.name === fieldName && !queryFieldNames) ||
        (queryFieldNames && !queryFieldNames.has(field.name))
      ) {
        continue
      }

      if (
        queryFieldNames &&
        (('hasMany' in field && field.hasMany && (field.type !== 'select' || field.localized)) ||
          ((field.type === 'relationship' || field.type === 'upload') &&
            Array.isArray(field.relationTo)))
      ) {
        return false
      }

      const definition = JSON.stringify({
        type: field.type,
        date: field.type === 'date' ? field.admin?.date : undefined,
        hasMany: 'hasMany' in field ? Boolean(field.hasMany) : false,
        localized: Boolean(field.localized),
        options:
          queryFieldNames && (field.type === 'select' || field.type === 'radio')
            ? field.options.map((option) => (typeof option === 'string' ? option : option.value))
            : undefined,
        relationTo: 'relationTo' in field ? field.relationTo : undefined,
      })

      // Draft-enabled collections share Payload's scalar status select field.
      const isDraftStatus =
        field.name === '_status' && field.type === 'select' && Boolean(config.versions?.drafts)

      if (
        definitions.has(field.name) &&
        (definitions.get(field.name) !== definition ||
          (!isDraftStatus &&
            !(
              queryFieldNames
                ? [
                    'checkbox',
                    'code',
                    'date',
                    'email',
                    'number',
                    'radio',
                    'relationship',
                    'select',
                    'slug',
                    'text',
                    'textarea',
                    'upload',
                  ]
                : ['checkbox', 'date', 'number', 'relationship', 'text', 'textarea', 'upload']
            ).includes(field.type)))
      ) {
        return false
      }
      definitions.set(field.name, definition)
    }
  }
  return true
}

function getQueryFieldNames(where: Where): string[] {
  return Object.entries(where).flatMap(([key, value]) =>
    ['and', 'or'].includes(key.toLowerCase()) && Array.isArray(value)
      ? value.flatMap((condition) => getQueryFieldNames(condition))
      : [key],
  )
}

function usesMembershipField(where: Where, fieldName: string): boolean {
  return Object.entries(where).some(([key, value]) =>
    Array.isArray(value)
      ? value.some((condition) => usesMembershipField(condition, fieldName))
      : key === fieldName || key.startsWith(`${fieldName}.`),
  )
}
