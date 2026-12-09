import type { SanitizedCollectionConfig } from '../../collections/config/types.js'
import type { PayloadRequest } from '../../types/index.js'

import { APIError } from '../../errors/index.js'
import { hasDraftsEnabled } from '../../utilities/getVersionsConfig.js'
import { assertNoCompetingUploadSession, withUploadVersionLock } from './operations.js'

/** Compare the authorized revision while holding the same transaction lock as a session save. */
export async function withRestoreVersionWrite<T>({
  id,
  collection,
  expectedVersion,
  req,
  write,
}: {
  collection: SanitizedCollectionConfig
  expectedVersion?: { id: number | string; updatedAt: string }
  id: number | string
  req: PayloadRequest
  write: (req: PayloadRequest) => Promise<T>
}): Promise<T> {
  if (
    !collection.upload?.localized ||
    !collection.upload.uploadInstructions?.segmented ||
    !hasDraftsEnabled(collection)
  ) {
    return write(req)
  }
  const { db } = req.payload
  return withUploadVersionLock({
    id,
    collection,
    req,
    requireLock: true,
    write: async (writeReq) => {
      await assertNoCompetingUploadSession({ id, collection, req: writeReq })
      const {
        docs: [latest, other],
      } = await db.findVersions({
        collection: collection.slug,
        limit: 2,
        pagination: false,
        req: writeReq,
        select: { id: true, updatedAt: true },
        sort: '-updatedAt',
        where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
      })
      if (
        latest?.id !== expectedVersion?.id ||
        latest?.updatedAt !== expectedVersion?.updatedAt ||
        (other && other.updatedAt === latest?.updatedAt)
      ) {
        throw new APIError(req.t('general:documentOutOfDate'), 409)
      }
      return write(writeReq)
    },
  })
}
