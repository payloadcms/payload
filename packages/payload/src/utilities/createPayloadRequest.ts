import type { Payload, RequestContext, TypedFallbackLocale, User } from '../index.js'
import type { PayloadRequest } from '../types/index.js'

import { peekResolvedBranch, resetBranchState } from '../branching/resolveBranch.js'
import { MAIN_BRANCH } from '../branching/types.js'
import { getDataLoader } from '../collections/dataloader.js'
import { getLocalI18n } from '../translations/getLocalI18n.js'
import { shareFileOperationScope } from '../uploads/fileVersioning/fileOperationManager.js'
import { sanitizeFallbackLocale } from '../utilities/sanitizeFallbackLocale.js'
import { isolateObjectProperty } from './isolateObjectProperty.js'
import {
  createIsolatedDeferredCleanupContext,
  deferredCleanupScopeContextKey,
  hasActiveDeferredCleanupScope,
} from './transactionCallbacks.js'

function getRequestContext(
  req: Partial<PayloadRequest> = { context: null } as unknown as PayloadRequest,
  context: RequestContext = {},
): RequestContext {
  if (req.context) {
    if (Reflect.ownKeys(req.context).length === 0 && req.context.constructor === Object) {
      // if req.context is `{}` avoid unnecessary spread
      return context
    } else {
      return { ...req.context, ...context }
    }
  } else {
    return context
  }
}

const attachFakeURLProperties = (req: Partial<PayloadRequest>, urlSuffix?: string) => {
  /**
   * *NOTE*
   * If no URL is provided, the local API was called outside
   * the context of a request. Therefore we create a fake URL object.
   * `ts-expect-error` is used below for properties that are 'read-only'.
   * Since they do not exist yet we can safely ignore the error.
   */
  let urlObject: undefined | URL

  function getURLObject() {
    if (urlObject) {
      return urlObject
    }

    const fallbackURL = `http://${req.host || 'localhost'}${urlSuffix || ''}`

    const urlToUse =
      req?.url ||
      (req.payload?.config?.serverURL
        ? `${req.payload?.config.serverURL}${urlSuffix || ''}`
        : fallbackURL)

    try {
      urlObject = new URL(urlToUse)
    } catch (_err) {
      req.payload?.logger.error(
        `Failed to create URL object from URL: ${urlToUse}, falling back to ${fallbackURL}`,
      )

      urlObject = new URL(fallbackURL)
    }

    return urlObject
  }

  if (!req.host) {
    req.host = getURLObject().host
  }

  if (!req.protocol) {
    req.protocol = getURLObject().protocol
  }

  if (!req.pathname) {
    req.pathname = getURLObject().pathname
  }

  if (!req.searchParams) {
    // @ts-expect-error eslint-disable-next-line no-param-reassign
    req.searchParams = getURLObject().searchParams
  }

  if (!req.origin) {
    // @ts-expect-error eslint-disable-next-line no-param-reassign
    req.origin = getURLObject().origin
  }

  if (!req?.url) {
    // @ts-expect-error eslint-disable-next-line no-param-reassign
    req.url = getURLObject().href
  }
}

export type CreatePayloadRequestArgs = {
  /**
   * Read and write against this branch instead of the request's own.
   * `false` bypasses branching entirely.
   */
  branch?: false | string
  context?: RequestContext
  depth?: number
  fallbackLocale?: TypedFallbackLocale
  locale?: string
  payload: Payload
  req?: Partial<PayloadRequest>
  urlSuffix?: string
  user?: null | User
}

type CreatePayloadRequest = (args: CreatePayloadRequestArgs) => Promise<PayloadRequest>

export const createPayloadRequest: CreatePayloadRequest = async ({
  branch,
  context,
  depth,
  fallbackLocale,
  locale,
  payload,
  req = {},
  urlSuffix,
  user,
}): Promise<PayloadRequest> => {
  let shouldCreateIsolatedDataLoader = false
  let parentOperationReq: PayloadRequest | undefined

  if (hasActiveDeferredCleanupScope({ req })) {
    parentOperationReq = req as PayloadRequest
    const parentCleanupScope = req.context![deferredCleanupScopeContextKey]

    req = isolateObjectProperty(req, 'context')
    req.context = createIsolatedDeferredCleanupContext({ req })
    req.context[deferredCleanupScopeContextKey] = parentCleanupScope
  }

  setRequestLocale({ fallbackLocale, locale, payload, req })

  const i18n =
    req?.i18n ||
    (await getLocalI18n({ config: payload.config, language: payload.config.i18n.fallbackLanguage }))

  if (!req.headers) {
    req.headers = new Headers()
  }

  req.context = getRequestContext(req, context)

  if (branch !== undefined) {
    const targetBranch = branch === false ? MAIN_BRANCH : branch
    const currentBranch =
      peekResolvedBranch({ req }) ??
      (typeof req.branch === 'string'
        ? req.branch
        : typeof req.query?.branch === 'string'
          ? req.query.branch
          : undefined)

    const isBypassChanging =
      Boolean((req.context as Record<string, unknown> | undefined)?._branchBypass) !==
      (branch === false)

    if ((currentBranch !== undefined && currentBranch !== targetBranch) || isBypassChanging) {
      req = isolateObjectProperty(req, ['branch', 'context', 'payloadDataLoader'])
      req.context = { ...req.context }
      resetBranchState({ req: req as PayloadRequest })
      shouldCreateIsolatedDataLoader = true
    }

    req.branch = branch === false ? undefined : branch

    if (branch === false) {
      ;(req.context as Record<string, unknown>)._branchBypass = true
    } else {
      delete (req.context as Record<string, unknown>)._branchBypass
    }
  }

  if (parentOperationReq && req !== parentOperationReq) {
    shareFileOperationScope({ owner: parentOperationReq, req: req as PayloadRequest })
  }

  req.payloadAPI = req?.payloadAPI || 'local'
  req.payload = payload
  req.i18n = i18n
  req.t = i18n.t
  req.user = user === undefined ? (req?.user ?? null) : user

  // Ensure user.collection is set for auth-related access control
  // TODO (4.0): Instead of silently falling back, throw an error if user.collection is missing
  if (req.user && !req.user.collection) {
    req.user = { ...req.user, collection: payload.config.admin.user }
  }

  req.payloadDataLoader = shouldCreateIsolatedDataLoader
    ? getDataLoader(req as PayloadRequest)
    : req?.payloadDataLoader || getDataLoader(req as PayloadRequest)
  req.routeParams = req?.routeParams || {}
  req.query = req?.query || {}

  if (typeof depth !== 'undefined') {
    req.query.depth = depth
  }

  attachFakeURLProperties(req, urlSuffix)

  return req as PayloadRequest
}

export function setRequestLocale({
  fallbackLocale,
  locale: localeArg,
  payload,
  req,
}: {
  req: Partial<PayloadRequest>
} & Pick<CreatePayloadRequestArgs, 'fallbackLocale' | 'locale' | 'payload'>): void {
  const localization = payload.config?.localization

  if (localization) {
    const locale = localeArg === '*' ? 'all' : localeArg
    const defaultLocale = localization.defaultLocale
    const localeCandidate = locale || req?.locale || req?.query?.locale

    req.locale =
      localeCandidate && typeof localeCandidate === 'string' ? localeCandidate : defaultLocale

    const sanitizedFallback = sanitizeFallbackLocale({
      fallbackLocale: fallbackLocale!,
      locale: req.locale,
      localization,
    })

    req.fallbackLocale = sanitizedFallback!
  }
}
