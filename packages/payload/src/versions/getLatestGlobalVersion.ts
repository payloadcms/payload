import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { Document, Payload, PayloadRequest, Where } from '../types/index.js'
import type { TypeWithVersion } from './types.js'

import { hasWhereAccessResult } from '../auth/types.js'
import { combineQueries } from '../database/combineQueries.js'
import { hasDraftsEnabled } from '../utilities/getVersionsConfig.js'
import { appendGlobalVersionToQueryKey } from './drafts/appendVersionToQueryKey.js'

type Args = {
  config: SanitizedGlobalConfig
  locale?: string
  payload: Payload
  published?: boolean
  req?: PayloadRequest
  /** Also apply the access condition to the stored global when publishing over it. */
  requirePublishedAccess?: boolean
  slug: string
  storageWhere?: Where
  where?: Where
}

export const getLatestGlobalVersion = async ({
  slug,
  config,
  locale,
  payload,
  published,
  req,
  requirePublishedAccess,
  storageWhere,
  where,
}: Args): Promise<{ global: Document; globalExists: boolean; latestVersionExists: boolean }> => {
  let latestVersion: TypeWithVersion<Document> | undefined

  const whereQuery = published
    ? { 'version._status': { equals: 'published' } }
    : { latest: { equals: true } }

  if (hasDraftsEnabled(config)) {
    latestVersion = (
      await payload.db.findGlobalVersions({
        global: slug,
        limit: 1,
        locale: locale || req?.locale || undefined,
        pagination: false,
        req,
        where: storageWhere
          ? combineQueries(whereQuery as unknown as Where, storageWhere)
          : (whereQuery as unknown as Where),
      })
    ).docs[0]
  }

  const accessWhere = where && hasWhereAccessResult(where) ? where : undefined
  const existingGlobal = await payload.db.findGlobal({
    slug,
    locale,
    req,
    where: storageWhere,
  })
  const globalExists = Boolean(existingGlobal && Object.keys(existingGlobal).length > 0)
  const latestVersionExists = Boolean(latestVersion)

  if (latestVersion && accessWhere) {
    latestVersion = (
      await payload.db.findGlobalVersions({
        global: slug,
        limit: 1,
        locale: locale || req?.locale || undefined,
        pagination: false,
        req,
        where: combineQueries(
          combineQueries(appendGlobalVersionToQueryKey(accessWhere), {
            id: { equals: latestVersion.id },
          }),
          storageWhere ?? {},
        ),
      })
    ).docs[0]

    if (!latestVersion) {
      return {
        global: {},
        globalExists,
        latestVersionExists,
      }
    }
  }

  if (!latestVersion || (requirePublishedAccess && globalExists && accessWhere)) {
    const global =
      accessWhere && globalExists
        ? await payload.db.findGlobal({
            slug,
            locale,
            req,
            where: storageWhere ? combineQueries(accessWhere, storageWhere) : accessWhere,
          })
        : existingGlobal

    if (!latestVersion || !Object.keys(global ?? {}).length) {
      return { global, globalExists, latestVersionExists }
    }
  }

  if (!latestVersion.version.createdAt) {
    latestVersion.version.createdAt = latestVersion.createdAt
  }

  if (!latestVersion.version.updatedAt) {
    latestVersion.version.updatedAt = latestVersion.updatedAt
  }

  return {
    global: latestVersion.version,
    globalExists,
    latestVersionExists,
  }
}
