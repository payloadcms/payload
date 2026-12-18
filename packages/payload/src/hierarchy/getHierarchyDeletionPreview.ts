import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'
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
const PREVIEW_BATCH_SIZE = 26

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

export type HierarchyDeletionPreviewSelection = Record<string, { ids: (number | string)[] }>

type Args = {
  bulk?: boolean
  permanentlyDelete: boolean
  req: PayloadRequest
  selections: HierarchyDeletionPreviewSelection
  viewType?: 'trash'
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
        ...(fieldName ? { [fieldName]: true } : {}),
        ...(titleField ? { [titleField]: true } : {}),
      },
    })
    const visibleDoc = doc as PreviewDocument
    // Only the assignment spans locales. Keep the display read in the editor's locale.
    const link = fieldName ? visibleDoc[fieldName] : undefined
    const values =
      localizedRelationship && link && typeof link === 'object' ? Object.values(link) : [link]
    if (localizedRelationship && fieldName && req.locale !== 'all') {
      try {
        const localized = (await req.payload.findByID({
          ...readOptions,
          locale: 'all',
          req: isolateObjectProperty(req, ['locale', 'fallbackLocale']),
          select: { [fieldName]: true },
        })) as PreviewDocument
        const links = localized[fieldName]
        if (links && typeof links === 'object') {
          values.push(...Object.values(links))
        }
      } catch (error) {
        // Denying the supplemental read cannot revoke an already readable link.
        if (!(error instanceof Forbidden || error instanceof NotFound)) {
          throw error
        }
      }
    }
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

type CascadeNode = {
  children: Map<string, CascadeNode>
} & Omit<HierarchyDeletionPreviewItem, 'children' | 'hasMoreChildren'>

// Limit only the response. A document may be both selected and assigned, or
// reachable through multiple versions, so count it once wherever it fits.
function buildPreviewTree(roots: Map<string, CascadeNode>) {
  const topLevel = new Map<string, HierarchyDeletionPreviewItem>()
  const displayed = new Set<string>()
  const overflow = new Map<HierarchyDeletionPreviewItem, string[]>()
  let hitTotalLimit = false

  function place({
    key,
    node,
    parent,
  }: {
    key: string
    node: CascadeNode
    parent?: HierarchyDeletionPreviewItem
  }) {
    if (displayed.has(key)) {
      const root = topLevel.get(key)
      if (root && parent && parent.children.length < DEFAULT_CHILD_LIMIT) {
        topLevel.delete(key)
        parent.children.push(root)
      }
      return
    }
    if (displayed.size >= DEFAULT_TOTAL_LIMIT) {
      hitTotalLimit = true
      return
    }
    if (parent && parent.children.length >= DEFAULT_CHILD_LIMIT) {
      const omitted = overflow.get(parent) ?? []
      omitted.push(key)
      overflow.set(parent, omitted)
      return
    }
    if (!parent && topLevel.size >= DEFAULT_CHILD_LIMIT) {
      return
    }
    const item: HierarchyDeletionPreviewItem = { ...node, children: [], hasMoreChildren: false }
    displayed.add(key)
    if (parent) {
      parent.children.push(item)
    } else {
      topLevel.set(key, item)
    }
    for (const [childKey, child] of node.children) {
      place({ key: childKey, node: child, parent: item })
    }
  }
  for (const [key, node] of roots) {
    place({ key, node })
  }
  for (const [parent, keys] of overflow) {
    parent.hasMoreChildren = keys.some((key) => !displayed.has(key))
  }
  const hasMoreRoots = !hitTotalLimit && [...roots.keys()].some((key) => !displayed.has(key))
  return { hasMoreRoots, hitTotalLimit, items: [...topLevel.values()] }
}

async function buildHierarchyDeletionPreview({
  bulk = false,
  permanentlyDelete,
  readCache,
  req,
  selections,
  viewType,
}: { readCache: PreviewReadCache } & Args): Promise<{
  hasMoreRoots: boolean
  hitTotalLimit: boolean
  items: HierarchyDeletionPreviewItem[]
}> {
  const roots = new Map<string, CascadeNode>()
  const nodes = new Map<string, CascadeNode>()
  const path = new Set<string>()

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

  async function readCandidate({
    id,
    collection,
    deletionMode,
    needsTrash,
    relationship,
  }: {
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    relationship?: { fieldName: string; parent: CascadeNode }
  } & HierarchyDeletionCandidate) {
    const key = generateDocumentKey({ id, collectionSlug: collection.slug })
    const fieldName = relationship?.fieldName
    const draft = hasDraftsEnabled(collection)
    const read = ({ draft }: { draft: boolean }) =>
      cacheQuery(readCache.readableDocuments, JSON.stringify([key, fieldName, draft]), () =>
        getReadableDocument({ id, collection, draft, fieldName, req }),
      )
    const visible = await read({ draft })
    if (!relationship) {
      if (!visible && draft && deletionMode === 'delete') {
        return read({ draft: false })
      }
      return visible
    }

    // Authorize the incoming link independently of the preferred display label.
    const matches = (doc: ReadableDocument | undefined) =>
      doc?.relationshipIDs.includes(String(relationship.parent.id)) &&
      (deletionMode === 'delete' || !needsTrash || !doc.isTrashed)
    if (matches(visible)) {
      return visible
    }
    if (draft && (visible || deletionMode === 'delete')) {
      const stored = await read({ draft: false })
      if (matches(stored)) {
        return visible ?? stored
      }
    }
  }

  async function visitCandidate({
    candidate,
    collection,
    deletionMode,
    relationship,
    trashData,
  }: {
    candidate: HierarchyDeletionCandidate
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    relationship?: { fieldName: string; parent: CascadeNode }
    trashData?: { deletedAt: string }
  }): Promise<void> {
    const { id, needsTrash } = candidate
    const key = generateDocumentKey({ id, collectionSlug: collection.slug })
    const visible = await readCandidate({ id, collection, deletionMode, needsTrash, relationship })
    if (!visible) {
      return
    }
    if (!relationship && !bulk) {
      await checkRootAccess({ id, collection, deletionMode, trashData })
    }
    if (path.has(key)) {
      throw new APIError('Cannot preview a circular hierarchy', 400)
    }

    const action = deletionMode === 'delete' ? 'delete' : needsTrash ? 'trash' : 'alreadyTrashed'
    const existing = nodes.get(key)
    const item: CascadeNode = existing ?? {
      id,
      action,
      children: new Map(),
      collectionSlug: collection.slug,
      isTrashed: visible.isTrashed,
      title: visible.title,
    }
    const siblings = relationship ? relationship.parent.children : roots
    siblings.set(key, item)
    // A stronger action can reach assignments skipped by the earlier traversal.
    if (
      existing &&
      (existing.action === 'delete' || existing.action === action || action === 'alreadyTrashed')
    ) {
      return
    }
    item.action = action
    nodes.set(key, item)
    path.add(key)
    await visitBranch({ collection, deletionMode, item })
    path.delete(key)
  }

  async function visitBranch({
    collection,
    deletionMode,
    item,
  }: {
    collection: SanitizedCollectionConfig
    deletionMode: 'delete' | 'trash'
    item: CascadeNode
  }) {
    if (!collection.hierarchy) {
      return
    }
    const { id } = item
    const { parentFieldName, relatedCollections } = collection.hierarchy
    const where = { [parentFieldName]: { equals: id } }
    const children = readPreviewCandidateBatches({
      getBatch: ({ limit, page }) => {
        return cacheQuery(
          readCache.documents,
          JSON.stringify([collection.slug, true, where, limit, page]),
          () => findPreviewChildren({ collection, limit, page, req, where }),
        )
      },
      limit: PREVIEW_BATCH_SIZE,
    })
    for await (const candidate of children) {
      await visitCandidate({
        candidate,
        collection,
        deletionMode,
        relationship: { fieldName: parentFieldName, parent: item },
      })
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
        getBatch: ({ limit, page }) =>
          cacheQuery(
            readCache.assignedDocuments,
            JSON.stringify([collectionSlug, fieldName, id, onlyUntrashed, limit, page]),
            () =>
              findPreviewAssignments({
                id,
                collection: relatedCollection,
                fieldName,
                limit,
                onlyUntrashed,
                page,
                req,
              }),
          ),
        limit: PREVIEW_BATCH_SIZE,
      })
      for await (const candidate of assigned) {
        await visitCandidate({
          candidate,
          collection: relatedCollection,
          deletionMode: onlyUntrashed ? 'trash' : 'delete',
          relationship: { fieldName, parent: item },
        })
      }
    }
  }

  for (const [collectionSlug, selection] of Object.entries(selections)) {
    const collection = req.payload.collections[collectionSlug]?.config
    if (!collection) {
      continue
    }

    const deletionMode = permanentlyDelete || !collection.trash ? 'delete' : 'trash'
    const trashData = deletionMode === 'trash' ? { deletedAt: new Date().toISOString() } : undefined

    const where = await getPreviewRootWhere({
      bulk,
      collection,
      ids: selection.ids,
      req,
      trashData,
      viewType,
    })
    const singleByID = !bulk && selection.ids.length === 1
    const selected = readPreviewCandidateBatches({
      getBatch: ({ limit, page }) => {
        return cacheQuery(
          readCache.documents,
          JSON.stringify([collection.slug, deletionMode, singleByID, where, limit, page]),
          () =>
            findPreviewRoots({
              byID: singleByID,
              collection,
              deletionMode,
              limit,
              page,
              req,
              where,
            }),
        )
      },
      limit: PREVIEW_BATCH_SIZE,
    })

    for await (const candidate of selected) {
      await visitCandidate({ candidate, collection, deletionMode, trashData })
    }
  }

  return buildPreviewTree(roots)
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
