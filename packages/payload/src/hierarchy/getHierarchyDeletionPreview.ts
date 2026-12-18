import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest, Where } from '../types/index.js'
import type { CandidateResult } from './getHierarchyDeletionPreviewCandidates.js'
import type { HierarchyDeletionCandidate } from './mergeHierarchyDeletionCandidates.js'

import { executeAccess } from '../auth/executeAccess.js'
import { combineQueries } from '../database/combineQueries.js'
import { Forbidden } from '../errors/Forbidden.js'
import { APIError, NotFound } from '../errors/index.js'
import { generateDocumentKey } from '../utilities/generateDocumentKey.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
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
const MAX_SCANNED_DOCUMENTS = 101

type ReadableDocument = {
  relationshipIDs: string[]
} & Pick<HierarchyDeletionPreviewItem, 'isTrashed' | 'title'>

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
  readableDocuments: Map<string, Promise<ReadableDocument | undefined>>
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
  draft,
  fieldName,
  req,
}: {
  collection: SanitizedCollectionConfig
  draft: boolean
  fieldName?: string
  id: number | string
  req: PayloadRequest
}): Promise<ReadableDocument | undefined> {
  const titleField = collection.admin.useAsTitle
  const localizedRelationship =
    fieldName && collection.flattenedFields.find((field) => field.name === fieldName)?.localized
  try {
    const readOptions = {
      id,
      collection: collection.slug,
      depth: 0,
      draft,
      overrideAccess: false,
      trash: true,
    }
    const doc = await req.payload.findByID({
      ...readOptions,
      req,
      select: {
        id: true,
        deletedAt: true,
        title: true,
        ...(fieldName && !localizedRelationship ? { [fieldName]: true } : {}),
        ...(titleField ? { [titleField]: true } : {}),
      },
    })
    const visibleDoc = doc as PreviewDocument
    // Only the assignment spans locales. Keep the display read in the editor's locale.
    const relationshipDoc =
      localizedRelationship && fieldName
        ? ((await req.payload.findByID({
            ...readOptions,
            locale: 'all',
            req: isolateObjectProperty(req, ['locale', 'fallbackLocale']),
            select: { [fieldName]: true },
          })) as PreviewDocument)
        : visibleDoc
    const link = fieldName ? relationshipDoc[fieldName] : undefined
    const values =
      localizedRelationship && link && typeof link === 'object' ? Object.values(link) : [link]
    const relationshipIDs = values
      .filter((value) => typeof value === 'string' || typeof value === 'number')
      .map(String)
    return {
      isTrashed: Boolean(collection.trash) && typeof visibleDoc.deletedAt === 'string',
      relationshipIDs,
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
  const itemsByDocumentKey = new Map<string, HierarchyDeletionPreviewItem>()
  const pendingOverflow: {
    branch: AsyncGenerator<string, void>
    omittedKey: string
    parent: HierarchyDeletionPreviewItem
  }[] = []
  const path = new Set<string>()
  const scannedDocuments = new Set<string>()
  let hasMoreRoots = false
  let hitTotalLimit = false

  function discoveryFinished() {
    return hitTotalLimit || scannedDocuments.size >= MAX_SCANNED_DOCUMENTS
  }

  async function checkRootAccess({
    id,
    collection,
    deletionMode,
    trashData,
  }: {
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    id: number | string
    trashData?: { deletedAt: string }
  }) {
    const args = { id, slug: collection.slug, data: trashData, req }
    const deleteAccess = await executeAccess(args, collection.access.delete)
    const updateAccess = trashData ? await executeAccess(args, collection.access.update) : true
    const allowed = await hasPreviewRootAccess({
      id,
      collection,
      deletionMode,
      req,
      where: combineQueries(combineQueries({ id: { equals: id } }, deleteAccess), updateAccess),
    })
    if (!allowed) {
      throw new Forbidden(req.t)
    }
  }

  async function placeCandidate({
    candidate,
    collection,
    deletionMode,
    relationship,
    trashData,
  }: {
    candidate: HierarchyDeletionCandidate
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    relationship?: { fieldName: string; parent: HierarchyDeletionPreviewItem }
    trashData?: { deletedAt: string }
  }): Promise<string | undefined> {
    const { id, needsTrash } = candidate
    const key = generateDocumentKey({ id, collectionSlug: collection.slug })
    const parent = relationship?.parent
    const existing = itemsByDocumentKey.get(key)
    // A selected root can move under a readable parent without using a second slot.
    if (existing && !parent) {
      if (!bulk) {
        await checkRootAccess({ id, collection, deletionMode, trashData })
      }
      return
    }
    if (existing && !path.has(key) && !topLevelItems.has(key)) {
      return
    }

    scannedDocuments.add(key)
    const fieldName = relationship?.fieldName
    const draft = hasDraftsEnabled(collection)
    const read = ({ draft, fieldName }: { draft: boolean; fieldName?: string }) =>
      cacheQuery(readCache.readableDocuments, JSON.stringify([key, fieldName, draft]), () =>
        getReadableDocument({ id, collection, draft, fieldName, req }),
      )
    const visible = await read({ draft, fieldName })
    if (!visible) {
      return
    }

    if (parent) {
      // A readable label alone can't authorize a link. Stored and latest
      // relationships can point to different parents.
      const matches = (doc: ReadableDocument | undefined) =>
        doc?.relationshipIDs.includes(String(parent.id)) &&
        (deletionMode === 'delete' || !needsTrash || !doc.isTrashed)
      if (!matches(visible) && !(draft && matches(await read({ draft: false, fieldName })))) {
        return
      }
    } else if (!bulk) {
      await checkRootAccess({ id, collection, deletionMode, trashData })
    }

    if (path.has(key)) {
      throw new APIError('Cannot preview a circular hierarchy', 400)
    }
    if (existing) {
      if (parent && parent.children.length < DEFAULT_CHILD_LIMIT) {
        topLevelItems.delete(key)
        parent.children.push(existing)
      }
      return
    }
    if (itemsByDocumentKey.size >= DEFAULT_TOTAL_LIMIT) {
      hitTotalLimit = true
      return
    }
    if (parent && parent.children.length >= DEFAULT_CHILD_LIMIT) {
      return key
    }
    if (!parent && topLevelItems.size >= DEFAULT_CHILD_LIMIT) {
      hasMoreRoots = true
      return
    }

    const item: HierarchyDeletionPreviewItem = {
      id,
      action: deletionMode === 'delete' ? 'delete' : needsTrash ? 'trash' : 'alreadyTrashed',
      children: [],
      collectionSlug: collection.slug,
      hasMoreChildren: false,
      isTrashed: visible.isTrashed,
      title: visible.title,
    }
    itemsByDocumentKey.set(key, item)
    if (parent) {
      parent.children.push(item)
    } else {
      topLevelItems.set(key, item)
    }

    if (collection.hierarchy && !discoveryFinished()) {
      path.add(key)
      const branch = scanBranch({ collection, deletionMode, item })
      const overflow = await branch.next()
      if (!overflow.done) {
        pendingOverflow.push({ branch, omittedKey: overflow.value, parent: item })
      }
      path.delete(key)
    }
  }

  // Pause at the first readable omission. If another selection later places it,
  // we can resume the same bounded child and assignment queries.
  async function* scanBranch({
    collection,
    deletionMode,
    item,
  }: {
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    item: HierarchyDeletionPreviewItem
  }): AsyncGenerator<string, void> {
    if (!collection.hierarchy) {
      return
    }
    const { id } = item
    const { parentFieldName, relatedCollections } = collection.hierarchy
    const childWhere = { [parentFieldName]: { equals: id } }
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
      limit: DEFAULT_CHILD_LIMIT + 1,
      scanLimit: MAX_SCANNED_DOCUMENTS,
    })
    for await (const candidate of children) {
      const omittedKey = await placeCandidate({
        candidate,
        collection,
        deletionMode,
        relationship: { fieldName: parentFieldName, parent: item },
      })
      if (omittedKey) {
        yield omittedKey
      }
      if (discoveryFinished()) {
        return
      }
    }

    // The cascade walks through trashed children without running their update hook.
    if (item.action === 'alreadyTrashed') {
      return
    }
    for (const [collectionSlug, { fieldName, hasMany }] of Object.entries(relatedCollections)) {
      const relatedCollection = req.payload.collections[collectionSlug]?.config
      if (!relatedCollection || hasMany) {
        continue
      }
      const onlyUntrashed = deletionMode === 'trash' && Boolean(relatedCollection.trash)
      const assigned = readPreviewCandidateBatches({
        getBatch: ({ excludedIDs, limit }) =>
          cacheQuery(
            readCache.assignedDocuments,
            JSON.stringify([collectionSlug, fieldName, id, onlyUntrashed, limit, excludedIDs]),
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
        limit: DEFAULT_CHILD_LIMIT - item.children.length + 1,
        scanLimit: MAX_SCANNED_DOCUMENTS,
      })
      for await (const candidate of assigned) {
        const omittedKey = await placeCandidate({
          candidate,
          collection: relatedCollection,
          deletionMode: onlyUntrashed ? 'trash' : 'delete',
          relationship: { fieldName, parent: item },
        })
        if (omittedKey) {
          yield omittedKey
        }
        if (discoveryFinished()) {
          return
        }
      }
    }
  }

  for (const [collectionSlug, selection] of Object.entries(selections)) {
    if (hasMoreRoots || discoveryFinished()) {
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
      explicitIDs: !selection.all,
      req,
      search,
      trashData,
      viewType,
      where: selection.all && where ? { and: [selectionWhere, where] } : selectionWhere,
    })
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
      limit: DEFAULT_CHILD_LIMIT + 1,
      scanLimit: MAX_SCANNED_DOCUMENTS,
    })

    for await (const candidate of roots) {
      await placeCandidate({ candidate, collection, deletionMode, trashData })
      if (hasMoreRoots || discoveryFinished()) {
        break
      }
    }
  }

  for (const { branch, omittedKey, parent } of pendingOverflow) {
    if (itemsByDocumentKey.has(omittedKey)) {
      const nextOmission = await branch.next()
      parent.hasMoreChildren = !nextOmission.done
    } else {
      parent.hasMoreChildren = true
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
