import type { PaginatedDocs, PayloadRequest, ServerFunction } from 'payload'

import {
  canAccessAdmin,
  combineWhereConstraints,
  DEFAULT_HIERARCHY_LIST_LIMIT,
  HIERARCHY_CONTENTS_FIELD,
} from 'payload/shared'

type RelatedPageArgs = {
  collectionSlug: string
  page: number
  parentId: null | number | string
  relatedSlug: string
  search?: string
}

export async function getRelatedHierarchyDocuments({
  collectionSlug,
  page,
  parentId,
  relatedSlug,
  req,
  search,
  user,
}: { req: PayloadRequest; user: PayloadRequest['user'] } & RelatedPageArgs) {
  const hierarchy = req.payload.collections[collectionSlug]?.config.hierarchy
  const relatedCollectionConfig = req.payload.collections[relatedSlug]?.config
  if (
    !hierarchy ||
    typeof hierarchy !== 'object' ||
    !relatedCollectionConfig ||
    !Object.hasOwn(hierarchy.relatedCollections, relatedSlug) ||
    relatedSlug === collectionSlug
  ) {
    throw new Error('Invalid hierarchy relationship')
  }
  const { fieldName, hasMany } = hierarchy.relatedCollections[relatedSlug]
  const relatedBaseFilter = await (
    relatedCollectionConfig.admin?.baseFilter ?? relatedCollectionConfig.admin?.baseListFilter
  )?.({
    limit: DEFAULT_HIERARCHY_LIST_LIMIT,
    page,
    req,
    sort: undefined,
  })

  let relationshipWhere: Record<string, unknown>

  if (parentId === null) {
    // Root level: find documents where hierarchy field doesn't exist, is null, or is empty array
    const conditions: Record<string, unknown>[] = [
      { [fieldName]: { exists: false } },
      { [fieldName]: { equals: null } },
    ]
    if (hasMany) {
      // hasMany fields store cleared values as empty arrays
      conditions.push({ [fieldName]: { equals: [] } })
    }
    relationshipWhere = { or: conditions }
  } else {
    relationshipWhere = {
      [fieldName]: { in: [parentId] },
    }
  }

  const relatedUseAsTitle = relatedCollectionConfig.admin?.useAsTitle || 'id'
  const where = combineWhereConstraints([
    relationshipWhere,
    search ? { [relatedUseAsTitle]: { like: search } } : undefined,
    relatedBaseFilter,
  ])

  const data = await req.payload.find({
    collection: relatedSlug,
    depth: 0,
    draft: true,
    fallbackLocale: false,
    includeLockStatus: true,
    joins: { [HIERARCHY_CONTENTS_FIELD]: false },
    limit: DEFAULT_HIERARCHY_LIST_LIMIT,
    locale: req.locale,
    overrideAccess: false,
    page,
    req,
    user,
    where,
  })

  return { data, relatedBaseFilter }
}

export const getRelatedHierarchyDocumentsHandler: ServerFunction<
  RelatedPageArgs,
  Promise<PaginatedDocs | undefined>
> = async ({ collectionSlug, page, parentId, permissions, relatedSlug, req, search }) => {
  await canAccessAdmin({ req })
  if (
    !req.user ||
    typeof collectionSlug !== 'string' ||
    typeof relatedSlug !== 'string' ||
    !permissions?.collections?.[collectionSlug]?.read ||
    !permissions?.collections?.[relatedSlug]?.read ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10_000 ||
    (parentId !== null && typeof parentId !== 'string' && !Number.isSafeInteger(parentId)) ||
    (search !== undefined && typeof search !== 'string')
  ) {
    return undefined
  }
  const { data } = await getRelatedHierarchyDocuments({
    collectionSlug,
    page,
    parentId,
    relatedSlug,
    req,
    search,
    user: req.user,
  })
  return data
}
