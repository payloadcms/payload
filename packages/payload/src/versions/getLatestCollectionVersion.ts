import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { FindOneArgs } from '../database/types.js'
import type { Payload, PayloadRequest, Where } from '../types/index.js'
import type { TypeWithVersion } from './types.js'

import { combineQueries } from '../database/combineQueries.js'
import { Forbidden } from '../errors/Forbidden.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { appendVersionToQueryKey } from './drafts/appendVersionToQueryKey.js'

type Args = {
  config: SanitizedCollectionConfig
  id: number | string
  payload: Payload
  query: FindOneArgs
  req?: PayloadRequest
  /** Reject a filtered-out latest draft instead of falling back to the published document. */
  requireLatestAccess?: boolean
}

export const getLatestCollectionVersionWithMetadata = async <T extends TypeWithID = any>({
  id,
  config,
  fallbackDoc,
  payload,
  query,
  req,
  requireLatestAccess,
}: { fallbackDoc?: T } & Args): Promise<{
  doc: T | undefined
  version?: Pick<TypeWithVersion<T>, 'id' | 'updatedAt'>
}> => {
  const whereQuery: Where = {
    and: [{ parent: { equals: id } }, { latest: { equals: true } }],
  }

  if (hasDraftsEnabled(config)) {
    const versionQuery = {
      collection: config.slug,
      limit: 1,
      locale: req?.locale || query.locale,
      pagination: false,
      req,
    }
    const {
      docs: [latestVersion],
    } = await payload.db.findVersions<T>({
      ...versionQuery,
      sort: '-updatedAt',
      where: requireLatestAccess
        ? whereQuery
        : combineQueries(appendVersionToQueryKey(query.where), whereQuery),
    })
    if (latestVersion) {
      if (requireLatestAccess && query.where) {
        const { docs } = await payload.db.findVersions({
          ...versionQuery,
          select: { id: true },
          where: combineQueries(
            { id: { equals: latestVersion.id } },
            appendVersionToQueryKey(query.where),
          ),
        })
        if (!docs.length) {
          throw new Forbidden(req?.t)
        }
      }
      latestVersion.version.id = id
      return {
        doc: latestVersion.version,
        version: { id: latestVersion.id, updatedAt: latestVersion.updatedAt },
      }
    }
  }

  const doc = fallbackDoc ?? (await payload.db.findOne<T>({ ...query, req }))
  return { doc: doc ?? undefined }
}

export const getLatestCollectionVersion = async <T extends TypeWithID = any>(
  args: Args,
): Promise<T | undefined> => (await getLatestCollectionVersionWithMetadata<T>(args)).doc
