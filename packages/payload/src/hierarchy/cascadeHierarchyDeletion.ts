import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { APIError } from '../errors/APIError.js'
import { shareFileOperationScope } from '../uploads/fileVersioning/fileOperationManager.js'
import { generateDocumentKey } from '../utilities/generateDocumentKey.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { findHierarchyDeletionCandidates } from './findHierarchyDeletionCandidates.js'
import { beginHierarchyOperation } from './hierarchyOperationScope.js'

type Args = {
  collection: SanitizedCollectionConfig
  deletedAt?: string
  id: number | string
  overrideAccess?: boolean
  overrideLock?: boolean
  req: PayloadRequest
  traverseOnly?: boolean
}

export async function cascadeHierarchyTrash({
  wasTrashed,
  ...args
}: Args & { deletedAt: string; wasTrashed: boolean }) {
  if (wasTrashed) {
    if (!hasDraftsEnabled(args.collection)) {
      return
    }
    // The latest draft may be trashed while the stored document is still live.
    const stored = await args.req.payload.db.findOne<JsonObject & TypeWithID>({
      collection: args.collection.slug,
      joins: false,
      req: args.req,
      select: { deletedAt: true },
      where: { id: { equals: args.id } },
    })
    if (!stored || stored.deletedAt) {
      return
    }
  }
  await cascadeHierarchyDeletion(args)
}

/** Keep the current document active across both parent and single-value assignment edges. */
export async function cascadeHierarchyDeletion({
  id,
  collection,
  deletedAt,
  overrideAccess,
  overrideLock,
  req,
  traverseOnly = false,
}: Args): Promise<void> {
  if (!collection.hierarchy) {
    return
  }
  const scope = beginHierarchyOperation({ req })
  const rootKey = generateDocumentKey({ id, collectionSlug: collection.slug })
  const assertInactive = (key: string) => {
    if (scope.active.has(key)) {
      throw new APIError('Cannot cascade through a circular hierarchy', 400)
    }
  }

  async function visitRelatedDocuments({
    assignment,
    fieldName,
    related,
  }: {
    assignment: boolean
    fieldName: string
    related: SanitizedCollectionConfig
  }) {
    const collectionSlug = related.slug
    const action = deletedAt && related.trash ? 'trash' : 'delete'
    const discoveryReq = assignment ? isolateObjectProperty(req, 'locale') : req
    if (assignment) {
      discoveryReq.locale = 'all'
    }
    const candidates = await findHierarchyDeletionCandidates({
      collection: related,
      req: discoveryReq,
      trash: action === 'trash',
      where: { [fieldName]: { equals: id } },
    })

    for (const candidate of candidates) {
      const docKey = generateDocumentKey({ id: candidate.id, collectionSlug })
      assertInactive(docKey)
      if (scope.hasCompleted({ action, docKey })) {
        continue
      }

      if (action === 'trash' && !candidate.needsTrash) {
        // Trashed intermediaries still lead to live children. Their assignments stay untouched.
        if (!assignment) {
          await cascadeHierarchyDeletion({
            id: candidate.id,
            collection: related,
            deletedAt,
            overrideAccess,
            overrideLock,
            req,
            traverseOnly: true,
          })
          await scope.recordCompleted({ action, docKey })
        }
        continue
      }

      const childReq = isolateObjectProperty(req, ['context', 'fallbackLocale', 'file', 'locale'])
      childReq.context = { ...req.context }
      shareFileOperationScope({ owner: req, req: childReq })
      const options = {
        id: candidate.id,
        collection: collectionSlug,
        overrideAccess,
        overrideLock,
        req: childReq,
        trash: true,
        user: req.user,
      }
      if (action === 'trash') {
        // The update pipeline records only writes that actually applied deletedAt.
        await req.payload.update({ ...options, data: { deletedAt } })
      } else {
        await req.payload.delete(options)
        await scope.recordCompleted({ action, docKey })
      }
    }
  }

  assertInactive(rootKey)
  scope.active.add(rootKey)
  try {
    await visitRelatedDocuments({
      assignment: false,
      fieldName: collection.hierarchy.parentFieldName,
      related: collection,
    })
    if (traverseOnly) {
      return
    }
    for (const [slug, { fieldName, hasMany }] of Object.entries(
      collection.hierarchy.relatedCollections,
    )) {
      if (hasMany) {
        continue
      }
      const related = req.payload.collections[slug]?.config
      if (!related) {
        throw new Error(`Related collection "${slug}" was not found`)
      }
      await visitRelatedDocuments({ assignment: true, fieldName, related })
    }
  } finally {
    scope.active.delete(rootKey)
    scope.close()
  }
}
