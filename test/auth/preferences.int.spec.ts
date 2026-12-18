import { getPreferenceUserKey } from 'payload/shared'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { preferencesSlug, publicUsersSlug, slug } from './shared.js'

test.suite('Preference sessions', { config: './config.ts' }, () => {
  const path = `/${preferencesSlug}/display-settings` as const
  const body = JSON.stringify({ value: { theme: 'dark' } })

  test('should reject a write queued under another account without saving it', async ({
    restClient,
  }) => {
    await restClient.login({ slug })
    const response = await restClient.POST(path, {
      body,
      headers: {
        'X-Payload-Preference-User': encodeURIComponent(JSON.stringify([slug, 'previous-user'])),
      },
    })

    expect(response.status).toBe(403)
    const current = await restClient.GET(path)

    expect((await current.json()).value).toBeNull()
  })

  test('should reject a read for the same ID in another auth collection', async ({
    restClient,
  }) => {
    const { user } = await restClient.login({ slug })
    const response = await restClient.GET(path, {
      headers: {
        'X-Payload-Preference-User': getPreferenceUserKey({
          user: { ...user, collection: publicUsersSlug },
        }),
      },
    })

    expect(response.status).toBe(403)
  })

  test('should save when the account still matches', async ({ restClient }) => {
    const { user } = await restClient.login({ slug })
    const response = await restClient.POST(path, {
      body,
      headers: {
        'X-Payload-Preference-User': getPreferenceUserKey({ user }),
      },
    })

    expect(response.status).toBe(200)
    expect((await response.json()).doc.value).toEqual({ theme: 'dark' })
  })
})
