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

type Document = { deletedAt?: string } & JsonObject & TypeWithID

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
  permanentlyDelete: boolean
  permanentlyDeleteAssignedDocuments?: boolean
  req: PayloadRequest
  search?: string
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
  where?: Where
}

function getLocalizedTitle({
  doc,
  fieldName,
}: {
  doc: Document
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

async function getVisibleTitle({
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
    const visibleDoc = doc as Document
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

async function findStoredAndLatest({
  collection,
  overrideAccess = true,
  req,
  where,
}: {
  collection: SanitizedCollectionConfig
  overrideAccess?: boolean
  req: PayloadRequest
  where: Where
}): Promise<Map<string, { id: number | string; needsTrash: boolean }>> {
  const findArgs = {
    collection: collection.slug,
    depth: 0,
    overrideAccess,
    pagination: false,
    req,
    select: { id: true, deletedAt: true } as const,
    showHiddenFields: true,
    sort: 'id',
    trash: true,
    where,
  }
  const stored = await req.payload.find(findArgs)
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.find({ ...findArgs, draft: true })
    : stored
  const documents = new Map<string, { id: number | string; needsTrash: boolean }>()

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
}): Promise<Map<string, { id: number | string; needsTrash: boolean }>> {
  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'
  const query = { collection: collection.slug, locale: 'all' as const, req: allLocalesReq }
  const where = { [fieldName]: { equals: id } }
  const stored = await req.payload.db.find<Document>({
    ...query,
    joins: false,
    limit: 0,
    pagination: false,
    where,
  })
  const latest = hasDraftsEnabled(collection)
    ? await req.payload.db.findVersions<Document>({
        ...query,
        limit: 0,
        pagination: false,
        where: {
          and: [appendVersionToQueryKey(where), { latest: { equals: true } }],
        },
      })
    : null
  const documents = new Map<string, { id: number | string; needsTrash: boolean }>()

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

export async function getHierarchyDeletionPreview({
  permanentlyDelete,
  permanentlyDeleteAssignedDocuments,
  req,
  search,
  selections,
  viewType,
  where,
}: Args): Promise<HierarchyDeletionPreviewItem[]> {
  const topLevelItems = new Map<string, HierarchyDeletionPreviewItem>()
  const visitedHierarchy = new Set<string>()
  const assignedItems = new Map<string, HierarchyDeletionPreviewItem>()

  async function visitHierarchy({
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
      title: await getVisibleTitle({ id, collection, req }),
    }
    const nextPath = new Set(path).add(key)
    const children = await findStoredAndLatest({
      collection,
      req,
      where: { [collection.hierarchy.parentFieldName]: { equals: id } },
    })

    for (const child of children.values()) {
      const nested = await visitHierarchy({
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
      const assigned = await findAssignedDocuments({
        id,
        collection: relatedCollection,
        fieldName,
        req,
      })

      for (const doc of assigned.values()) {
        const assignedKey = `${collectionSlug}:${doc.id}`
        const deleteAssignedPermanently =
          permanentlyDeleteAssignedDocuments && deletionMode === 'delete'
        const action =
          deleteAssignedPermanently || !relatedCollection.trash
            ? 'delete'
            : doc.needsTrash
              ? 'trash'
              : 'alreadyTrashed'
        const existing = assignedItems.get(assignedKey)
        if (existing) {
          continue
        }
        const assignedItem: HierarchyDeletionPreviewItem | undefined =
          relatedCollection.hierarchy && action !== 'alreadyTrashed'
            ? await visitHierarchy({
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
                title: await getVisibleTitle({ id: doc.id, collection: relatedCollection, req }),
              }
        if (!assignedItem) {
          continue
        }
        assignedItems.set(assignedKey, assignedItem)
        item.children.push(assignedItem)
      }
    }

    return item
  }

  for (const [collectionSlug, selection] of Object.entries(selections)) {
    const collection = req.payload.collections[collectionSlug]?.config
    if (!collection?.hierarchy) {
      continue
    }

    const selectionWhere: Where = selection.all
      ? viewType === 'trash'
        ? { deletedAt: { exists: true } }
        : { id: { not_equals: '' } }
      : viewType === 'trash'
        ? { and: [{ id: { in: selection.ids ?? [] } }, { deletedAt: { exists: true } }] }
        : { id: { in: selection.ids ?? [] } }
    const roots = await findStoredAndLatest({
      collection,
      overrideAccess: false,
      req,
      where: mergeListSearchAndWhere({
        collectionConfig: collection,
        search: search ?? '',
        where: selection.all && where ? { and: [selectionWhere, where] } : selectionWhere,
      }),
    })

    for (const root of roots.values()) {
      const deleteAccess = await executeAccess(
        { id: root.id, slug: collectionSlug, req },
        collection.access.delete,
      )
      const allowedRoot = await req.payload.db.findOne({
        collection: collectionSlug,
        locale: req.locale!,
        req,
        where: combineQueries({ id: { equals: root.id } }, deleteAccess),
      })
      if (!allowedRoot) {
        throw new Forbidden(req.t)
      }

      const item = await visitHierarchy({
        id: root.id,
        collection,
        deletionMode: permanentlyDelete ? 'delete' : 'trash',
        needsTrash: root.needsTrash,
        path: new Set(),
      })
      if (item) {
        topLevelItems.set(`${collectionSlug}:${root.id}`, item)
      }
    }
  }

  return [...topLevelItems.values()]
}
