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
  published = false,
  req,
  requirePublishedAccess,
  storageWhere,
  where,
}: Args): Promise<{
  global: Document
  globalExists: boolean
  hasGlobalAccess: boolean
  hasLatestVersionAccess: boolean
  latestVersionExists: boolean
}> => {
  let latestVersion: TypeWithVersion<Document> | undefined
  const accessWhere = where && hasWhereAccessResult(where) ? where : undefined
  const versionStatusWhere: Where = published
    ? { 'version._status': { equals: 'published' } }
    : { latest: { equals: true } }
  const versionWhere = storageWhere
    ? combineQueries(versionStatusWhere, storageWhere)
    : versionStatusWhere

  if (hasDraftsEnabled(config)) {
    latestVersion = (
      await payload.db.findGlobalVersions({
        global: slug,
        limit: 1,
        locale: locale || req?.locale || undefined,
        pagination: false,
        req,
        where: versionWhere,
      })
    ).docs[0]
  }

  const global = await payload.db.findGlobal({
    slug,
    locale,
    req,
    where:
      accessWhere && storageWhere
        ? combineQueries(accessWhere, storageWhere)
        : (accessWhere ?? storageWhere),
  })
  const hasGlobalAccess = Boolean(global && Object.keys(global).length > 0)

  const existingGlobal =
    accessWhere && !hasGlobalAccess
      ? await payload.db.findGlobal({
          slug,
          locale,
          req,
          where: storageWhere,
        })
      : global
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
            ...versionStatusWhere,
          }),
          storageWhere ?? {},
        ),
      })
    ).docs[0]
  }

  const hasLatestVersionAccess = Boolean(latestVersion)

  if (latestVersion) {
    if (!latestVersion.version.createdAt) {
      latestVersion.version.createdAt = latestVersion.createdAt
    }

    if (!latestVersion.version.updatedAt) {
      latestVersion.version.updatedAt = latestVersion.updatedAt
    }
  }

  const source = latestVersionExists ? (latestVersion?.version ?? {}) : global
  return {
    global: requirePublishedAccess && globalExists && !hasGlobalAccess ? {} : source,
    globalExists,
    hasGlobalAccess,
    hasLatestVersionAccess,
    latestVersionExists,
  }
}
