import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { updateDocument } from '../collections/operations/utilities/update.js'
import { APIError, NotFound } from '../errors/index.js'
import { shareFileOperationScope } from '../uploads/fileVersioning/fileOperationManager.js'
import { deepCopyObjectSimple } from '../utilities/deepCopyObject.js'
import { hasDraftsEnabled, hasLocalizeStatusEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { getLatestCollectionVersion } from '../versions/getLatestCollectionVersion.js'

type HierarchyDocument = JsonObject & TypeWithID

export async function promoteHierarchyChildren({
  id: removedDocumentID,
  collection,
  parentFieldName,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  parentFieldName: string
  req: PayloadRequest
}): Promise<Set<number | string>> {
  const allLocalesReq = isolateObjectProperty(req, 'locale')

  allLocalesReq.locale = 'all'
  shareFileOperationScope({ owner: req, req: allLocalesReq })

  const hasDrafts = hasDraftsEnabled(collection)
  const query = {
    collection: collection.slug,
    joins: false as const,
    locale: 'all',
    req: allLocalesReq,
  }
  const where = { [parentFieldName]: { equals: removedDocumentID } }
  const storedChildren = await req.payload.db.find<HierarchyDocument>({
    ...query,
    limit: 0,
    pagination: false,
    where,
  })
  const latestVersionChildren = hasDrafts
    ? await req.payload.db.queryDrafts<HierarchyDocument>({
        ...query,
        limit: 0,
        pagination: false,
        where: appendVersionToQueryKey(where),
      })
    : storedChildren
  const childIDs = new Map(
    [...storedChildren.docs, ...latestVersionChildren.docs].map((child) => [
      String(child.id),
      child.id,
    ]),
  )

  if (!childIDs.size) {
    return new Set()
  }

  if (hasLocalizeStatusEnabled(collection)) {
    throw new APIError(
      'Hierarchy children cannot be reparented during deletion when localized draft status is enabled.',
      400,
    )
  }

  const parentQuery = { ...query, where: { id: { equals: removedDocumentID } } }
  const storedParent = await req.payload.db.findOne<HierarchyDocument>(parentQuery)

  if (!storedParent) {
    throw new NotFound(req.t)
  }

  const latestParent = hasDrafts
    ? await getLatestCollectionVersion<HierarchyDocument>({
        id: removedDocumentID,
        config: collection,
        payload: req.payload,
        query: parentQuery,
        req: allLocalesReq,
      })
    : storedParent

  for (const childID of childIDs.values()) {
    if (!hasDrafts) {
      await req.payload.update({
        id: childID,
        collection: collection.slug,
        data: { [parentFieldName]: storedParent[parentFieldName] ?? null },
        depth: 0,
        locale: 'all',
        overrideAccess: true,
        req: allLocalesReq,
        trash: true,
        user: req.user,
      })
      continue
    }

    const childQuery = { ...query, where: { id: { equals: childID } } }
    const storedChild = await req.payload.db.findOne<HierarchyDocument>(childQuery)
    const latestChild = await getLatestCollectionVersion<HierarchyDocument>({
      id: childID,
      config: collection,
      payload: req.payload,
      query: childQuery,
      req: allLocalesReq,
    })

    if (!storedChild || !latestChild) {
      throw new NotFound(req.t)
    }

    const storedSnapshot = deepCopyObjectSimple(storedChild)
    const latestSnapshot = deepCopyObjectSimple(latestChild)
    const storedChildNeedsReparenting =
      storedSnapshot[parentFieldName] != null &&
      String(storedSnapshot[parentFieldName]) === String(removedDocumentID)
    const hasPendingDraft = latestSnapshot._status === 'draft'

    if (storedChildNeedsReparenting) {
      await saveChildSnapshotWithParent({
        collection,
        doc: storedSnapshot,
        draft: false,
        parentFieldName,
        parentID: storedParent[parentFieldName] ?? null,
        req: allLocalesReq,
      })
    }

    if (hasPendingDraft) {
      const draftChildNeedsReparenting =
        latestSnapshot[parentFieldName] != null &&
        String(latestSnapshot[parentFieldName]) === String(removedDocumentID)

      if (storedChildNeedsReparenting || draftChildNeedsReparenting) {
        await saveChildSnapshotWithParent({
          collection,
          doc: latestSnapshot,
          draft: true,
          parentFieldName,
          parentID: draftChildNeedsReparenting
            ? (latestParent?.[parentFieldName] ?? null)
            : (latestSnapshot[parentFieldName] ?? null),
          req: allLocalesReq,
        })
      }
    }
  }

  return new Set(childIDs.values())
}

async function saveChildSnapshotWithParent({
  collection,
  doc,
  draft,
  parentFieldName,
  parentID,
  req,
}: {
  collection: SanitizedCollectionConfig
  doc: HierarchyDocument
  draft: boolean
  parentFieldName: string
  parentID: unknown
  req: PayloadRequest
}) {
  const previousLatestVersions = await req.payload.db.findVersions({
    collection: collection.slug,
    limit: 0,
    pagination: false,
    req,
    select: { id: true },
    where: {
      and: [
        { parent: { equals: doc.id } },
        { latest: { equals: true } },
        { updatedAt: { less_than_equal: new Date().toISOString() } },
      ],
    },
  })
  const result = await updateDocument({
    id: doc.id,
    autosave: false,
    collectionConfig: collection,
    config: req.payload.config,
    data: { [parentFieldName]: parentID },
    depth: 0,
    docWithLocales: doc,
    draftArg: draft,
    fallbackLocale: req.fallbackLocale!,
    filesToUpload: [],
    locale: 'all',
    overrideAccess: true,
    overrideLock: false,
    payload: req.payload,
    publishAllLocales: false,
    req,
    select: undefined!,
    shouldManageLocalFiles: false,
    showHiddenFields: true,
    validateOnlySubmittedFields: true,
  })

  for (const version of previousLatestVersions.docs) {
    await req.payload.db.updateVersion({
      id: version.id,
      collection: collection.slug,
      req,
      returning: false,
      versionData: { latest: false, updatedAt: null },
    })
  }

  return result
}
