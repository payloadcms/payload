import { describe, expect, it, vi } from 'vitest'

import { createAzureAdapter } from './adapter.js'

describe('static handler invalid filenames', () => {
  it('should rethrow the 400 APIError instead of returning a 500', async () => {
    const adapter = createAzureAdapter({
      allowContainerCreate: false,
      baseURL: 'https://account.blob.core.windows.net',
      clientUploads: false,
      containerName: 'media',
      createContainerIfNotExists: vi.fn(),
      getStorageClient: () => ({ getBlobClient: vi.fn() }) as never,
    })
    const generatedAdapter = adapter({
      collection: { fields: [], slug: 'media', upload: {} },
      prefix: 'media',
    })
    const error = vi.fn()

    await expect(
      generatedAdapter.staticHandler(
        { headers: new Headers(), payload: { find: vi.fn(), logger: { error } } } as never,
        { params: { collection: 'media', filename: 'og-site.jpg\\' } },
      ),
    ).rejects.toMatchObject({ message: 'Invalid filename', status: 400 })
    expect(error).not.toHaveBeenCalled()
  })
})
