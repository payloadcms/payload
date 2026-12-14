import type { CollectionSlug, GlobalSlug } from '../../index.js'
import type { PayloadRequest, Where } from '../../types/index.js'
import type { ScheduledVersionStamp } from './types.js'

/**
 * Identifies the latest version of a document or global, so a scheduled publish can tell whether
 * the content changed after it was scheduled. `updatedAt` is part of the stamp because autosave
 * overwrites the latest version in place, keeping its id.
 */
export const getLatestVersionStamp = async ({
  id,
  collection,
  global,
  req,
}: {
  collection?: CollectionSlug
  global?: GlobalSlug
  id?: number | string
  req: PayloadRequest
}): Promise<ScheduledVersionStamp | undefined> => {
  const latest: Where = { latest: { equals: true } }

  const { docs } = collection
    ? await req.payload.db.findVersions({
        collection,
        limit: 1,
        pagination: false,
        req,
        sort: '-updatedAt',
        where: { and: [{ parent: { equals: id } }, latest] },
      })
    : global
      ? await req.payload.db.findGlobalVersions({
          global,
          limit: 1,
          pagination: false,
          req,
          sort: '-updatedAt',
          where: latest,
        })
      : { docs: [] }

  const version = docs[0]

  if (!version) {
    return undefined
  }

  return { id: String(version.id), updatedAt: version.updatedAt }
}
