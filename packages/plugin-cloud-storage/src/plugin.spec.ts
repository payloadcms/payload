import type { AddressInfo } from 'node:net'
import type { Config, PayloadRequest, UploadConfig } from 'payload'

import type { Adapter } from './types.js'

import { createServer } from 'node:http'
import { downloadFileToBuffer } from 'payload/internal'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { cloudStoragePlugin } from './plugin.js'

const collectionSlug = 'media'

describe('cloudStoragePlugin external file fetching', () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Length': '12',
      'Content-Type': 'text/plain',
    })
    res.end('stored file\n')
  })

  let port: number

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, resolve))
    port = (server.address() as AddressInfo).port
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  })

  it('should filter private URLs when Payload file access control is disabled', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const uploadConfig = buildUploadConfig()

    await expect(
      fetchExternalFile({ uploadConfig, url: `http://127.0.0.1:${port}/file.txt` }),
    ).rejects.toThrow('Blocked unsafe attempt to 127.0.0.1')
  })

  it('should allow private URLs when skipSafeFetch is explicitly true', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const uploadConfig = buildUploadConfig(true)

    const file = await fetchExternalFile({
      uploadConfig,
      url: `http://127.0.0.1:${port}/file.txt`,
    })

    expect(file.data.toString()).toBe('stored file\n')
  })

  it('should allow private URLs that match an explicit skipSafeFetch allowlist', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const uploadConfig = buildUploadConfig([
      {
        hostname: '127.0.0.1',
        port: String(port),
        protocol: 'http',
      },
    ])

    const file = await fetchExternalFile({
      uploadConfig,
      url: `http://127.0.0.1:${port}/file.txt`,
    })

    expect(file.data.toString()).toBe('stored file\n')
  })

  it('should allow localhost URLs outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const uploadConfig = buildUploadConfig()

    const file = await fetchExternalFile({
      uploadConfig,
      url: `http://localhost:${port}/file.txt`,
    })

    expect(file.data.toString()).toBe('stored file\n')
  })
})

function buildUploadConfig(skipSafeFetch?: UploadConfig['skipSafeFetch']): UploadConfig {
  const config = cloudStoragePlugin({
    collections: {
      [collectionSlug]: {
        adapter: () => ({
          copyFile: async () => undefined,
          deleteFile: async () => undefined,
          handleDelete: async () => undefined,
          handleUpload: async () => undefined,
          name: 'test-adapter',
          staticHandler: async () => new Response(null, { status: 404 }),
        }),
        disablePayloadAccessControl: true,
      },
    },
  })({
    collections: [
      {
        fields: [],
        slug: collectionSlug,
        upload: typeof skipSafeFetch === 'undefined' ? true : { skipSafeFetch },
      },
    ],
  } as Config)

  const uploadConfig = config.collections?.[0]?.upload
  if (!uploadConfig || typeof uploadConfig !== 'object') {
    throw new Error('Expected an upload configuration')
  }

  return uploadConfig
}

async function fetchExternalFile({
  uploadConfig,
  url,
}: {
  uploadConfig: UploadConfig
  url: string
}) {
  return downloadFileToBuffer({
    data: {
      filename: 'file.txt',
      url,
    },
    req: {
      headers: new Headers(),
      payload: {
        config: {
          cookiePrefix: 'payload',
        },
      },
    } as PayloadRequest,
    uploadConfig,
  })
}

const adapter = () => ({
  copyFile: async () => undefined,
  deleteFile: async () => undefined,
  handleDelete: () => undefined,
  handleUpload: () => undefined,
  name: 'test-adapter',
  staticHandler: () => new Response(),
})

describe('cloudStoragePlugin', () => {
  it('should reject an adapter without key deletion during configuration', () => {
    const legacyAdapter = (() => ({ ...adapter(), deleteFile: undefined })) as unknown as Adapter

    expect(() =>
      cloudStoragePlugin({
        collections: { media: { adapter: legacyAdapter } },
      })({
        collections: [{ fields: [], slug: 'media', upload: true }],
      } as Config),
    ).toThrow('deleteFile')
  })

  it('should normalize a stored prefix during a server-mediated upload', async () => {
    const config = cloudStoragePlugin({
      collections: {
        media: { adapter },
      },
    } as any)({
      collections: [{ fields: [], slug: 'media', upload: true }],
    } as any)
    const hooks = config.collections?.[0]?.hooks?.beforeChange || []
    const req = {
      context: {},
      file: { mimetype: 'image/png', name: 'photo.png', size: 42 },
    }
    let data = { filename: 'photo.png', prefix: '/tenant/../acme' }

    for (const hook of hooks) {
      const result = await hook({ data, operation: 'create', req } as any)
      data = result || data
    }

    expect(data.prefix).toBe('tenant/acme')
  })
})

describe('cloudStoragePlugin stored object reads', () => {
  const baseAdapter = {
    copyFile: async () => undefined,
    deleteFile: async () => undefined,
    handleDelete: async () => undefined,
    handleUpload: async () => undefined,
    name: 'test-adapter',
    staticHandler: async () => new Response(null, { status: 404 }),
  }
  const getUploadConfig = (adapter: ReturnType<Adapter>): UploadConfig => {
    const config = cloudStoragePlugin({
      collections: { [collectionSlug]: { adapter: () => adapter } },
    })({ collections: [{ fields: [], slug: collectionSlug, upload: true }] } as Config)
    const upload = config.collections?.[0]?.upload

    if (!upload || typeof upload !== 'object') {
      throw new Error('Expected an upload configuration')
    }

    return upload
  }

  it('should pass the storage path and range to the adapter', async () => {
    const getObject = vi.fn(async () => ({ stream: new Blob(['ab']).stream() }))
    const headObject = vi.fn(async () => ({ sizeInBytes: 2 }))
    const { fileOperations } = getUploadConfig({ ...baseAdapter, getObject, headObject })
    const req = {} as PayloadRequest

    await fileOperations!.headObject!({ key: 'media/a.png', req })
    await fileOperations!.getObject!({
      key: 'media/a.png',
      objectVersion: 'v1',
      range: { endByte: 2, startByte: 0 },
      req,
    })

    expect(headObject).toHaveBeenCalledWith(
      expect.objectContaining({ req, storageFilePath: 'media/a.png' }),
    )
    expect(getObject).toHaveBeenCalledWith(
      expect.objectContaining({
        objectVersion: 'v1',
        range: { endByte: 2, startByte: 0 },
        storageFilePath: 'media/a.png',
      }),
    )
  })

  it('should leave both reads out when the adapter has neither', () => {
    const { fileOperations } = getUploadConfig(baseAdapter)

    expect(fileOperations?.getObject).toBeUndefined()
    expect(fileOperations?.headObject).toBeUndefined()
  })

  it('should fail when the adapter has only one of the two reads', () => {
    expect(() =>
      getUploadConfig({ ...baseAdapter, headObject: async () => ({ sizeInBytes: 1 }) }),
    ).toThrow('Storage adapter "test-adapter" must implement both headObject and getObject')
  })
})
