import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'

import { PreferencesProvider, usePreferences } from './index.js'

vi.stubGlobal('process', { env: {} })

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  useAuth: vi.fn<() => { user: null | { collection?: string; id: string } }>(() => ({
    user: { collection: 'users', id: 'user' },
  })),
}))

vi.mock('../Auth/index.js', () => ({ useAuth: mocks.useAuth }))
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

test('should base a queued updater on the earlier save while a later replacement is pending', async () => {
  const preferences = await renderPreferences()
  const key = 'collection-posts'
  const table = { documentLayout: 'table', limit: 10 }
  const firstResponse = Promise.withResolvers<Response>()
  const gridResponse = Promise.withResolvers<Response>()

  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: table }))
  mocks.post
    .mockReset()
    .mockReturnValueOnce(firstResponse.promise)
    .mockReturnValueOnce(gridResponse.promise)
    .mockResolvedValueOnce(new Response(null))

  const first = preferences.setPreference(key, table)
  const update = preferences.setPreference(key, (current) => ({ ...current, limit: 20 }))
  const grid = preferences.setPreference(key, { ...table, documentLayout: 'grid' })

  firstResponse.resolve(new Response(null))
  await Promise.all([first, update])
  gridResponse.resolve(new Response(null, { status: 500 }))
  await expect(grid).rejects.toThrow('500')
  expect(JSON.parse(mocks.post.mock.calls[2][1].body).value).toEqual({ ...table, limit: 20 })
})

test('should reject a duplicate layout change even if a queued limit change succeeds', async () => {
  const preferences = await renderPreferences()
  const key = 'collection-posts'
  const table = { documentLayout: 'table', limit: 10 }
  const grid = { documentLayout: 'grid' }
  const response = Promise.withResolvers<Response>()

  preferences.syncPreference(key, table)
  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: table }))
  mocks.post.mockReset().mockReturnValueOnce(response.promise).mockResolvedValue(new Response(null))

  const first = preferences.setPreference(key, grid, true)

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  const limit = preferences.setPreference(key, { limit: 20 }, true)

  await vi.waitFor(async () =>
    expect(await preferences.getPreference(key)).toEqual({ ...grid, limit: 20 }),
  )
  const duplicate = preferences.setPreference(key, grid, true)
  const results = Promise.allSettled([first, limit, duplicate])

  response.resolve(new Response(null, { status: 500 }))
  expect(await results).toMatchObject([
    { status: 'rejected' },
    { status: 'fulfilled' },
    { status: 'rejected' },
  ])
  expect(mocks.post).toHaveBeenCalledTimes(2)
  expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual({ ...table, limit: 20 })
})

test('should share an immediate HTTP failure with an identical merged caller', async () => {
  const preferences = await renderPreferences()

  mocks.post.mockReset().mockResolvedValue(new Response(null, { status: 500 }))
  const first = preferences.setPreference('view', 'grid')
  const duplicate = preferences.setPreference('view', 'grid', true)

  expect(await Promise.allSettled([first, duplicate])).toMatchObject([
    { status: 'rejected' },
    { status: 'rejected' },
  ])
  expect(mocks.post).toHaveBeenCalledOnce()
})

test('should keep the last collapsed rows when a field is reverted in the same batch', async () => {
  const preferences = await renderPreferences()
  const key = 'collection-posts-1'
  const expanded = { fields: { items: { collapsed: [] } } }

  preferences.syncPreference(key, expanded)
  mocks.post.mockReset().mockResolvedValue(new Response(null))

  const collapse = preferences.setPreference(key, { fields: { items: { collapsed: ['1'] } } }, true)
  const expand = preferences.setPreference(key, expanded, true)

  await Promise.all([collapse, expand])
  expect(await preferences.getPreference(key)).toEqual(expanded)
  expect(mocks.post).not.toHaveBeenCalled()
})

test('should preserve a successful read when a concurrent direct save fails', async () => {
  const preferences = await renderPreferences()
  const key = 'collection-posts'
  const saved = { documentLayout: 'table', limit: 10 }
  const read = Promise.withResolvers<Response>()

  mocks.get.mockReset().mockReturnValueOnce(read.promise)
  mocks.post
    .mockReset()
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(null))

  const update = preferences.setPreference(key, (current) => ({
    ...current,
    documentLayout: 'grid',
  }))

  await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledOnce())
  await expect(preferences.setPreference(key, saved)).rejects.toThrow('500')
  read.resolve(Response.json({ value: saved }))
  await update
  expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual({
    ...saved,
    documentLayout: 'grid',
  })
})

test('should share a queued merge failure after a later direct save completes', async () => {
  const preferences = await renderPreferences()
  const key = 'collection-posts'
  const table = { documentLayout: 'table' }
  const grid = { documentLayout: 'grid' }
  const response = Promise.withResolvers<Response>()

  preferences.syncPreference(key, table)
  mocks.post
    .mockReset()
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))

  const first = preferences.setPreference(key, () => table)

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  const queued = preferences.setPreference(key, grid, true)

  await vi.waitFor(async () => expect(await preferences.getPreference(key)).toEqual(grid))
  await preferences.setPreference(key, table)
  const duplicate = preferences.setPreference(key, grid, true)
  const results = Promise.allSettled([queued, duplicate])

  response.resolve(new Response(null))
  await first
  expect(await results).toMatchObject([{ status: 'rejected' }, { status: 'rejected' }])
  expect(mocks.post).toHaveBeenCalledTimes(3)
})

test('should discard queued field changes when another user signs in', async () => {
  let preferences: ReturnType<typeof usePreferences>
  const key = 'collection-posts-1'
  const firstResponse = Promise.withResolvers<Response>()
  const changes = { fields: { items: { collapsed: ['1'] } } }

  function Consumer() {
    preferences = usePreferences()
    return null
  }

  const provider = () => (
    <PreferencesProvider>
      <Consumer />
    </PreferencesProvider>
  )
  const view = await render(provider())

  mocks.post
    .mockReset()
    .mockReturnValueOnce(firstResponse.promise)
    .mockResolvedValue(new Response(null))
  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: {} }))
  const first = preferences!.setPreference(key, {})
  const queued = preferences!.setPreference(key, changes, true)
  const result = Promise.allSettled([queued])

  await vi.waitFor(async () => expect(await preferences!.getPreference(key)).toEqual(changes))
  mocks.useAuth.mockReturnValueOnce({ user: null })
  await view.rerender(provider())
  mocks.useAuth.mockReturnValueOnce({ user: { id: 'another-user' } })
  await view.rerender(provider())
  firstResponse.resolve(new Response(null))
  await first
  expect(await result).toMatchObject([{ status: 'rejected' }])
  expect(mocks.post).toHaveBeenCalledOnce()
  expect(mocks.get).not.toHaveBeenCalled()
})

test('should refetch when an old read outlives a successful save and a failed replacement', async () => {
  const preferences = await renderPreferences()
  const read = Promise.withResolvers<Response>()
  const saved = { documentLayout: 'table', limit: 20 }

  mocks.get
    .mockReset()
    .mockReturnValueOnce(read.promise)
    .mockResolvedValueOnce(Response.json({ value: saved }))
  mocks.post
    .mockReset()
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response(null))

  const pending = preferences.getPreference('view')

  await preferences.setPreference('view', saved)
  await expect(preferences.setPreference('view', { ...saved, limit: 30 })).rejects.toThrow('500')
  read.resolve(Response.json({ value: { ...saved, limit: 10 } }))

  expect(await pending).toEqual(saved)
  await preferences.setPreference('view', { documentLayout: 'grid' }, true)
  expect(mocks.get).toHaveBeenCalledTimes(2)
  expect(JSON.parse(mocks.post.mock.calls[2][1].body).value).toEqual({
    documentLayout: 'grid',
    limit: 20,
  })
})

test('should reapply a compound request after an intervening change and a failed revert', async () => {
  const preferences = await renderPreferences()
  const first = Promise.withResolvers<Response>()
  const revert = Promise.withResolvers<Response>()
  const requested = { documentLayout: 'grid', limit: 20 }
  const intermediate = { ...requested, limit: 10 }
  const settled = vi.fn()

  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: intermediate }))
  mocks.post
    .mockReset()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(new Response(null))
    .mockReturnValueOnce(revert.promise)
    .mockResolvedValueOnce(new Response(null))

  const initial = preferences.setPreference('view', requested)
  const lower = preferences.setPreference('view', { limit: 10 }, true)

  await vi.waitFor(async () =>
    expect(await preferences.getPreference('view')).toEqual(intermediate),
  )
  const restore = preferences.setPreference('view', { limit: 20 }, true)

  await vi.waitFor(async () => expect(await preferences.getPreference('view')).toEqual(requested))
  const duplicate = preferences.setPreference('view', requested, true).then(settled)

  first.resolve(new Response(null))
  await Promise.all([initial, lower])
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(3))
  expect(settled).not.toHaveBeenCalled()

  revert.resolve(new Response(null, { status: 500 }))
  await expect(restore).rejects.toThrow('500')
  await duplicate
  expect(JSON.parse(mocks.post.mock.calls[3][1].body).value).toEqual(requested)
  expect(await preferences.getPreference('view')).toEqual(requested)
})

test('should merge onto a replacement that starts during batching', async () => {
  const preferences = await renderPreferences()
  const response = Promise.withResolvers<Response>()
  const replacement = { columns: ['title'], documentLayout: 'table', limit: 20 }
  const layout = { documentLayout: 'grid' }

  preferences.syncPreference('view', { documentLayout: 'table', limit: 10 })
  mocks.post
    .mockReset()
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(new Response(null))

  const merged = preferences.setPreference('view', layout, true)
  const direct = preferences.setPreference('view', replacement)

  await vi.waitFor(async () =>
    expect(await preferences.getPreference('view')).toEqual({ ...replacement, ...layout }),
  )
  expect(mocks.post).toHaveBeenCalledOnce()
  response.resolve(new Response(null))
  await Promise.all([merged, direct])
  expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual({ ...replacement, ...layout })
})

test('should order an in-flight merge, a replacement and a repeat of the first change', async () => {
  const preferences = await renderPreferences()
  const response = Promise.withResolvers<Response>()
  const replacement = { limit: 20 }
  const layout = { documentLayout: 'grid' }

  preferences.syncPreference('view', { limit: 10 })
  mocks.post.mockReset().mockReturnValueOnce(response.promise).mockResolvedValue(new Response(null))
  const merged = preferences.setPreference('view', layout, true)

  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledOnce())
  const direct = preferences.setPreference('view', replacement)
  const repeat = preferences.setPreference('view', layout, true)

  expect(mocks.post).toHaveBeenCalledOnce()
  response.resolve(new Response(null))
  await Promise.all([merged, direct, repeat])
  expect(JSON.parse(mocks.post.mock.calls[1][1].body).value).toEqual(replacement)
  expect(JSON.parse(mocks.post.mock.calls[2][1].body).value).toEqual({ ...replacement, ...layout })
})

test('should identify the originating account on queued preference requests', async () => {
  const preferences = await renderPreferences()
  const userKey = encodeURIComponent(JSON.stringify(['users', 'user']))

  mocks.get.mockReset().mockResolvedValueOnce(Response.json({ value: {} }))
  mocks.post.mockReset().mockResolvedValueOnce(new Response(null))

  await preferences.setPreference('doc', { fields: { items: { collapsed: ['1'] } } }, true)
  expect(mocks.get.mock.calls[0][1].headers['X-Payload-Preference-User']).toBe(userKey)
  expect(mocks.post.mock.calls[0][1].headers['X-Payload-Preference-User']).toBe(userKey)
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
