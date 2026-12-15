import { initI18n } from '@payloadcms/translations'
import * as qs from 'qs-esm'

import type { SanitizedConfig } from '../config/types.js'
import type { TypedFallbackLocale, TypedLocale } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { executeAuthStrategies } from '../auth/executeAuthStrategies.js'
import { getPayload } from '../index.js'
import { sanitizeLocales } from './addLocalesToRequest.js'
import { createPayloadRequest } from './createPayloadRequest.js'
import { formatAdminURL } from './formatAdminURL.js'
import { getRequestLanguage } from './getRequestLanguage.js'
import { parseCookies } from './parseCookies.js'

type Args = {
  canSetHeaders?: boolean
  config: Promise<SanitizedConfig> | SanitizedConfig
  params?: {
    collection: string
  }
  payloadInstanceCacheKey?: string
  request: Request
  /**
   * Run the auth strategies and set `req.user`.
   *
   * @default true
   */
  shouldAuthenticate?: boolean
}

export const createPayloadRequestFromWebRequest = async ({
  canSetHeaders,
  config: configPromise,
  params,
  payloadInstanceCacheKey,
  request,
  shouldAuthenticate = true,
}: Args): Promise<PayloadRequest> => {
  const cookies = parseCookies(request.headers)
  const payload = await getPayload({
    config: configPromise,
    cron: true,
    key: payloadInstanceCacheKey,
  })

  const { config } = payload
  const localization = config.localization

  const urlProperties = new URL(request.url)
  const { pathname, searchParams } = urlProperties

  const isGraphQL =
    !config.graphQL.disable &&
    pathname ===
      formatAdminURL({
        apiRoute: config.routes.api,
        path: config.routes.graphQL as `/${string}`,
      })

  const language = getRequestLanguage({
    config,
    cookies,
    headers: request.headers,
  })

  const i18n = await initI18n({
    config: config.i18n,
    context: 'api',
    language,
  })

  let locale = searchParams.get('locale')

  const { search: queryToParse } = urlProperties

  const query = queryToParse
    ? qs.parse(queryToParse, {
        // Each id in a `where[id][in][n]` list is its own parameter, so the qs
        // default of 1000 parameters silently drops every id past the 1000th
        // key=value pair, and hasMany relationship fields render `Untitled - ID`
        // for the rest (#20472). arrayLimit must stay in step with
        // parameterLimit: qs stores an index >= arrayLimit as an object key, so
        // a lower arrayLimit would turn a long id list into an object.
        allowEmptyArrays: true,
        arrayLimit: 10000,
        depth: 10,
        ignoreQueryPrefix: true,
        parameterLimit: 10000,
      })
    : {}

  const fallbackFromRequest = (query.fallbackLocale ||
    searchParams.get('fallback-locale') ||
    searchParams.get('fallbackLocale')) as TypedFallbackLocale

  let fallbackLocale = fallbackFromRequest

  if (localization) {
    const locales = sanitizeLocales({
      fallbackLocale: fallbackLocale!,
      locale: locale!,
      localization,
    })

    fallbackLocale = locales.fallbackLocale!
    locale = locales.locale!
  }

  Object.assign(request, {
    hash: urlProperties.hash,
    host: urlProperties.host,
    href: urlProperties.href,
    i18n,
    origin: urlProperties.origin,
    pathname: urlProperties.pathname,
    payloadAPI: isGraphQL ? 'GraphQL' : 'REST',
    payloadUploadSizes: {},
    port: urlProperties.port,
    protocol: urlProperties.protocol,
    query,
    routeParams: params || {},
    search: urlProperties.search,
    searchParams: urlProperties.searchParams,
    transactionID: undefined,
  })

  const req = await createPayloadRequest({
    fallbackLocale: fallbackLocale as false | TypedLocale | undefined,
    locale: locale ?? undefined,
    payload,
    req: request,
  })

  Object.assign(req, {
    fallbackLocale,
    locale,
  })

  return shouldAuthenticate ? authenticateRequest({ canSetHeaders, req }) : req
}

/** Runs the auth strategies and sets `req.user` and `req.responseHeaders`. */
export const authenticateRequest = async ({
  canSetHeaders,
  req,
}: {
  canSetHeaders?: boolean
  req: PayloadRequest
}): Promise<PayloadRequest> => {
  const { responseHeaders, user } = await executeAuthStrategies({
    canSetHeaders,
    headers: req.headers,
    isGraphQL: req.payloadAPI === 'GraphQL',
    payload: req.payload,
    req,
  })

  req.user = user

  if (responseHeaders) {
    req.responseHeaders = responseHeaders
  }

  return req
}
