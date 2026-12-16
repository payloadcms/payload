import type { ServerAdapter } from 'payload'
import type { AdminContextCache, InitAdminContextArgs } from 'payload/internal'

import { getRequest } from '@tanstack/react-start/server'
import { initAdminContext as initPayloadAdminContext } from 'payload/internal'

// Registers the dev reload strategy before `initPayloadAdminContext` can build an instance.
// Side-effect only, and a no-op outside of dev serve.
import './devConfigReload.server.js'
import { tanstackServerAdapter } from '../adapters/server.js'

type TanStackInitAdminContextArgs = {
  serverAdapter?: ServerAdapter
} & Omit<InitAdminContextArgs, 'cache' | 'requestURL' | 'serverAdapter'>

type CacheNode = {
  children: Map<unknown, CacheNode>
  value?: Promise<unknown>
}

type RequestCache = {
  locale: CacheNode
  partial?: ReturnType<AdminContextCache['getPartial']>
  request: CacheNode
}

/** Returns the value cached for `args`, comparing objects by identity like React's `cache()`. */
const getOrCreate = <TValue>(
  root: CacheNode,
  args: unknown[],
  create: () => Promise<TValue>,
): Promise<TValue> => {
  let node = root

  for (const arg of args) {
    let child = node.children.get(arg)
    if (!child) {
      child = { children: new Map() }
      node.children.set(arg, child)
    }
    node = child
  }

  node.value ??= create()

  return node.value as Promise<TValue>
}

// Keyed by the request object, so cached contexts are dropped with the request. The layout and page
// server functions share a request while server-rendering a page, so they reuse the user lookup.
const requestCaches = new WeakMap<Request, RequestCache>()

const getRequestCache = (request: Request): RequestCache => {
  let cache = requestCaches.get(request)
  if (!cache) {
    cache = { locale: { children: new Map() }, request: { children: new Map() } }
    requestCaches.set(request, cache)
  }

  return cache
}

const createAdminContextCache = ({
  requestCache,
  serverAdapter,
}: {
  requestCache: RequestCache
  serverAdapter: ServerAdapter
}): AdminContextCache => ({
  getLocale: (resolveLocale, ...cacheArgs) =>
    getOrCreate(requestCache.locale, cacheArgs, resolveLocale),
  getPartial: (createPartialContext) => (requestCache.partial ??= createPartialContext()),
  // A complete context holds `req.server`, so contexts built for different adapters (e.g. the page
  // render's navigation-recording adapter) are never shared.
  getRequest: (createContext, key, ...cacheArgs) =>
    getOrCreate(requestCache.request, [serverAdapter, key, ...cacheArgs], createContext),
})

export const initAdminContext = ({
  key,
  serverAdapter = tanstackServerAdapter,
  ...args
}: TanStackInitAdminContextArgs) => {
  const request = getRequest()

  return initPayloadAdminContext({
    ...args,
    cache: createAdminContextCache({ requestCache: getRequestCache(request), serverAdapter }),
    // Matches the key the Next.js adapter uses for callers that don't pass one.
    key: key ?? 'RootLayout',
    requestURL: request.url,
    serverAdapter,
  })
}
