import { describe, expect, it, vi } from 'vitest'

import { isGitHubReleasePublished, publishGitHubRelease } from './publishGitHubRelease.js'

const jsonResponse = (body: unknown, ok = true): Response =>
  ({
    ok,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as Response

describe('isGitHubReleasePublished', () => {
  const tag = 'v4.0.0-beta.10'

  it.each([
    { status: 200, published: true },
    { status: 404, published: false },
  ])('should return $published on status $status', async ({ published, status }) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }))

    await expect(isGitHubReleasePublished({ fetchImpl, tag })).resolves.toBe(published)
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.github.com/repos/payloadcms/payload/releases/tags/v4.0.0-beta.10',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('should fail when GitHub cannot confirm whether the release exists', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Service unavailable', { status: 503 }))

    await expect(isGitHubReleasePublished({ fetchImpl, tag })).rejects.toThrow(
      'Service unavailable',
    )
  })
})

describe('publishGitHubRelease', () => {
  it('should POST a new published release when none exists for the tag', async () => {
    const fetchImpl = vi
      .fn()
      // page 1 of GET /releases: empty list -> no existing release
      .mockResolvedValueOnce(jsonResponse([]))
      // POST /releases
      .mockResolvedValueOnce(jsonResponse({ html_url: 'https://gh/new' }))

    const { releaseUrl } = await publishGitHubRelease({
      branch: 'main',
      makeLatest: true,
      tag: 'v4.0.0-canary.10',
      releaseNotes: 'notes',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(releaseUrl).toBe('https://gh/new')
    const lastCall = fetchImpl.mock.calls.at(-1)!
    expect(lastCall[1].method).toBe('POST')
    expect(JSON.parse(lastCall[1].body).draft).toBe(false)
  })

  it.each([
    { tag: 'v4.0.0-beta.0', isPrerelease: true },
    { tag: 'v4.0.0-canary.10', isPrerelease: true },
    { tag: 'v4.0.0', isPrerelease: false },
  ])('should set prerelease=$isPrerelease for $tag', async ({ tag, isPrerelease }) => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ html_url: 'https://gh/new' }))

    await publishGitHubRelease({
      branch: 'main',
      makeLatest: true,
      tag,
      releaseNotes: 'notes',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    const postBody = JSON.parse(fetchImpl.mock.calls.at(-1)![1].body)
    expect(postBody.prerelease).toBe(isPrerelease)
  })

  it('should PATCH and publish an existing draft release found by tag_name', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 42, draft: true, tag_name: 'v4.0.0-canary.10', html_url: 'https://gh/existing' },
        ]),
      )
      .mockResolvedValueOnce(jsonResponse({ html_url: 'https://gh/existing' }))

    const { releaseUrl } = await publishGitHubRelease({
      branch: 'main',
      makeLatest: true,
      tag: 'v4.0.0-canary.10',
      releaseNotes: 'notes',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(releaseUrl).toBe('https://gh/existing')
    const patchCall = fetchImpl.mock.calls.at(-1)!
    expect(patchCall[0]).toContain('/releases/42')
    expect(patchCall[1].method).toBe('PATCH')
    expect(JSON.parse(patchCall[1].body)).toEqual({
      body: 'notes',
      draft: false,
      name: 'v4.0.0-canary.10',
      prerelease: true,
    })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('existing draft release'))

    log.mockRestore()
  })

  it('should leave an already-published release unchanged and return its URL', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse([
          { id: 7, draft: false, tag_name: 'v4.0.0-canary.10', html_url: 'https://gh/published' },
        ]),
      )

    const { releaseUrl } = await publishGitHubRelease({
      branch: 'main',
      makeLatest: true,
      tag: 'v4.0.0-canary.10',
      releaseNotes: 'notes',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(releaseUrl).toBe('https://github.com/payloadcms/payload/releases/tag/v4.0.0-canary.10')
    // Only the list call happened — no PATCH/POST was attempted.
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^::warning .*left unchanged/))

    log.mockRestore()
  })

  it('should throw when the release response has no html_url', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({}))

    await expect(
      publishGitHubRelease({
        branch: 'main',
        makeLatest: true,
        tag: 'v4.0.0-canary.10',
        releaseNotes: 'notes',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/html_url/)
  })

  it('should scan only the newest page and silently treat a not-found tag as new', async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) => ({
      id: i,
      draft: true,
      tag_name: `v4.0.0-canary.${i}`,
    }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(fullPage)) // page 1: 100 items, target absent
      .mockResolvedValueOnce(jsonResponse({ html_url: 'https://gh/new' })) // POST (treated as new)

    const { releaseUrl } = await publishGitHubRelease({
      branch: 'main',
      makeLatest: true,
      tag: 'v4.0.0-beta.0',
      releaseNotes: 'notes',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(releaseUrl).toBe('https://gh/new')
    // Only the first page is listed — no page-2 fetch — then a POST.
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[0]![0]).toContain('page=1')
    expect(fetchImpl.mock.calls.at(-1)![1].method).toBe('POST')
    expect(warn).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()

    warn.mockRestore()
    log.mockRestore()
  })

  it.each([
    { makeLatest: true, expected: undefined },
    { makeLatest: false, expected: 'false' },
  ])(
    'should send make_latest $expected in the POST body when makeLatest is $makeLatest',
    async ({ makeLatest, expected }) => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse([]))
        .mockResolvedValueOnce(jsonResponse({ html_url: 'https://gh/new' }))

      await publishGitHubRelease({
        branch: '3.x',
        fetchImpl,
        makeLatest,
        releaseNotes: 'notes',
        tag: 'v3.90.3',
      })

      const postInit = fetchImpl.mock.calls.at(-1)?.[1]
      expect(postInit?.method).toBe('POST')
      expect(JSON.parse(String(postInit?.body)).make_latest).toBe(expected)
    },
  )

  it.each([
    { makeLatest: true, expected: undefined },
    { makeLatest: false, expected: 'false' },
  ])(
    'should send make_latest $expected in the PATCH body when makeLatest is $makeLatest',
    async ({ makeLatest, expected }) => {
      const fetchImpl = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse([
            { id: 42, draft: true, tag_name: 'v3.90.3', html_url: 'https://gh/existing' },
          ]),
        )
        .mockResolvedValueOnce(jsonResponse({ html_url: 'https://gh/existing' }))

      await publishGitHubRelease({
        branch: '3.x',
        fetchImpl,
        makeLatest,
        releaseNotes: 'notes',
        tag: 'v3.90.3',
      })

      const patchInit = fetchImpl.mock.calls.at(-1)?.[1]
      expect(patchInit?.method).toBe('PATCH')
      expect(JSON.parse(String(patchInit?.body)).make_latest).toBe(expected)
    },
  )
})
