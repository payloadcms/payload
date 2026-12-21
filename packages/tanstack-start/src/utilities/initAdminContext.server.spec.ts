import type { AdminContextCache } from 'payload/internal'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { counters, getRequest, initPayloadAdminContext, tanstackServerAdapter } = vi.hoisted(() => ({
  counters: {
    locale: 0,
    partial: 0,
    request: 0,
  },
  getRequest: vi.fn(),
  initPayloadAdminContext: vi.fn(),
  tanstackServerAdapter: {
    getHeaders: vi.fn(),
  },
}))

vi.mock('@tanstack/react-start/server', () => ({
  getRequest,
}))

vi.mock('payload/internal', () => ({
  initAdminContext: initPayloadAdminContext,
}))

vi.mock('./devConfigReload.server.js', () => ({}))

vi.mock('../adapters/server.js', () => ({
  tanstackServerAdapter,
}))

import { initAdminContext } from './initAdminContext.server.js'

const configPromise = Promise.resolve({} as never)
const importMap = {}

/** Uses the cache hooks the way `initAdminContext` in `payload/internal` does, counting misses. */
const useCacheLikePayload = async ({
  cache,
  key,
  overrides,
}: {
  cache: AdminContextCache
  key: string
  overrides?: unknown
}) => {
  await cache.getPartial(async () => {
    counters.partial += 1
    return {} as never
  })

  return cache.getRequest(
    async () => {
      counters.request += 1

      await cache.getLocale?.(
        async () => {
          counters.locale += 1
          return { locale: undefined }
        },
        'payload',
        'users',
        'user-id',
      )

      return {} as never
    },
    key,
    overrides,
  )
}

describe('initAdminContext', () => {
  beforeEach(() => {
    counters.locale = 0
    counters.partial = 0
    counters.request = 0
    getRequest.mockReset().mockReturnValue(new Request('http://localhost/admin?locale=es'))
    initPayloadAdminContext.mockReset().mockResolvedValue({})
  })

  it('should provide the active request URL and default server adapter', async () => {
    const args = {
      configPromise,
      importMap,
    }

    await initAdminContext(args)

    expect(initPayloadAdminContext).toHaveBeenCalledWith({
      ...args,
      cache: expect.any(Object),
      key: 'RootLayout',
      requestURL: 'http://localhost/admin?locale=es',
      serverAdapter: tanstackServerAdapter,
    })
  })

  it('should forward an explicit server adapter', async () => {
    const serverAdapter = {
      getHeaders: vi.fn(),
    }

    await initAdminContext({
      configPromise,
      importMap,
      serverAdapter: serverAdapter as never,
    })

    expect(initPayloadAdminContext).toHaveBeenCalledWith(
      expect.objectContaining({
        serverAdapter,
      }),
    )
  })

  it('should share admin context work within a request and reset for the next request', async () => {
    initPayloadAdminContext.mockImplementation(useCacheLikePayload)

    await Promise.all([
      initAdminContext({ configPromise, importMap, key: 'RootLayout' }),
      initAdminContext({ configPromise, importMap, key: 'RootLayout' }),
      initAdminContext({ configPromise, importMap, key: 'initPage' }),
    ])

    expect(counters).toEqual({ locale: 1, partial: 1, request: 2 })

    getRequest.mockReturnValue(new Request('http://localhost/admin'))

    await initAdminContext({ configPromise, importMap, key: 'RootLayout' })

    expect(counters).toEqual({ locale: 2, partial: 2, request: 3 })
  })

  it('should not share a complete admin context between server adapters', async () => {
    initPayloadAdminContext.mockImplementation(useCacheLikePayload)

    await initAdminContext({ configPromise, importMap, key: 'RootLayout' })
    await initAdminContext({
      configPromise,
      importMap,
      key: 'RootLayout',
      serverAdapter: { getHeaders: vi.fn() } as never,
    })

    expect(counters).toEqual({ locale: 1, partial: 1, request: 2 })
  })
})
