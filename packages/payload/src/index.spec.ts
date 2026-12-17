import type { Config, InitOptions } from './config/types.js'
import type { BaseDatabaseAdapter } from './database/types.js'

import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildConfig } from './config/build.js'
import { APIError } from './errors/APIError.js'
import { getPayload, reload } from './index.js'
import { routeError } from './utilities/routeError.js'

describe('getPayload initialization', () => {
  const cacheKeys = new Set<string>()

  beforeEach(() => {
    vi.stubEnv('PAYLOAD_DISABLE_DEPENDENCY_CHECKER', 'true')
  })

  afterEach(() => {
    const cache = (global as typeof global & { _payload: Map<string, unknown> })._payload

    for (const key of cacheKeys) {
      cache.delete(key)
    }

    cacheKeys.clear()
    vi.unstubAllEnvs()
  })

  const createOptions = async (localAPI?: Config['localAPI']) => {
    const key = randomUUID()
    const connect = vi
      .fn<NonNullable<BaseDatabaseAdapter['connect']>>()
      .mockResolvedValue(undefined)
    const onInit = vi.fn<NonNullable<Config['onInit']>>()
    const dbInit = vi
      .fn()
      .mockImplementation(() => ({ connect, name: 'test' }) as BaseDatabaseAdapter)

    cacheKeys.add(key)

    const options: InitOptions & { key: string } = {
      config: await buildConfig({
        admin: { disable: true, importMap: { autoGenerate: false } },
        collections: [],
        db: { defaultIDType: 'text', init: dbInit },
        localAPI,
        logger: { options: { level: 'silent' } },
        onInit,
        secret: 'test-secret',
        telemetry: false,
        typescript: { autoGenerate: false },
      }),
      key,
    }

    return { connect, dbInit, onInit, options }
  }

  const requestReload = (key: string) => {
    const { _payload } = global as typeof global & {
      _payload: Map<string, { reload: boolean | Promise<void> }>
    }

    _payload.get(key)!.reload = true
  }

  it('should register Local API methods before the database and onInit', async () => {
    const latestPost = vi.fn()
    const { dbInit, onInit, options } = await createOptions([
      async ({ payload }) => {
        expect(dbInit).not.toHaveBeenCalled()
        await Promise.resolve()
        Object.assign(payload, { latestPost })
      },
      ({ payload }) => {
        expect(payload).toHaveProperty('latestPost', latestPost)
      },
    ])
    onInit.mockImplementation((payload) => {
      expect(payload).toHaveProperty('latestPost', latestPost)
    })

    const payload = await getPayload(options)

    expect(onInit).toHaveBeenCalledExactlyOnceWith(payload)
  })

  it('should apply the current Local API on startup and reload with onInit disabled', async () => {
    const { onInit, options } = await createOptions([
      ({ payload }) => {
        Object.assign(payload, { greeting: () => 'Hello' })
      },
    ])
    const payload = await getPayload({ ...options, disableOnInit: true })
    expect(payload).toHaveProperty('greeting', expect.any(Function))
    const greeting = () => 'Bonjour'
    const { options: updated } = await createOptions([
      ({ payload }) => {
        Object.assign(payload, { greeting })
      },
    ])

    await reload(await updated.config, payload, true)

    expect(payload).toHaveProperty('greeting', greeting)
    expect(onInit).not.toHaveBeenCalled()
  })

  it('should mark a rejected config for all waiters and retry before starting crons', async () => {
    const { options } = await createOptions()
    const payload = await getPayload(options)
    const crons = vi.spyOn(payload, '_initializeCrons')
    const failure = new Error('Config rejected')

    requestReload(options.key)
    const rejected = { ...options, config: Promise.reject(failure), cron: true }
    const results = await Promise.allSettled([getPayload(rejected), getPayload(rejected)])

    expect(results).toEqual([
      { reason: failure, status: 'rejected' },
      { reason: failure, status: 'rejected' },
    ])
    expect(failure).toHaveProperty('payloadInitError', true)
    expect(crons).not.toHaveBeenCalled()

    await getPayload({ ...options, cron: true })
    expect(crons).toHaveBeenCalledTimes(1)
  })

  it('should not replay completed hooks when a later afterHotReload hook fails', async () => {
    const { options } = await createOptions()
    const payload = await getPayload(options)
    const config = await options.config
    const completed = vi.fn()
    const failure = new Error('Hook failed')

    config.hooks.afterHotReload = [completed, vi.fn().mockRejectedValueOnce(failure)]
    requestReload(options.key)

    await expect(getPayload(options)).rejects.toBe(failure)
    expect(await getPayload(options)).toBe(payload)
    expect(completed).toHaveBeenCalledTimes(1)
  })

  it('should serialize explicit reloads with the cached reload and preserve the newer failure', async () => {
    const { connect, options } = await createOptions()
    const payload = await getPayload(options)
    const config = await options.config
    const afterHotReload = vi.fn()
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const failure = new Error('Second connection failed')

    connect.mockReturnValueOnce(pending).mockRejectedValueOnce(failure)

    requestReload(options.key)
    const first = getPayload(options)

    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2))

    const second = reload(
      { ...config, hooks: { ...config.hooks, afterHotReload: [afterHotReload] } },
      payload,
      true,
    )
    const rejected = expect(second).rejects.toBe(failure)

    finish()
    await first
    await rejected

    expect(afterHotReload).not.toHaveBeenCalled()
    await expect(getPayload(options)).rejects.toBe(failure)
  })

  it('should let connection and reload hooks acquire the instance without waiting on themselves', async () => {
    const { connect, options } = await createOptions()
    const payload = await getPayload(options)
    const config = await options.config
    const acquire = async () => {
      expect(await getPayload(options)).toBe(payload)
    }

    connect.mockImplementationOnce(acquire)
    await reload(
      { ...config, hooks: { ...config.hooks, afterHotReload: [acquire] } },
      payload,
      true,
    )
  })

  it('should preserve a failed connection across a models-only reload', async () => {
    const { connect, options } = await createOptions()
    const payload = await getPayload(options)
    const failure = new Error('Connection failed')
    const offline = { ...options, disableDBConnect: true }

    connect.mockRejectedValueOnce(failure)
    requestReload(options.key)
    const failedReload = getPayload(options)
    const waiter = getPayload(offline)

    await expect(failedReload).rejects.toBe(failure)
    expect(await waiter).toBe(payload)
    expect(await getPayload(offline)).toBe(payload)

    requestReload(options.key)
    const invalid = Promise.reject(new Error('Invalid config'))

    await expect(getPayload({ ...offline, config: invalid })).rejects.toThrow('Invalid config')
    expect(await getPayload(offline)).toBe(payload)
    await expect(getPayload(options)).rejects.toBe(failure)
    expect(connect).toHaveBeenCalledTimes(2)

    requestReload(options.key)
    expect(await getPayload(options)).toBe(payload)
    expect(connect).toHaveBeenCalledTimes(3)
  })

  it('should preserve the original failure with a read-only initialization marker', async () => {
    const { connect, options } = await createOptions()

    await getPayload(options)
    const failure = Object.defineProperty(new Error('Original failure'), 'payloadInitError', {
      value: true,
    })

    connect.mockRejectedValueOnce(failure)
    requestReload(options.key)
    for (let i = 0; i < 2; i++) {
      await expect(getPayload(options)).rejects.toBe(failure)
    }

    const frozen = Object.freeze(new Error('Immutable error'))

    connect.mockRejectedValueOnce(frozen)
    requestReload(options.key)
    await expect(getPayload(options)).rejects.toMatchObject({
      cause: frozen,
      payloadInitError: true,
    })
  })

  it('should keep a config save that arrived during a failing connection', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('DISABLE_PAYLOAD_HMR', 'false')
    let notify!: () => void
    const { connect, options: base } = await createOptions()
    const options = {
      ...base,
      devReloadStrategy: {
        connect: (onReload: () => void) => {
          notify = onReload
          return vi.fn()
        },
      },
    }

    const payload = await getPayload(options)

    connect.mockImplementationOnce(async () => {
      notify()
      throw new Error('Failed before the saved correction')
    })
    notify()

    await expect(getPayload(options)).rejects.toThrow('Failed before the saved correction')
    expect(await getPayload(options)).toBe(payload)
    expect(connect).toHaveBeenCalledTimes(3)
  })

  it('should wait for a new reload before repeating failed connection work', async () => {
    const { connect, options } = await createOptions()
    const payload = await getPayload(options)
    const failure = new Error('Connection hook failed')
    const effect = vi.fn()

    connect.mockImplementationOnce(async () => {
      effect()
      throw failure
    })
    requestReload(options.key)

    await expect(getPayload(options)).rejects.toBe(failure)
    await expect(getPayload(options)).rejects.toBe(failure)
    expect(connect).toHaveBeenCalledTimes(2)
    expect(effect).toHaveBeenCalledOnce()

    requestReload(options.key)
    expect(await getPayload(options)).toBe(payload)
    expect(connect).toHaveBeenCalledTimes(3)
  })

  it('should share reload failures and retry before returning the cached instance', async () => {
    const { options } = await createOptions()
    const payload = await getPayload(options)
    const failure = new APIError('Model initialization failed')
    const init = vi.fn().mockRejectedValueOnce(failure)

    payload.db.init = init
    requestReload(options.key)

    const results = await Promise.allSettled([getPayload(options), getPayload(options)])

    expect(results).toEqual([
      { reason: failure, status: 'rejected' },
      { reason: failure, status: 'rejected' },
    ])

    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const response = await routeError({
        config: options.config,
        err: failure,
        req: new Request('http://localhost/api/posts'),
      })

      expect(response.status).toBe(500)
      expect(log).toHaveBeenCalledExactlyOnceWith(failure)
      expect(init).toHaveBeenCalledTimes(1)
    } finally {
      log.mockRestore()
    }

    const retry = await Promise.all([getPayload(options), getPayload(options)])

    expect(retry[0]).toBe(payload)
    expect(retry[1]).toBe(payload)
    expect(await getPayload(options)).toBe(payload)
    expect(init).toHaveBeenCalledTimes(2)
  })

  it('should run onInit after retrying a failed database connection', async () => {
    const { connect, onInit, options } = await createOptions()
    const initError = new Error('Database unavailable')
    const optionsOnInit = vi.fn<NonNullable<InitOptions['onInit']>>()

    options.onInit = optionsOnInit
    connect.mockRejectedValueOnce(initError)

    await expect(getPayload(options)).rejects.toBe(initError)
    expect(initError).toHaveProperty('payloadInitError', true)
    expect(onInit).not.toHaveBeenCalled()
    expect(optionsOnInit).not.toHaveBeenCalled()

    const payload = await getPayload(options)

    expect(onInit).toHaveBeenCalledExactlyOnceWith(payload)
    expect(optionsOnInit).toHaveBeenCalledExactlyOnceWith(payload)
    expect(await getPayload(options)).toBe(payload)
    expect(connect).toHaveBeenCalledTimes(2)
    expect(onInit).toHaveBeenCalledTimes(1)
    expect(optionsOnInit).toHaveBeenCalledTimes(1)
  })

  it('should run onInit for concurrent callers sharing an options object', async () => {
    const { dbInit, onInit, options } = await createOptions()
    const [firstPayload, secondPayload] = await Promise.all([
      getPayload(options),
      getPayload(options),
    ])

    expect(firstPayload).toBe(secondPayload)
    expect(dbInit).toHaveBeenCalledTimes(1)
    expect(onInit).toHaveBeenCalledExactlyOnceWith(firstPayload)
    expect(await getPayload(options)).toBe(firstPayload)
    expect(onInit).toHaveBeenCalledTimes(1)
    expect(options).not.toHaveProperty('disableOnInit')
  })

  it('should respect explicit disableOnInit when retrying initialization', async () => {
    const { connect, onInit, options } = await createOptions()
    const optionsOnInit = vi.fn<NonNullable<InitOptions['onInit']>>()

    options.disableOnInit = true
    options.onInit = optionsOnInit
    connect.mockRejectedValueOnce(new Error('Database unavailable'))

    await expect(getPayload(options)).rejects.toThrow('Database unavailable')
    await getPayload(options)

    expect(connect).toHaveBeenCalledTimes(2)
    expect(onInit).not.toHaveBeenCalled()
    expect(optionsOnInit).not.toHaveBeenCalled()
    expect(options.disableOnInit).toBe(true)
  })
})
