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
  req?: PayloadRequest
  slug: string
  where: Where
}

export const getLatestGlobalVersion = async ({
  slug,
  config,
  locale,
  payload,
  req,
  where,
}: Args): Promise<{
  global: Document
  globalExists: boolean
  hasGlobalAccess: boolean
  hasLatestVersionAccess: boolean
  latestVersionExists: boolean
}> => {
  let latestVersion: TypeWithVersion<Document> | undefined

  const whereQuery: Where = { latest: { equals: true } }

  if (hasDraftsEnabled(config)) {
    latestVersion = (
      await payload.db.findGlobalVersions({
        global: slug,
        limit: 1,
        locale: locale || req?.locale || undefined,
        pagination: false,
        req,
        where: whereQuery,
      })
    ).docs[0]
  }

  const global = await payload.db.findGlobal({
    slug,
    locale,
    req,
    where,
  })
  const existingGlobal = hasWhereAccessResult(where)
    ? await payload.db.findGlobal({
        slug,
        locale,
        req,
      })
    : global
  const globalExists = Boolean(existingGlobal && Object.keys(existingGlobal).length > 0)
  const hasGlobalAccess = Boolean(global && Object.keys(global).length > 0)
  const latestVersionExists = Boolean(latestVersion)

  if (!latestVersion) {
    return {
      global,
      globalExists,
      hasGlobalAccess,
      hasLatestVersionAccess: false,
      latestVersionExists,
    }
  }

  if (hasWhereAccessResult(where)) {
    latestVersion = (
      await payload.db.findGlobalVersions({
        global: slug,
        limit: 1,
        locale: locale || req?.locale || undefined,
        pagination: false,
        req,
        where: combineQueries(appendGlobalVersionToQueryKey(where), {
          id: { equals: latestVersion.id },
          latest: { equals: true },
        }),
      })
    ).docs[0]

    if (!latestVersion) {
      return {
        global: {},
        globalExists,
        hasGlobalAccess,
        hasLatestVersionAccess: false,
        latestVersionExists,
      }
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
    hasGlobalAccess,
    hasLatestVersionAccess: true,
    latestVersionExists,
  }
}
