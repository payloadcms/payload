import type { SanitizedCollectionConfig, TypeWithID } from '../collections/config/types.js'
import type { FindOneArgs } from '../database/types.js'
import type { Payload, PayloadRequest, Where } from '../types/index.js'
import type { TypeWithVersion } from './types.js'

import { combineQueries } from '../database/combineQueries.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { appendVersionToQueryKey } from './drafts/appendVersionToQueryKey.js'

type Args = {
  config: SanitizedCollectionConfig
  id: number | string
  payload: Payload
  query: FindOneArgs
  req?: PayloadRequest
}

export const getLatestCollectionVersionWithMetadata = async <T extends TypeWithID = any>({
  id,
  config,
  payload,
  query,
  req,
}: Args): Promise<{
  doc: T | undefined
  version?: Pick<TypeWithVersion<T>, 'id' | 'updatedAt'>
}> => {
  const whereQuery: Where = {
    and: [{ parent: { equals: id } }, { latest: { equals: true } }],
  }

  if (hasDraftsEnabled(config)) {
    const {
      docs: [latestVersion],
    } = await payload.db.findVersions<T>({
      collection: config.slug,
      limit: 1,
      locale: req?.locale || query.locale,
      pagination: false,
      req,
      sort: '-updatedAt',
      where: combineQueries(appendVersionToQueryKey(query.where), whereQuery),
    })
    if (latestVersion) {
      latestVersion.version.id = id
      return {
        doc: latestVersion.version,
        version: { id: latestVersion.id, updatedAt: latestVersion.updatedAt },
      }
    }
  }

  const doc = await payload.db.findOne<T>({ ...query, req })
  return { doc: doc ?? undefined }
}

export const getLatestCollectionVersion = async <T extends TypeWithID = any>(
  args: Args,
): Promise<T | undefined> => (await getLatestCollectionVersionWithMetadata<T>(args)).doc
