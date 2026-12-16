import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { PreferencesProvider, usePreferences } from './index.js'

vi.stubGlobal('process', { env: {} })

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('../Auth/index.js', () => ({ useAuth: () => ({ user: { id: 'user' } }) }))
vi.mock('../Config/index.js', () => ({
  useConfig: () => ({ config: { routes: { api: '/api' } } }),
}))
vi.mock('../Translation/index.js', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }))
vi.mock('../../utilities/api.js', () => ({ requests: mocks }))

test('should keep all merged callers pending until the shared write completes', async () => {
  let preferences: ReturnType<typeof usePreferences>
  let finishWrite: () => void
  const persisted = new Promise<Response>((resolve) => {
    finishWrite = () => resolve(new Response(null))
  })

  mocks.post.mockReset().mockReturnValue(persisted)

  function Consumer() {
    preferences = usePreferences()
    return null
  }

  await render(
    <PreferencesProvider>
      <Consumer />
    </PreferencesProvider>,
  )
  preferences!.syncPreference('view', {})

  const settled = vi.fn()
  const first = preferences!.setPreference('view', { first: true }, true).then(settled)
  const second = preferences!.setPreference('view', { second: true }, true).then(settled)

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  expect(settled).not.toHaveBeenCalled()
  expect(JSON.parse(mocks.post.mock.calls[0][1].body).value).toEqual({ first: true, second: true })

  finishWrite!()
  await Promise.all([first, second])
  expect(settled).toHaveBeenCalledTimes(2)
})

test('should reject all merged callers when persistence fails', async () => {
  let preferences: ReturnType<typeof usePreferences>
  let rejectWrite: (error: Error) => void
  const persisted = new Promise<void>((_resolve, reject) => {
    rejectWrite = reject
  })

  mocks.post.mockReset().mockReturnValue(persisted)

  function Consumer() {
    preferences = usePreferences()
    return null
  }

  await render(
    <PreferencesProvider>
      <Consumer />
    </PreferencesProvider>,
  )
  preferences!.syncPreference('view', {})

  const first = preferences!.setPreference('view', { first: true }, true)
  const second = preferences!.setPreference('view', { second: true }, true)
  const results = Promise.allSettled([first, second])

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  const error = new Error('write failed')

  rejectWrite!(error)
  expect(await results).toEqual([
    { status: 'rejected', reason: error },
    { status: 'rejected', reason: error },
  ])
})

test('should await an identical value while its write is in progress', async () => {
  let preferences: ReturnType<typeof usePreferences>
  let finishWrite: () => void
  const persisted = new Promise<Response>((resolve) => {
    finishWrite = () => resolve(new Response(null))
  })

  mocks.post.mockReset().mockReturnValue(persisted)

  function Consumer() {
    preferences = usePreferences()
    return null
  }

  await render(
    <PreferencesProvider>
      <Consumer />
    </PreferencesProvider>,
  )
  preferences!.syncPreference('view', {})

  const first = preferences!.setPreference('view', { selected: true }, true)

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  const settled = vi.fn()
  const second = preferences!.setPreference('view', { selected: true }, true).then(settled)

  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(settled).not.toHaveBeenCalled()
  finishWrite!()
  await Promise.all([first, second])
  expect(mocks.post).toHaveBeenCalledOnce()
})

test.each([{ selected: true }, true])(
  'should reject an identical-value caller when its in-flight write fails (%j)',
  async (value) => {
    let preferences: ReturnType<typeof usePreferences>
    let rejectWrite: (error: Error) => void
    const persisted = new Promise<void>((_resolve, reject) => {
      rejectWrite = reject
    })

    mocks.post.mockReset().mockReturnValue(persisted)

    function Consumer() {
      preferences = usePreferences()
      return null
    }

    await render(
      <PreferencesProvider>
        <Consumer />
      </PreferencesProvider>,
    )
    preferences!.syncPreference('view', null)

    const first = preferences!.setPreference('view', value, true)

    await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    const second = preferences!.setPreference('view', value, true)
    const results = Promise.allSettled([first, second])
    const error = new Error('write failed')

    rejectWrite!(error)
    expect(await results).toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ])
    expect(mocks.post).toHaveBeenCalledOnce()

    preferences!.syncPreference('view', { refreshed: true })
    expect(await preferences!.getPreference('view')).toEqual({ refreshed: true })
  },
)

test.each([{ selected: true }, 'grid'])(
  'should await an identical merged value while a non-merged write is pending (%j)',
  async (value) => {
    let preferences: ReturnType<typeof usePreferences>
    let finishWrite: () => void
    const persisted = new Promise<Response>((resolve) => {
      finishWrite = () => resolve(new Response(null))
    })

    mocks.post.mockReset().mockReturnValue(persisted)

    function Consumer() {
      preferences = usePreferences()
      return null
    }

    await render(
      <PreferencesProvider>
        <Consumer />
      </PreferencesProvider>,
    )

    const first = preferences!.setPreference('view', value)
    const settled = vi.fn()
    const second = preferences!.setPreference('view', value, true).then(settled)

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).not.toHaveBeenCalled()

    finishWrite!()
    await Promise.all([first, second])
    expect(settled).toHaveBeenCalledOnce()
    expect(mocks.post).toHaveBeenCalledOnce()
  },
)

test.each([{ selected: true }, 'grid'])(
  'should reject an identical merged value when a non-merged write fails (%j)',
  async (value) => {
    let preferences: ReturnType<typeof usePreferences>
    let rejectWrite: (error: Error) => void
    const persisted = new Promise<void>((_resolve, reject) => {
      rejectWrite = reject
    })

    mocks.post.mockReset().mockReturnValue(persisted)

    function Consumer() {
      preferences = usePreferences()
      return null
    }

    await render(
      <PreferencesProvider>
        <Consumer />
      </PreferencesProvider>,
    )

    const first = preferences!.setPreference('view', value)
    const second = preferences!.setPreference('view', value, true)
    const results = Promise.allSettled([first, second])
    const error = new Error('write failed')

    rejectWrite!(error)
    expect(await results).toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ])
    expect(mocks.post).toHaveBeenCalledOnce()

    preferences!.syncPreference('view', { refreshed: true })
    expect(await preferences!.getPreference('view')).toEqual({ refreshed: true })
  },
)

test('should ignore stale hydration until all queued merged writes finish', async () => {
  let preferences: ReturnType<typeof usePreferences>
  let finishFirstWrite: () => void
  let finishSecondWrite: () => void
  const firstWrite = new Promise<Response>((resolve) => {
    finishFirstWrite = () => resolve(new Response(null))
  })
  const secondWrite = new Promise<Response>((resolve) => {
    finishSecondWrite = () => resolve(new Response(null))
  })

  mocks.post.mockReset().mockReturnValueOnce(firstWrite).mockReturnValueOnce(secondWrite)

  function Consumer() {
    preferences = usePreferences()
    return null
  }

  await render(
    <PreferencesProvider>
      <Consumer />
    </PreferencesProvider>,
  )
  preferences!.syncPreference('view', {})

  const first = preferences!.setPreference('view', { first: true }, true)

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  preferences!.syncPreference('view', {})

  const second = preferences!.setPreference('view', { second: true }, true)

  await vi.waitFor(async () =>
    expect(await preferences!.getPreference('view')).toEqual({ first: true, second: true }),
  )
  finishFirstWrite!()
  await first
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2))
  expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual({ first: true, second: true })

  preferences!.syncPreference('view', {})
  expect(await preferences!.getPreference('view')).toEqual({ first: true, second: true })

  finishSecondWrite!()
  await second
  preferences!.syncPreference('view', { refreshed: true })
  expect(await preferences!.getPreference('view')).toEqual({ refreshed: true })
})

test.each([false, true])(
  'should preserve an earlier queued updater when a merged batch is rebased (nested: %j)',
  async (isNested) => {
    let preferences: ReturnType<typeof usePreferences>
    let finishFirstWrite: () => void
    const firstWrite = new Promise<Response>((resolve) => {
      finishFirstWrite = () => resolve(new Response(null))
    })

    mocks.post.mockReset().mockReturnValueOnce(firstWrite).mockResolvedValue(new Response(null))

    function Consumer() {
      preferences = usePreferences()
      return null
    }

    await render(
      <PreferencesProvider>
        <Consumer />
      </PreferencesProvider>,
    )

    const initial = { view: 'list', layout: 'A', other: false }
    const wrap = (value: Partial<typeof initial>) => (isNested ? { settings: value } : value)
    const key = 'collection-posts'

    preferences!.syncPreference(key, wrap(initial))

    const first = preferences!.setPreference(key, (current) => current)

    await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())

    const updater = preferences!.setPreference<
      Partial<typeof initial> & { settings?: Partial<typeof initial> }
    >(key, (current) => wrap({ ...(isNested ? current!.settings : current), layout: 'B' }))
    const merged = preferences!.setPreference(key, wrap({ view: 'grid' }), true)
    const coalesced = preferences!.setPreference(key, wrap({ view: 'grid', other: true }), true)

    // Wait until the batch is queued behind the blocked updater.
    await vi.waitFor(async () =>
      expect(await preferences!.getPreference(key)).toEqual(
        wrap({ view: 'grid', layout: 'A', other: true }),
      ),
    )
    expect(mocks.post).toHaveBeenCalledOnce()

    finishFirstWrite!()
    await Promise.all([first, updater, merged, coalesced])

    const expected = wrap({ view: 'grid', layout: 'B', other: true })

    expect(mocks.post).toHaveBeenCalledTimes(3)
    expect(JSON.parse(mocks.post.mock.calls[2][1].body).value).toEqual(expected)
    expect(await preferences!.getPreference(key)).toEqual(expected)
  },
)

test.each(['direct', 'merged', 'updater'])(
  'should reject a failed %s HTTP write and retry the same layout',
  async (mode) => {
    const preferences = await renderPreferences()
    const key = 'collection-posts'
    const previous = { documentLayout: 'table' }
    const next = { documentLayout: 'grid' }

    preferences.syncPreference(key, previous)
    mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: previous }))
    mocks.post
      .mockReset()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    const write =
      mode === 'updater'
        ? preferences.setPreference(key, () => next)
        : preferences.setPreference(key, next, mode === 'merged')

    await expect(write).rejects.toThrow('500')
    await preferences.setPreference(key, next, true)
    expect(mocks.get).toHaveBeenCalledOnce()
    expect(mocks.post).toHaveBeenCalledTimes(2)
    expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual(next)
    expect(await preferences.getPreference(key)).toEqual(next)
  },
)

test.each(['table', 'grid'])(
  'should keep a newer %s preference when an older grid write fails',
  async (layout) => {
    const preferences = await renderPreferences()
    const firstResponse = Promise.withResolvers<Response>()

    mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: null }))
    mocks.post
      .mockReset()
      .mockReturnValueOnce(firstResponse.promise)
      .mockResolvedValueOnce(new Response(null))

    const first = preferences.setPreference('view', 'grid')

    await preferences.setPreference('view', layout)
    firstResponse.resolve(new Response(null, { status: 500 }))
    await expect(first).rejects.toThrow('500')
    expect(await preferences.getPreference('view')).toBe(layout)
    expect(mocks.get).not.toHaveBeenCalled()
  },
)

test('should accept a refreshed preference after a failed write', async () => {
  const preferences = await renderPreferences()
  const saved = { documentLayout: 'table' }

  mocks.post.mockReset().mockResolvedValueOnce(new Response(null, { status: 403 }))
  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: saved }))

  await expect(
    preferences.setPreference('collection-posts', { documentLayout: 'grid' }),
  ).rejects.toThrow('403')
  await preferences.setPreference('collection-posts', saved, true)
  expect(mocks.post).toHaveBeenCalledOnce()
})

test.each(['direct', 'merged', 'updater'])(
  'should exclude a failed %s change from a queued merge',
  async (mode) => {
    const preferences = await renderPreferences()
    const key = 'collection-posts'
    const saved = { documentLayout: 'table', limit: 10 }
    const layout = { documentLayout: 'grid' }
    const view = { listViewType: 'hierarchy' }
    const firstResponse = Promise.withResolvers<Response>()

    preferences.syncPreference(key, saved)
    mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: saved }))
    mocks.post
      .mockReset()
      .mockReturnValueOnce(firstResponse.promise)
      .mockResolvedValueOnce(new Response(null))

    const first =
      mode === 'updater'
        ? preferences.setPreference(key, (current) => ({ ...current, ...layout }))
        : preferences.setPreference(key, { ...saved, ...layout }, mode === 'merged')

    await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
    const second = preferences.setPreference(key, view, true)

    await vi.waitFor(async () =>
      expect(await preferences.getPreference(key)).toEqual({ ...saved, ...layout, ...view }),
    )
    firstResponse.resolve(new Response(null, { status: 500 }))
    await expect(first).rejects.toThrow('500')
    await second

    expect(mocks.post).toHaveBeenCalledTimes(2)
    expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual({ ...saved, ...view })
    expect(await preferences.getPreference(key)).toEqual({ ...saved, ...view })
  },
)

test('should keep a newer write when an earlier read fails', async () => {
  const preferences = await renderPreferences()
  const read = Promise.withResolvers<Response>()
  const saved = { documentLayout: 'grid' }

  mocks.get.mockReset().mockReturnValueOnce(read.promise)
  mocks.post.mockReset().mockResolvedValueOnce(new Response(null))
  const pending = preferences.getPreference('view')

  await preferences.setPreference('view', saved)
  read.resolve(new Response(null, { status: 500 }))
  await expect(pending).rejects.toThrow('500')
  expect(await preferences.getPreference('view')).toEqual(saved)
  expect(mocks.get).toHaveBeenCalledOnce()
})

test('should resume queued updates after a failed preference read', async () => {
  const preferences = await renderPreferences()
  const key = 'collection-posts'
  const saved = { documentLayout: 'table', limit: 10 }
  const updateLayout = vi.fn(() => ({ documentLayout: 'grid' }))

  mocks.get
    .mockReset()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ value: saved }))
  mocks.post.mockReset().mockResolvedValue(new Response(null))

  const first = preferences.setPreference(key, updateLayout)
  const second = preferences.setPreference(key, (current) => ({
    ...current,
    listViewType: 'hierarchy',
  }))

  await expect(first).rejects.toThrow('500')
  await second
  expect(updateLayout).not.toHaveBeenCalled()
  expect(mocks.post).toHaveBeenCalledOnce()
  expect(JSON.parse(mocks.post.mock.calls[0][1].body).value).toEqual({
    ...saved,
    listViewType: 'hierarchy',
  })
})

test('should allow a first update when the server confirms the preference is missing', async () => {
  const preferences = await renderPreferences()
  const updater = vi.fn(() => ({ documentLayout: 'grid' }))

  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: null }))
  mocks.post.mockReset().mockResolvedValueOnce(new Response(null))

  await preferences.setPreference('collection-posts', updater)
  expect(updater).toHaveBeenCalledWith(null)
  expect(mocks.post).toHaveBeenCalledOnce()
})

async function renderPreferences() {
  let preferences: ReturnType<typeof usePreferences>

  function Consumer() {
    preferences = usePreferences()
    return null
  }

  await render(
    <PreferencesProvider>
      <Consumer />
    </PreferencesProvider>,
  )

  return preferences!
}
