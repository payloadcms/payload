import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/index.js'
import { shareFileOperationScope } from '../uploads/fileVersioning/fileOperationManager.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { beginHierarchyOperation, getHierarchyDocumentIdentity } from './hierarchyOperationScope.js'

type Args = {
  collection: SanitizedCollectionConfig
  deletedAt?: string
  id: number | string
  overrideAccess?: boolean
  parentFieldName: string
  req: PayloadRequest
}

export async function cascadeHierarchyDescendants({
  id,
  collection,
  deletedAt,
  overrideAccess,
  parentFieldName,
  req,
}: Args): Promise<void> {
  const identity = getHierarchyDocumentIdentity({ id, collectionSlug: collection.slug })
  const path = req.context._payloadHierarchyDeletionPath
  const ancestors = Array.isArray(path)
    ? path.filter((value): value is string => typeof value === 'string')
    : []

  if (ancestors.includes(identity)) {
    throw new APIError('Cannot cascade through a circular hierarchy', 400)
  }

  const hierarchyScope = beginHierarchyOperation({ req })
  const { state } = hierarchyScope

  try {
    if (deletedAt && state.traversedTrash.has(identity)) {
      return
    }

    const childReq = isolateObjectProperty(req, 'context')
    childReq.context = { ...req.context, _payloadHierarchyDeletionPath: [...ancestors, identity] }
    shareFileOperationScope({ owner: req, req: childReq })

    const childFindOptions = {
      collection: collection.slug,
      depth: 0,
      overrideAccess: true,
      pagination: false,
      req,
      select: { id: true, deletedAt: true } as const,
      showHiddenFields: true,
      sort: 'id',
      trash: true,
      where: { [parentFieldName]: { equals: id } },
    }
    const stored = await req.payload.find(childFindOptions)
    const latest = hasDraftsEnabled(collection)
      ? await req.payload.find({ ...childFindOptions, draft: true })
      : stored
    const children = new Map<string, { id: number | string; needsTrash: boolean }>()
    for (const child of [...stored.docs, ...latest.docs]) {
      const key = String(child.id)
      children.set(key, {
        id: child.id,
        needsTrash: children.get(key)?.needsTrash === true || !child.deletedAt,
      })
    }

    for (const child of children.values()) {
      const childIdentity = getHierarchyDocumentIdentity({
        id: child.id,
        collectionSlug: collection.slug,
      })
      // Check the active path before completed work so a circular published/draft
      // union still fails instead of silently cutting the cycle.
      if ([...ancestors, identity].includes(childIdentity)) {
        throw new APIError('Cannot cascade through a circular hierarchy', 400)
      }

      if (deletedAt) {
        if (state.trashed.has(childIdentity)) {
          continue
        }

        if (child.needsTrash) {
          await req.payload.update({
            id: child.id,
            collection: collection.slug,
            data: { deletedAt },
            overrideAccess,
            req: childReq,
            trash: true,
            user: req.user,
          })
        }
        // Traverse explicitly: an already-trashed latest draft prevents the
        // beforeChange hook from recognizing a stored document's trash transition.
        await cascadeHierarchyDescendants({
          id: child.id,
          collection,
          deletedAt,
          overrideAccess,
          parentFieldName,
          req: childReq,
        })
        state.trashed.add(childIdentity)
      } else {
        if (state.deleted.has(childIdentity)) {
          continue
        }
        await req.payload.delete({
          id: child.id,
          collection: collection.slug,
          overrideAccess,
          req: childReq,
          trash: true,
          user: req.user,
        })
        state.deleted.add(childIdentity)
      }
    }
    if (deletedAt) {
      state.traversedTrash.add(identity)
    }
  } finally {
    hierarchyScope.close()
  }
}
