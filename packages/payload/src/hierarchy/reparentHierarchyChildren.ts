import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { JsonObject, PayloadRequest } from '../types/index.js'

import { NotFound } from '../errors/index.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { isolateObjectProperty } from '../utilities/isolateObjectProperty.js'
import { appendVersionToQueryKey } from '../versions/drafts/appendVersionToQueryKey.js'
import { getLatestCollectionVersion } from '../versions/getLatestCollectionVersion.js'

type HierarchyDocument = JsonObject & TypeWithID

export async function reparentHierarchyChildren({
  id: removedDocumentID,
  collection,
  parentFieldName,
  req,
}: {
  collection: SanitizedCollectionConfig
  id: number | string
  parentFieldName: string
  req: PayloadRequest
}): Promise<void> {
  const allLocalesReq = isolateObjectProperty(req, 'locale')
  allLocalesReq.locale = 'all'

  const allLocalesQuery = {
    collection: collection.slug,
    locale: 'all',
    req: allLocalesReq,
  }
  const childWhere = { [parentFieldName]: { equals: removedDocumentID } }
  const hasDrafts = hasDraftsEnabled(collection)
  const storedChildren = await req.payload.db.find<HierarchyDocument>({
    ...allLocalesQuery,
    joins: false,
    limit: 0,
    pagination: false,
    where: childWhere,
  })
  const latestVersionsWithRemovedParent = hasDrafts
    ? await req.payload.db.findVersions<HierarchyDocument>({
        ...allLocalesQuery,
        limit: 0,
        pagination: false,
        where: {
          and: [appendVersionToQueryKey(childWhere), { latest: { equals: true } }],
        },
      })
    : null
  if (!storedChildren.docs.length && !latestVersionsWithRemovedParent?.docs.length) {
    return
  }

  const parentQuery = { ...allLocalesQuery, where: { id: { equals: removedDocumentID } } }
  const storedParent = await req.payload.db.findOne<HierarchyDocument>(parentQuery)

  if (!storedParent) {
    throw new NotFound(req.t)
  }

  const latestParentVersion =
    hasDrafts && latestVersionsWithRemovedParent?.docs.length
      ? await getLatestCollectionVersion<HierarchyDocument>({
          id: removedDocumentID,
          config: collection,
          payload: req.payload,
          query: parentQuery,
          req: allLocalesReq,
        })
      : undefined

  // Repair the active parent links before the removed parent disappears without changing
  // content, publication status, or historical versions.
  for (const child of storedChildren.docs) {
    await req.payload.db.updateOne({
      id: child.id,
      collection: collection.slug,
      data: {
        [parentFieldName]: storedParent[parentFieldName] ?? null,
        ...(child.updatedAt ? { updatedAt: child.updatedAt } : {}),
      },
      locale: 'all',
      req: allLocalesReq,
      returning: false,
    })
  }

  for (const version of latestVersionsWithRemovedParent?.docs ?? []) {
    const status = version.version._status
    const hasDraftStatus =
      status === 'draft' ||
      (status !== null && typeof status === 'object' && Object.values(status).includes('draft'))
    const destinationParent = hasDraftStatus ? latestParentVersion : storedParent

    // MongoDB replaces the nested version object, so pass the complete snapshot.
    // Keep its timestamp and latest marker while changing only the parent link.
    await req.payload.db.updateVersion({
      id: version.id,
      collection: collection.slug,
      req: allLocalesReq,
      returning: false,
      versionData: {
        updatedAt: version.updatedAt,
        version: {
          ...version.version,
          [parentFieldName]: destinationParent?.[parentFieldName] ?? null,
        },
      },
    })
  }
}
