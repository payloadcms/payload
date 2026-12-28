import { describe, expect, it, vi } from 'vitest'

import type { SanitizedConfig } from '../config/types.js'

import { createPayloadRequestFromWebRequest } from './createPayloadRequestFromWebRequest.js'
import { handleEndpoints } from './handleEndpoints.js'

vi.mock('./createPayloadRequestFromWebRequest.js', () => ({
  authenticateRequest: vi.fn(),
  createPayloadRequestFromWebRequest: vi.fn(() => {
    throw new Error('stop once the forwarded request is built')
  }),
}))

vi.mock('./routeError.js', () => ({
  routeError: vi.fn(() => Response.json({}, { status: 500 })),
}))

const overrideWithJSON = (body: Record<string, unknown>) =>
  handleEndpoints({
    config: {} as SanitizedConfig,
    request: new Request('http://localhost/api/posts', {
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
        'X-Payload-HTTP-Method-Override': 'GET',
      },
      method: 'POST',
    }),
  })

const forwardedURL = (): URL => {
  const [{ request }] = vi.mocked(createPayloadRequestFromWebRequest).mock.lastCall!
  return new URL(request.url)
}

describe('handleEndpoints - method override with a JSON body', () => {
  it('should forward locale and fallbackLocale as search params', async () => {
    await overrideWithJSON({ depth: 1, fallbackLocale: 'de', locale: 'en' })

    const url = forwardedURL()
    expect(url.pathname).toBe('/api/posts')
    expect(url.searchParams.get('locale')).toBe('en')
    expect(url.searchParams.get('fallbackLocale')).toBe('de')
  })

  it('should keep the path when only fallbackLocale is sent', async () => {
    await overrideWithJSON({ fallbackLocale: 'de' })

    const url = forwardedURL()
    expect(url.pathname).toBe('/api/posts')
    expect(url.searchParams.get('fallbackLocale')).toBe('de')
  })
})
