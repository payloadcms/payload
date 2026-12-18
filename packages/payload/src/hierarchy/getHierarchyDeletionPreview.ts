import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type { CandidateResult } from './getHierarchyDeletionPreviewCandidates.js'

import { executeAccess } from '../auth/executeAccess.js'
import { combineQueries } from '../database/combineQueries.js'
import { Forbidden } from '../errors/Forbidden.js'
import { APIError, NotFound } from '../errors/index.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import {
  findPreviewAssignments,
  findPreviewChildren,
  findPreviewRoots,
  getPreviewRootWhere,
  hasPreviewRootAccess,
  readPreviewCandidateBatches,
} from './getHierarchyDeletionPreviewCandidates.js'

type PreviewDocument = { deletedAt?: string } & JsonObject & TypeWithID

const DEFAULT_CHILD_LIMIT = 25
const DEFAULT_TOTAL_LIMIT = 100

export type HierarchyDeletionPreviewItem = {
  action: 'alreadyTrashed' | 'delete' | 'trash'
  children: HierarchyDeletionPreviewItem[]
  collectionSlug: string
  hasMoreChildren: boolean
  id: number | string
  isTrashed: boolean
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
  hasMoreRoots: boolean
  hitTotalLimit: boolean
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

type PreviewReadCache = {
  assignedDocuments: Map<string, Promise<CandidateResult>>
  documents: Map<string, Promise<CandidateResult>>
  readableDocuments: Map<
    string,
    Promise<Pick<HierarchyDeletionPreviewItem, 'isTrashed' | 'title'> | undefined>
  >
}

function createPreviewReadCache(): PreviewReadCache {
  return { assignedDocuments: new Map(), documents: new Map(), readableDocuments: new Map() }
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

async function getReadableDocument({
  id,
  collection,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  req: PayloadRequest
}): Promise<Pick<HierarchyDeletionPreviewItem, 'isTrashed' | 'title'> | undefined> {
  const titleField = collection.admin.useAsTitle
  try {
    const doc = await req.payload.findByID({
      id,
      collection: collection.slug,
      depth: 0,
      draft: hasDraftsEnabled(collection),
      overrideAccess: false,
      req,
      select: {
        id: true,
        deletedAt: true,
        title: true,
        ...(titleField ? { [titleField]: true } : {}),
      },
      trash: true,
    })
    const visibleDoc = doc as PreviewDocument
    return {
      isTrashed: Boolean(collection.trash) && typeof visibleDoc.deletedAt === 'string',
      title:
        (titleField !== 'id' && titleField
          ? getLocalizedTitle({ doc: visibleDoc, fieldName: titleField })
          : null) ??
        getLocalizedTitle({ doc: visibleDoc, fieldName: 'title' }) ??
        getLocalizedTitle({ doc: visibleDoc, fieldName: 'id' }),
    }
  } catch (error) {
    if (error instanceof Forbidden || error instanceof NotFound) {
      return undefined
    }
    throw error
  }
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
}: { readCache: PreviewReadCache } & Args): Promise<{
  hasMoreRoots: boolean
  hitTotalLimit: boolean
  items: HierarchyDeletionPreviewItem[]
}> {
  const topLevelItems = new Map<string, HierarchyDeletionPreviewItem>()
  const visitedHierarchy = new Set<string>()
  const previewedAssignedItems = new Map<string, HierarchyDeletionPreviewItem>()
  const itemLimit = DEFAULT_TOTAL_LIMIT
  const topLevelLimit = DEFAULT_CHILD_LIMIT
  let itemCount = 0
  let hasMoreRoots = false
  let hitTotalLimit = false
  // Discovery can stop without a readable overflow document to report.
  let scanLimitReached = false

  async function checkOverflowCandidate({
    id,
    collection,
  }: {
    collection: SanitizedCollectionConfig
    id: number | string
  }): Promise<boolean> {
    const isAtTotalLimit = itemCount >= itemLimit
    if (isAtTotalLimit) {
      scanLimitReached = true
    } else {
      itemCount++
    }
    const key = `${collection.slug}:${id}`
    const readableDocument = await cacheQuery(readCache.readableDocuments, key, () =>
      getReadableDocument({ id, collection, req }),
    )
    if (isAtTotalLimit && readableDocument) {
      hitTotalLimit = true
    }
    return Boolean(readableDocument)
  }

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
    itemCount++

    const readableDocument = await cacheQuery(readCache.readableDocuments, key, () =>
      getReadableDocument({ id, collection, req }),
    )
    if (!readableDocument) {
      return undefined
    }

    const childLimit = DEFAULT_CHILD_LIMIT

    const item: HierarchyDeletionPreviewItem = {
      id,
      action: deletionMode === 'delete' ? 'delete' : needsTrash ? 'trash' : 'alreadyTrashed',
      children: [],
      collectionSlug: collection.slug,
      hasMoreChildren: false,
      ...readableDocument,
    }
    const nextPath = new Set(path).add(key)
    const childWhere = { [collection.hierarchy.parentFieldName]: { equals: id } }
    const remainingTotal = itemLimit - itemCount
    const childQueryLimit = Math.max(1, Math.min(childLimit, remainingTotal) + 1)
    const children = readPreviewCandidateBatches({
      getBatch: ({ excludedIDs, limit }) => {
        const where = excludedIDs.length
          ? combineQueries(childWhere, { id: { not_in: excludedIDs } })
          : childWhere
        return cacheQuery(
          readCache.documents,
          JSON.stringify([collection.slug, true, where, limit]),
          () => findPreviewChildren({ collection, limit, req, where }),
        )
      },
      limit: childQueryLimit,
      scanLimit: itemLimit + 1,
    })

    for await (const child of children) {
      if (itemCount >= itemLimit) {
        await checkOverflowCandidate({ id: child.id, collection })
        break
      }
      if (item.children.length >= childLimit) {
        item.hasMoreChildren = await checkOverflowCandidate({ id: child.id, collection })
        if (item.hasMoreChildren) {
          break
        }
        continue
      }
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
      if (scanLimitReached) {
        break
      }
    }

    if (item.hasMoreChildren || scanLimitReached) {
      return item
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
      const remainingChildren = childLimit - item.children.length
      const remainingTotal = itemLimit - itemCount
      const assignedQueryLimit = Math.max(1, Math.min(remainingChildren, remainingTotal) + 1)
      const onlyUntrashed = deletionMode === 'trash' && Boolean(relatedCollection.trash)
      const assigned = readPreviewCandidateBatches({
        getBatch: ({ excludedIDs, limit }) =>
          cacheQuery(
            readCache.assignedDocuments,
            JSON.stringify([
              relatedCollection.slug,
              fieldName,
              id,
              onlyUntrashed,
              limit,
              excludedIDs,
            ]),
            () =>
              findPreviewAssignments({
                id,
                collection: relatedCollection,
                excludedIDs,
                fieldName,
                limit,
                onlyUntrashed,
                req,
              }),
          ),
        limit: assignedQueryLimit,
        scanLimit: itemLimit + 1,
      })

      for await (const doc of assigned) {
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
        if (itemCount >= itemLimit) {
          await checkOverflowCandidate({ id: doc.id, collection: relatedCollection })
          break
        }
        if (item.children.length >= childLimit) {
          item.hasMoreChildren = await checkOverflowCandidate({
            id: doc.id,
            collection: relatedCollection,
          })
          if (item.hasMoreChildren) {
            break
          }
          continue
        }
        let assignedItem: HierarchyDeletionPreviewItem | undefined
        if (relatedCollection.hierarchy) {
          assignedItem = await buildPreviewTree({
            id: doc.id,
            collection: relatedCollection,
            deletionMode: action,
            needsTrash: doc.needsTrash,
            path: nextPath,
          })
        } else {
          itemCount++
          const readableDocument = await cacheQuery(readCache.readableDocuments, assignedKey, () =>
            getReadableDocument({ id: doc.id, collection: relatedCollection, req }),
          )
          if (!readableDocument) {
            continue
          }
          assignedItem = {
            id: doc.id,
            action,
            children: [],
            collectionSlug,
            hasMoreChildren: false,
            ...readableDocument,
          }
        }
        if (!assignedItem) {
          continue
        }
        previewedAssignedItems.set(assignedKey, assignedItem)
        item.children.push(assignedItem)
        if (scanLimitReached) {
          break
        }
      }
      if (item.hasMoreChildren || scanLimitReached) {
        break
      }
    }

    return item
  }

  for (const [collectionSlug, selection] of Object.entries(selections)) {
    if (hasMoreRoots || scanLimitReached) {
      break
    }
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
    const rootWhere = await getPreviewRootWhere({
      bulk,
      collection,
      req,
      search,
      trashData,
      where: selection.all && where ? { and: [selectionWhere, where] } : selectionWhere,
    })
    const remainingRoots = topLevelLimit - topLevelItems.size
    const remainingTotal = itemLimit - itemCount
    const rootQueryLimit = Math.max(1, Math.min(remainingRoots, remainingTotal) + 1)
    const roots = readPreviewCandidateBatches({
      getBatch: ({ excludedIDs, limit }) => {
        const where = excludedIDs.length
          ? combineQueries(rootWhere, { id: { not_in: excludedIDs } })
          : rootWhere
        return cacheQuery(
          readCache.documents,
          JSON.stringify([collection.slug, deletionMode, where, limit]),
          () => findPreviewRoots({ collection, deletionMode, limit, req, where }),
        )
      },
      limit: rootQueryLimit,
      scanLimit: itemLimit + 1,
    })

    for await (const root of roots) {
      if (itemCount >= itemLimit) {
        await checkOverflowCandidate({ id: root.id, collection })
        break
      }
      if (topLevelItems.size >= topLevelLimit) {
        hasMoreRoots = await checkOverflowCandidate({ id: root.id, collection })
        if (hasMoreRoots) {
          break
        }
        continue
      }
      // Unreadable roots must not expose their write-access outcome.
      const readableDocument = await cacheQuery(
        readCache.readableDocuments,
        `${collectionSlug}:${root.id}`,
        () => getReadableDocument({ id: root.id, collection, req }),
      )
      if (!readableDocument) {
        itemCount++
        continue
      }
      if (!bulk) {
        const deleteAccess = await executeAccess(
          { id: root.id, slug: collectionSlug, data: trashData, req },
          collection.access.delete,
        )
        const updateAccess = trashData
          ? await executeAccess(
              { id: root.id, slug: collectionSlug, data: trashData, req },
              collection.access.update,
            )
          : true
        const allowedRoot = await hasPreviewRootAccess({
          id: root.id,
          collection,
          deletionMode,
          req,
          where: combineQueries(
            combineQueries({ id: { equals: root.id } }, deleteAccess),
            updateAccess,
          ),
        })
        if (!allowedRoot) {
          throw new Forbidden(req.t)
        }
      }

      let item: HierarchyDeletionPreviewItem | undefined
      if (collection.hierarchy) {
        item = await buildPreviewTree({
          id: root.id,
          collection,
          deletionMode,
          needsTrash: root.needsTrash,
          path: new Set(),
        })
      } else {
        itemCount++
        item = {
          id: root.id,
          action: deletionMode,
          children: [],
          collectionSlug,
          hasMoreChildren: false,
          ...readableDocument,
        }
      }
      if (item) {
        topLevelItems.set(`${collectionSlug}:${root.id}`, item)
      }
      if (scanLimitReached) {
        break
      }
    }
  }

  return { hasMoreRoots, hitTotalLimit, items: [...topLevelItems.values()] }
}

export async function getHierarchyDeletionPreview(
  args: Args,
): Promise<HierarchyDeletionPreviewItem[]> {
  const { items } = await buildHierarchyDeletionPreview({
    ...args,
    readCache: createPreviewReadCache(),
  })
  return items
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
    result: PromiseSettledResult<Awaited<ReturnType<typeof buildHierarchyDeletionPreview>>>,
  ): HierarchyDeletionPreviewMode =>
    result.status === 'fulfilled'
      ? { ...result.value, status: 'ready' }
      : { hasMoreRoots: false, hitTotalLimit: false, items: [], status: 'error' }

  return { permanent: toMode(permanentResult), trash: toMode(trashResult) }
}
