import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'
import type { HierarchyDeletionCandidate } from './mergeHierarchyDeletionCandidates.js'

import { APIError } from '../errors/index.js'
import { shareFileOperationScope } from '../uploads/fileVersioning/fileOperationManager.js'
import { generateDocumentKey } from '../utilities/generateDocumentKey.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { beginHierarchyOperation } from './hierarchyOperationScope.js'
import { mergeHierarchyDeletionCandidates } from './mergeHierarchyDeletionCandidates.js'

type FindHierarchyChildrenArgs = {
  collection: SanitizedCollectionConfig
  id: number | string
  parentFieldName: string
  req: PayloadRequest
}

type DeletionAction =
  | { action: 'delete'; deletedAt?: never }
  | { action: 'trash'; deletedAt: string }

type Args = { overrideAccess?: boolean; overrideLock?: boolean } & DeletionAction &
  FindHierarchyChildrenArgs

async function findHierarchyChildren({
  id,
  collection,
  parentFieldName,
  req,
}: FindHierarchyChildrenArgs): Promise<HierarchyDeletionCandidate[]> {
  const childFindOptions = {
    collection: collection.slug,
    depth: 0,
    overrideAccess: true,
    pagination: false,
    req,
    select: { id: true, deletedAt: true } as const,
    sort: 'id',
    trash: true,
    where: { [parentFieldName]: { equals: id } },
  }
  const storedChildren = (await req.payload.find(childFindOptions)).docs
  const draftViewChildren = hasDraftsEnabled(collection)
    ? (await req.payload.find({ ...childFindOptions, draft: true })).docs
    : []
  const children = mergeHierarchyDeletionCandidates({
    documents: [...storedChildren, ...draftViewChildren],
  })

  return [...children.values()]
}

/**
 * Deletes or trashes descendants linked through stored or latest draft parent relationships.
 * The caller handles the starting document. Trash also traverses already-trashed children.
 */
export async function cascadeHierarchyDescendants({
  id,
  action,
  collection,
  deletedAt,
  overrideAccess,
  overrideLock,
  parentFieldName,
  req,
}: Args): Promise<void> {
  const docKey = generateDocumentKey({ id, collectionSlug: collection.slug })
  const pathFromContext = req.context._payloadHierarchyCascadePath
  const ancestorDocKeys = Array.isArray(pathFromContext)
    ? pathFromContext.filter((value): value is string => typeof value === 'string')
    : []

  if (ancestorDocKeys.includes(docKey)) {
    throw new APIError('Cannot cascade through a circular hierarchy', 400)
  }
  const cascadePath = [...ancestorDocKeys, docKey]

  const hierarchyScope = beginHierarchyOperation({ req })

  try {
    const childReq = isolateObjectProperty(req, 'context')
    childReq.context = { ...req.context, _payloadHierarchyCascadePath: cascadePath }
    shareFileOperationScope({ owner: req, req: childReq })

    const children = await findHierarchyChildren({ id, collection, parentFieldName, req })

    for (const child of children) {
      const childDocKey = generateDocumentKey({
        id: child.id,
        collectionSlug: collection.slug,
      })
      // Check the active path before completed work so a circular published/draft
      // union still fails instead of silently cutting the cycle.
      if (cascadePath.includes(childDocKey)) {
        throw new APIError('Cannot cascade through a circular hierarchy', 400)
      }

      if (hierarchyScope.hasCompleted({ action, docKey: childDocKey })) {
        continue
      }

      if (action === 'trash') {
        if (child.needsTrash) {
          // The child's hierarchy hook owns traversal when it is updated.
          await req.payload.update({
            id: child.id,
            collection: collection.slug,
            data: { deletedAt },
            overrideAccess,
            overrideLock,
            req: childReq,
            trash: true,
            user: req.user,
          })
        } else {
          // No update hook runs for an already-trashed child, so walk through it directly.
          await cascadeHierarchyDescendants({
            id: child.id,
            action,
            collection,
            deletedAt,
            overrideAccess,
            overrideLock,
            parentFieldName,
            req: childReq,
          })
        }
      } else {
        await req.payload.delete({
          id: child.id,
          collection: collection.slug,
          overrideAccess,
          overrideLock,
          req: childReq,
          trash: true,
          user: req.user,
        })
      }
      await hierarchyScope.recordCompleted({ action, docKey: childDocKey })
    }
  } finally {
    hierarchyScope.close()
  }
}
