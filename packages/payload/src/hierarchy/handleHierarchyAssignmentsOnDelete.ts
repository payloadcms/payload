import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'

type RelatedDocument = JsonObject & TypeWithID

function removeReference({ id, value }: { id: number | string; value: unknown }): unknown {
  if (Array.isArray(value)) {
    return value.filter((item) =>
      typeof item === 'object' && item !== null && 'id' in item ? item.id !== id : item !== id,
    )
  }

  if (value && typeof value === 'object') {
    if ('id' in value) {
      return value.id === id ? null : value
    }

    return Object.fromEntries(
      Object.entries(value).map(([locale, localizedValue]) => [
        locale,
        removeReference({ id, value: localizedValue }),
      ]),
    )
  }

  return value === id ? null : value
}

export async function handleHierarchyAssignmentsOnDelete({
  id,
  collection,
  deletedAt,
  overrideAccess,
  req,
}: {
  collection: SanitizedCollectionConfig
  deletedAt?: string
  id: number | string
  overrideAccess?: boolean
  req: PayloadRequest
}): Promise<void> {
  if (!collection.hierarchy || !Object.keys(collection.hierarchy.relatedCollections).length) {
    return
  }

  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'

  for (const [collectionSlug, { fieldName, hasMany }] of Object.entries(
    collection.hierarchy.relatedCollections,
  )) {
    const relatedCollection = req.payload.collections[collectionSlug]?.config
    if (!relatedCollection) {
      throw new Error(`Related collection "${collectionSlug}" was not found`)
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

    if (!hasMany) {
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
        if (relatedCollection.trash) {
          if (document.needsTrash) {
            await req.payload.update({
              id: document.id,
              collection: collectionSlug,
              data: { deletedAt: deletedAt ?? new Date().toISOString() },
              overrideAccess,
              req,
              trash: true,
              user: req.user,
            })
          }
        } else {
          await req.payload.delete({
            id: document.id,
            collection: collectionSlug,
            overrideAccess,
            req,
            trash: true,
            user: req.user,
          })
        }
      }
      continue
    }

    for (const document of relatedDocuments.docs) {
      await req.payload.db.updateOne({
        id: document.id,
        collection: collectionSlug,
        data: {
          [fieldName]: removeReference({ id, value: document[fieldName] }),
          ...(document.updatedAt ? { updatedAt: document.updatedAt } : {}),
        },
        locale: 'all',
        req: allLocalesReq,
        returning: false,
      })
    }

    for (const version of latestVersions?.docs ?? []) {
      await req.payload.db.updateVersion({
        id: version.id,
        collection: collectionSlug,
        req: allLocalesReq,
        returning: false,
        versionData: {
          updatedAt: version.updatedAt,
          version: {
            ...version.version,
            [fieldName]: removeReference({ id, value: version.version[fieldName] }),
          },
        },
      })
    }
  }
}
