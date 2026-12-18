import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { generateDocumentKey } from '../utilities/generateDocumentKey.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { beginHierarchyOperation } from './hierarchyOperationScope.js'

type RelatedDocument = JsonObject & TypeWithID

export async function handleHierarchyAssignmentsOnDelete({
  id,
  collection,
  deletedAt,
  overrideAccess,
  overrideLock,
  req,
}: {
  collection: SanitizedCollectionConfig
  deletedAt?: string
  id: number | string
  overrideAccess?: boolean
  overrideLock?: boolean
  req: PayloadRequest
}): Promise<void> {
  if (!collection.hierarchy || !Object.keys(collection.hierarchy.relatedCollections).length) {
    return
  }

  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'

  const hierarchyScope = beginHierarchyOperation({ req })
  try {
    for (const [collectionSlug, { fieldName, hasMany }] of Object.entries(
      collection.hierarchy.relatedCollections,
    )) {
      const relatedCollection = req.payload.collections[collectionSlug]?.config
      if (!relatedCollection) {
        throw new Error(`Related collection "${collectionSlug}" was not found`)
      }
      if (hasMany) {
        continue
      }

      const query = {
        collection: collectionSlug,
        locale: 'all' as const,
        req: allLocalesReq,
      }
      const where = { [fieldName]: { equals: id } }
      const relatedDocuments = await req.payload.db.find<RelatedDocument>({
        ...query,
        joins: false,
        limit: 0,
        pagination: false,
        where,
      })
      const latestVersions = hasDraftsEnabled(relatedCollection)
        ? await req.payload.db.findVersions<RelatedDocument>({
            ...query,
            limit: 0,
            pagination: false,
            where: {
              and: [appendVersionToQueryKey(where), { latest: { equals: true } }],
            },
          })
        : null

      const assignedDocuments = new Map<string, { id: number | string; needsTrash: boolean }>()
      for (const document of relatedDocuments.docs) {
        const key = String(document.id)
        assignedDocuments.set(key, {
          id: document.id,
          needsTrash: assignedDocuments.get(key)?.needsTrash === true || !document.deletedAt,
        })
      }
      for (const { parent, version } of latestVersions?.docs ?? []) {
        const key = String(parent)
        assignedDocuments.set(key, {
          id: parent,
          needsTrash: assignedDocuments.get(key)?.needsTrash === true || !version.deletedAt,
        })
      }

      for (const document of assignedDocuments.values()) {
        const action = relatedCollection.trash && deletedAt ? 'trash' : 'delete'
        const docKey = generateDocumentKey({ id: document.id, collectionSlug })
        if (hierarchyScope.hasCompleted({ action, docKey })) {
          continue
        }
        if (relatedCollection.trash && deletedAt) {
          if (!document.needsTrash) {
            continue
          }
          await req.payload.update({
            id: document.id,
            collection: collectionSlug,
            data: { deletedAt },
            overrideAccess,
            overrideLock,
            req,
            trash: true,
            user: req.user,
          })
        } else {
          await req.payload.delete({
            id: document.id,
            collection: collectionSlug,
            overrideAccess,
            overrideLock,
            req,
            trash: true,
            user: req.user,
          })
        }
        await hierarchyScope.recordCompleted({ action, docKey })
      }
    }
  } finally {
    hierarchyScope.close()
  }
}
