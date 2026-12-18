import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/index.js'
import { shareFileOperationScope } from '../uploads/fileVersioning/fileOperationManager.js'
import { generateDocumentKey } from '../utilities/generateDocumentKey.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { beginHierarchyOperation } from './hierarchyOperationScope.js'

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

type HierarchyChild = { id: number | string; needsTrash: boolean }

async function findHierarchyChildren({
  id,
  collection,
  parentFieldName,
  req,
}: FindHierarchyChildrenArgs): Promise<HierarchyChild[]> {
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
  const children = new Map<string, HierarchyChild>()
  // Include children linked in either view. A trash cascade updates a child if either view is active.
  for (const child of [...storedChildren, ...draftViewChildren]) {
    const key = String(child.id)
    children.set(key, {
      id: child.id,
      needsTrash: children.get(key)?.needsTrash === true || !child.deletedAt,
    })
  }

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

      if (action === 'trash') {
        if (hierarchyScope.hasCompleted({ action: 'trash', docKey: childDocKey })) {
          continue
        }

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
        await hierarchyScope.recordCompleted({ action: 'trash', docKey: childDocKey })
      } else {
        if (hierarchyScope.hasCompleted({ action: 'delete', docKey: childDocKey })) {
          continue
        }
        await req.payload.delete({
          id: child.id,
          collection: collection.slug,
          overrideAccess,
          overrideLock,
          req: childReq,
          trash: true,
          user: req.user,
        })
        await hierarchyScope.recordCompleted({ action: 'delete', docKey: childDocKey })
      }
    }
  } finally {
    hierarchyScope.close()
  }
}
