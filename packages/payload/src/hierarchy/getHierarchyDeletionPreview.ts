import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'

import { executeAccess } from '../auth/executeAccess.js'
import { combineQueries } from '../database/combineQueries.js'
import { Forbidden } from '../errors/Forbidden.js'
import { APIError } from '../errors/index.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { mergeListSearchAndWhere } from '../utilities/mergeListSearchAndWhere.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'

type PreviewDocument = { deletedAt?: string } & JsonObject & TypeWithID

export type HierarchyDeletionPreviewItem = {
  action: 'alreadyTrashed' | 'delete' | 'trash'
  children: HierarchyDeletionPreviewItem[]
  collectionSlug: string
  title: null | string
}

export type HierarchyDeletionPreviewSelection = Record<
  string,
  { all?: boolean; ids?: (number | string)[] }
>

type Args = {
  bulk?: boolean
  permanentlyDelete: boolean
  req: PayloadRequest
  search?: string
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
  where?: Where
}

export type HierarchyDeletionPreviewRequest = Omit<Args, 'req'>

export type HierarchyDeletionPreviewMode = {
  items: HierarchyDeletionPreviewItem[]
  status: 'error' | 'ready'
}

export type HierarchyDeletionPreviewRequestsByMode = {
  permanent: HierarchyDeletionPreviewRequest
  trash: HierarchyDeletionPreviewRequest
}

export type HierarchyDeletionPreviewModes = {
  permanent: HierarchyDeletionPreviewMode
  trash: HierarchyDeletionPreviewMode
}

type DeletionCandidate = { id: number | string; needsTrash: boolean }
type DeletionCandidates = Map<string, DeletionCandidate>

type PreviewReadCache = {
  assignedDocuments: Map<string, Promise<DeletionCandidates>>
  documents: Map<string, Promise<DeletionCandidates>>
  titles: Map<string, Promise<null | string>>
}

function createPreviewReadCache(): PreviewReadCache {
  return { assignedDocuments: new Map(), documents: new Map(), titles: new Map() }
}

function cacheQuery<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  query: () => Promise<T>,
): Promise<T> {
  let result = cache.get(key)
  if (!result) {
    result = query()
    cache.set(key, result)
  }
  return result
}

function getLocalizedTitle({
  doc,
  fieldName,
}: {
  doc: PreviewDocument
  fieldName: string
}): null | string {
  const value: unknown = doc[fieldName]

  if (typeof value === 'string' && value.trim()) {
    return value
  }

  if (typeof value === 'number') {
    return String(value)
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const localizedValue = Object.values(value).find(
      (entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()),
    )
    return localizedValue ?? null
  }

  return null
}

async function getReadableTitle({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): Promise<null | string> {
  try {
    const doc = await req.payload.findByID({
      id,
      collection: collection.slug,
      depth: 0,
      draft: hasDraftsEnabled(collection),
      overrideAccess: false,
      req,
      trash: true,
    })
    const visibleDoc = doc as PreviewDocument
    const titleField = collection.admin.useAsTitle
    return (
      (titleField !== 'id' && titleField
        ? getLocalizedTitle({ doc: visibleDoc, fieldName: titleField })
        : null) ??
      getLocalizedTitle({ doc: visibleDoc, fieldName: 'title' }) ??
      getLocalizedTitle({ doc: visibleDoc, fieldName: 'id' })
    )
  } catch {
    // The delete hook may reach a document that this user cannot read.
    return null
  }
}

async function findStoredAndDraftMatches({
  collection,
  overrideAccess = true,
  req,
  where,
}: {
  collection: SanitizedCollectionConfig
  overrideAccess?: boolean
  req: PayloadRequest
  where: Where
}): Promise<DeletionCandidates> {
  const findArgs = {
    collection: collection.slug,
    depth: 0,
    overrideAccess,
    pagination: false,
    req,
    select: { id: true, deletedAt: true } as const,
    sort: 'id',
    trash: true,
    where,
  }
  const stored = await req.payload.find(findArgs)
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.find({ ...findArgs, draft: true })
    : stored
  const documents: DeletionCandidates = new Map()

  for (const doc of [...stored.docs, ...latest.docs]) {
    const key = String(doc.id)
    documents.set(key, {
      id: doc.id,
      needsTrash: documents.get(key)?.needsTrash === true || !doc.deletedAt,
    })
  }

  return documents
}

async function findAssignedDocuments({
  id,
  collection,
  fieldName,
  req,
}: {
  collection: SanitizedCollectionConfig
  fieldName: string
  id: number | string
  req: PayloadRequest
}): Promise<DeletionCandidates> {
  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'
  const query = { collection: collection.slug, locale: 'all' as const, req: allLocalesReq }
  const where = { [fieldName]: { equals: id } }
  const stored = await req.payload.db.find<PreviewDocument>({
    ...query,
    joins: false,
    limit: 0,
    pagination: false,
    where,
  })
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.db.findVersions<PreviewDocument>({
        ...query,
        limit: 0,
        pagination: false,
        where: {
          and: [appendVersionToQueryKey(where), { latest: { equals: true } }],
        },
      })
    : null
  const documents: DeletionCandidates = new Map()

  for (const doc of stored.docs) {
    const key = String(doc.id)
    documents.set(key, {
      id: doc.id,
      needsTrash: documents.get(key)?.needsTrash === true || !doc.deletedAt,
    })
  }
  for (const { parent, version } of latest?.docs ?? []) {
    const key = String(parent)
    documents.set(key, {
      id: parent,
      needsTrash: documents.get(key)?.needsTrash === true || !version.deletedAt,
    })
  }

  return documents
}

async function buildHierarchyDeletionPreview({
  bulk = false,
  permanentlyDelete,
  readCache,
  req,
  search,
  selections,
  viewType,
  where,
}: { readCache: PreviewReadCache } & Args): Promise<HierarchyDeletionPreviewItem[]> {
  const topLevelItems = new Map<string, HierarchyDeletionPreviewItem>()
  const visitedHierarchy = new Set<string>()
  const previewedAssignedItems = new Map<string, HierarchyDeletionPreviewItem>()

  async function buildPreviewTree({
    id,
    collection,
    deletionMode,
    needsTrash,
    path,
  }: {
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    id: number | string
    needsTrash: boolean
    path: Set<string>
  }): Promise<HierarchyDeletionPreviewItem | undefined> {
    if (!collection.hierarchy) {
      return undefined
    }

    const key = `${collection.slug}:${id}`
    if (path.has(key)) {
      throw new APIError('Cannot preview a circular hierarchy', 400)
    }
    if (visitedHierarchy.has(key)) {
      const topLevelItem = topLevelItems.get(key)
      if (path.size && topLevelItem) {
        topLevelItems.delete(key)
        return topLevelItem
      }
      return undefined
    }
    visitedHierarchy.add(key)

    const item: HierarchyDeletionPreviewItem = {
      action: deletionMode === 'delete' ? 'delete' : needsTrash ? 'trash' : 'alreadyTrashed',
      children: [],
      collectionSlug: collection.slug,
      title: await cacheQuery(readCache.titles, `${collection.slug}:${id}`, () =>
        getReadableTitle({ id, collection, req }),
      ),
    }
    const nextPath = new Set(path).add(key)
    const childWhere = { [collection.hierarchy.parentFieldName]: { equals: id } }
    const children = await cacheQuery(
      readCache.documents,
      JSON.stringify([collection.slug, true, childWhere]),
      () => findStoredAndDraftMatches({ collection, req, where: childWhere }),
    )

    for (const child of children.values()) {
      const nested = await buildPreviewTree({
        id: child.id,
        collection,
        deletionMode,
        needsTrash: child.needsTrash,
        path: nextPath,
      })
      if (nested) {
        item.children.push(nested)
      }
    }

    for (const [collectionSlug, { fieldName, hasMany }] of Object.entries(
      collection.hierarchy.relatedCollections,
    )) {
      const relatedCollection = req.payload.collections[collectionSlug]?.config
      if (!relatedCollection) {
        continue
      }
      if (hasMany) {
        continue
      }
      const assigned = await cacheQuery(
        readCache.assignedDocuments,
        JSON.stringify([relatedCollection.slug, fieldName, id]),
        () => findAssignedDocuments({ id, collection: relatedCollection, fieldName, req }),
      )

      for (const doc of assigned.values()) {
        const assignedKey = `${collectionSlug}:${doc.id}`
        const action =
          deletionMode === 'delete' || !relatedCollection.trash
            ? 'delete'
            : doc.needsTrash
              ? 'trash'
              : 'alreadyTrashed'
        if (action === 'alreadyTrashed') {
          continue
        }
        const existing = previewedAssignedItems.get(assignedKey)
        if (existing) {
          continue
        }
        const assignedItem: HierarchyDeletionPreviewItem | undefined = relatedCollection.hierarchy
          ? await buildPreviewTree({
              id: doc.id,
              collection: relatedCollection,
              deletionMode: action,
              needsTrash: doc.needsTrash,
              path: nextPath,
            })
          : {
              action,
              children: [],
              collectionSlug,
              title: await cacheQuery(readCache.titles, `${collectionSlug}:${doc.id}`, () =>
                getReadableTitle({ id: doc.id, collection: relatedCollection, req }),
              ),
            }
        if (!assignedItem) {
          continue
        }
        previewedAssignedItems.set(assignedKey, assignedItem)
        item.children.push(assignedItem)
      }
    }

    return item
  }

  for (const [collectionSlug, selection] of Object.entries(selections)) {
    const collection = req.payload.collections[collectionSlug]?.config
    if (!collection) {
      continue
    }

    const deletionMode = permanentlyDelete || !collection.trash ? 'delete' : 'trash'
    const trashData = deletionMode === 'trash' ? { deletedAt: new Date().toISOString() } : undefined

    const selectionWhere: Where = selection.all
      ? viewType === 'trash'
        ? { deletedAt: { exists: true } }
        : { id: { not_equals: '' } }
      : viewType === 'trash'
        ? { and: [{ id: { in: selection.ids ?? [] } }, { deletedAt: { exists: true } }] }
        : { id: { in: selection.ids ?? [] } }
    const rootWhere = mergeListSearchAndWhere({
      collectionConfig: collection,
      search: search ?? '',
      where: selection.all && where ? { and: [selectionWhere, where] } : selectionWhere,
    })
    const roots = await cacheQuery(
      readCache.documents,
      JSON.stringify([collection.slug, false, rootWhere]),
      () => findStoredAndDraftMatches({ collection, overrideAccess: false, req, where: rootWhere }),
    )

    for (const root of roots.values()) {
      const deleteAccess = await executeAccess(
        { id: bulk ? undefined : root.id, slug: collectionSlug, data: trashData, req },
        collection.access.delete,
      )
      const updateAccess = trashData
        ? await executeAccess(
            { id: bulk ? undefined : root.id, slug: collectionSlug, data: trashData, req },
            collection.access.update,
          )
        : true
      const allowedRoot = await req.payload.db.findOne({
        collection: collectionSlug,
        locale: req.locale!,
        req,
        where: combineQueries(
          combineQueries({ id: { equals: root.id } }, deleteAccess),
          updateAccess,
        ),
      })
      if (!allowedRoot) {
        throw new Forbidden(req.t)
      }

      const item: HierarchyDeletionPreviewItem | undefined = collection.hierarchy
        ? await buildPreviewTree({
            id: root.id,
            collection,
            deletionMode,
            needsTrash: root.needsTrash,
            path: new Set(),
          })
        : {
            action: deletionMode,
            children: [],
            collectionSlug,
            title: await cacheQuery(readCache.titles, `${collectionSlug}:${root.id}`, () =>
              getReadableTitle({ id: root.id, collection, req }),
            ),
          }
      if (item) {
        topLevelItems.set(`${collectionSlug}:${root.id}`, item)
      }
    }
  }

  return [...topLevelItems.values()]
}

export async function getHierarchyDeletionPreview(
  args: Args,
): Promise<HierarchyDeletionPreviewItem[]> {
  return buildHierarchyDeletionPreview({ ...args, readCache: createPreviewReadCache() })
}

export async function getHierarchyDeletionPreviews({
  req,
  requestsByMode,
}: {
  req: PayloadRequest
  requestsByMode: HierarchyDeletionPreviewRequestsByMode
}): Promise<HierarchyDeletionPreviewModes> {
  const readCache = createPreviewReadCache()
  const [trashResult, permanentResult] = await Promise.allSettled([
    buildHierarchyDeletionPreview({ ...requestsByMode.trash, readCache, req }),
    buildHierarchyDeletionPreview({ ...requestsByMode.permanent, readCache, req }),
  ])
  const toMode = (
    result: PromiseSettledResult<HierarchyDeletionPreviewItem[]>,
  ): HierarchyDeletionPreviewMode =>
    result.status === 'fulfilled'
      ? { items: result.value, status: 'ready' }
      : { items: [], status: 'error' }

  return { permanent: toMode(permanentResult), trash: toMode(trashResult) }
}
