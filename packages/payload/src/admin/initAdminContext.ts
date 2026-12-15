import type { I18n, I18nClient } from '@payloadcms/translations'

import { initI18n } from '@payloadcms/translations'
import * as qs from 'qs-esm'

import type { ImportMap } from '../cli/commands/generateImportMap/generateImportMap.js'
import type { SanitizedConfig } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'
import type { CreatePayloadRequestArgs } from '../utilities/createPayloadRequest.js'
import type { ServerAdapter } from './adapters/server.js'
import type { AdminContext } from './functions/index.js'

import { applyUserReadAccess } from '../auth/applyUserReadAccess.js'
import { executeAuthStrategies } from '../auth/executeAuthStrategies.js'
import { getAccessResults } from '../auth/getAccessResults.js'
import { getPayload } from '../index.js'
import { createPayloadRequest } from '../utilities/createPayloadRequest.js'
import { getRequestLanguage } from '../utilities/getRequestLanguage.js'
import { parseCookies } from '../utilities/parseCookies.js'
import { getRequestLocale } from './getRequestLocale.js'

export type PartialAdminContext = {
  i18n: I18nClient
} & Pick<PayloadRequest, 'payload' | 'responseHeaders' | 'user'>

/** Framework-provided request-scoped caching hooks used to deduplicate admin context creation. */
export type AdminContextCache = {
  /** Reuses locale preference resolution across admin contexts. */
  getLocale?: (
    resolveLocale: () => Promise<Pick<AdminContext, 'locale'>>,
    ...cacheArgs: unknown[]
  ) => Promise<Pick<AdminContext, 'locale'>>
  /** Reuses Payload, i18n, and authentication state within the current request. */
  getPartial: (
    createPartialContext: () => Promise<PartialAdminContext>,
  ) => Promise<PartialAdminContext>
  /**
   * Reuses the permissions of one user and locale within the current request. Without it, every
   * admin context (the root layout, the page and its metadata) computes the full permissions again,
   * which walks every field of every collection, global and block.
   */
  getPermissions?: (
    resolvePermissions: () => Promise<AdminContext['permissions']>,
    ...cacheArgs: unknown[]
  ) => Promise<AdminContext['permissions']>
  /** Reuses a complete admin context for the supplied key and cache arguments. */
  getRequest: (
    createContext: () => Promise<AdminContext>,
    key: string,
    ...cacheArgs: unknown[]
  ) => Promise<AdminContext>
}

export type InitAdminContextArgs = {
  /**
   * Optional framework-owned request-scoped cache.
   * Framework adapters control its lifetime to prevent request state from leaking between requests.
   */
  cache?: AdminContextCache
  canSetHeaders?: boolean
  configPromise: Promise<SanitizedConfig> | SanitizedConfig
  importMap: ImportMap
  /** Identifies the complete admin context within `cache`; required when a cache is supplied. */
  key?: string
  overrides?: Omit<CreatePayloadRequestArgs, 'payload'>
  requestURL?: string
  serverAdapter: ServerAdapter
}

/**
 * Creates the request context used by framework adapters to render the admin panel.
 */
export async function initAdminContext({
  cache,
  canSetHeaders,
  configPromise,
  importMap,
  key,
  overrides,
  requestURL,
  serverAdapter,
}: InitAdminContextArgs): Promise<AdminContext> {
  if (cache && !key) {
    throw new Error('initAdminContext requires a key when cache is provided')
  }

  const headers = await serverAdapter.getHeaders()
  const cookies = parseCookies(headers)

  const createPartialContext = async (): Promise<PartialAdminContext> => {
    const config = await configPromise
    const payload = await getPayload({ config, cron: true, importMap })
    const languageCode = getRequestLanguage({
      config,
      cookies,
      headers,
    })

    const i18n = await initI18n({
      config: config.i18n,
      context: 'client',
      language: languageCode,
    })

    const { responseHeaders, user } = await executeAuthStrategies({
      canSetHeaders,
      headers,
      payload,
    })

    return {
      i18n,
      payload,
      responseHeaders,
      user,
    }
  }

  const partialContext = cache
    ? await cache.getPartial(createPartialContext)
    : await createPartialContext()

  const createContext = async (): Promise<AdminContext> => {
    const { i18n, payload, responseHeaders, user } = partialContext
    const { req: reqOverrides, ...optionsOverrides } = overrides || {}
    const hasOptionsUserOverride = Object.hasOwn(optionsOverrides, 'user')
    const hasReqUserOverride = Object.hasOwn(reqOverrides ?? {}, 'user')
    const hasUserOverride = hasOptionsUserOverride || hasReqUserOverride
    const userOverride = hasOptionsUserOverride ? optionsOverrides.user : reqOverrides?.user
    const requestDefaults = getRequestDefaults({ requestURL })

    const req = await createPayloadRequest({
      req: {
        headers,
        host: headers.get('host') ?? undefined,
        i18n: i18n as I18n,
        responseHeaders,
        server: serverAdapter,
        user,
        ...requestDefaults,
        ...(reqOverrides || {}),
      },
      ...(optionsOverrides || {}),
      payload,
    })

    if (hasUserOverride && userOverride == null) {
      req.user = null
    }

    const resolveLocale = async (): Promise<Pick<AdminContext, 'locale'>> => ({
      locale: await getRequestLocale({ locale: optionsOverrides?.locale, req }),
    })
    const { locale } = cache?.getLocale
      ? await cache.getLocale(
          resolveLocale,
          payload,
          req.user?.collection,
          req.user?.id,
          req.query.locale,
          optionsOverrides?.locale,
        )
      : await resolveLocale()

    req.locale = locale?.code

    let userWithReadAccess = req.user

    if (!hasUserOverride && req.user) {
      try {
        const collectionSlug = req.user.collection ?? payload.config.admin.user
        const collection = payload.collections[collectionSlug]?.config

        if (!collection?.auth) {
          throw new Error('Authenticated user collection not found')
        }

        userWithReadAccess = await applyUserReadAccess({
          collection,
          depth: collection.auth.depth,
          overrideAccess: false,
          req,
          showHiddenFields: false,
          user: req.user,
        })
      } catch (error) {
        payload.logger.error({ err: error })
        req.user = null
        userWithReadAccess = null
      }
    }

    const resolvePermissions = () => getAccessResults({ req })
    const permissions = cache?.getPermissions
      ? await cache.getPermissions(
          resolvePermissions,
          payload,
          req.user?.collection,
          req.user?.id,
          req.locale,
        )
      : await resolvePermissions()

    return {
      cookies,
      locale,
      permissions,
      req,
      user: userWithReadAccess,
    }
  }

  const result = cache
    ? await cache.getRequest(createContext, key!, overrides)
    : await createContext()

  return {
    ...result,
    req: {
      ...result.req,
      ...(result.req.context
        ? {
            context: { ...result.req.context },
          }
        : {}),
    },
  }
}

function getRequestDefaults({
  requestURL,
}: {
  requestURL?: string
}): Partial<Pick<PayloadRequest, 'query' | 'url'>> {
  if (!requestURL) {
    return {}
  }

  try {
    const url = new URL(requestURL)

    return {
      ...(url.search
        ? {
            query: qs.parse(url.search, {
              depth: 10,
              ignoreQueryPrefix: true,
            }),
          }
        : {}),
      url: requestURL,
    }
  } catch {
    return {}
  }
}
