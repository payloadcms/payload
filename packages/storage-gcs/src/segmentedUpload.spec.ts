import type { Storage } from '@google-cloud/storage'
import type { PayloadRequest, ReservedObject } from 'payload'

import { APIError } from 'payload'
import { UPLOAD_STAGING_PREFIX } from 'payload/internal'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@payloadcms/plugin-cloud-storage/utilities', () => ({
  resolveSignedURLKey: vi.fn(async () => ({
    sanitizedFilename: 'video.mp4',
    storageFilePath: 'key/video.mp4',
    uploadReference: { _objectKey: 'key', prefix: '' },
  })),
}))

import { createSegmentedUpload } from './segmentedUpload.js'

const object: ReservedObject = {
  _objectKey: 'key',
  filename: 'video.mp4',
  prefix: '',
  storageFilePath: 'key/video.mp4',
}

const partsPrefix = `${UPLOAD_STAGING_PREFIX}key/video.mp4/`

const partPath = (number: number) => `${partsPrefix}${String(number).padStart(5, '0')}`

const req = {} as PayloadRequest

const providerState = { contentType: 'video/mp4' }

const apiError = (code: number) => Object.assign(new Error('ApiError'), { code })

type StoredObject = { contentType?: string; generation?: number; size: number }

/**
 * An in-memory bucket with the calls the segmented upload makes. Like GCS, every write gets a new
 * generation, and a compose fails when a source pinned to a generation was replaced since.
 */
const createFakeBucket = ({
  afterCombine,
  objects = {},
}: {
  /** Runs after each compose wrote its destination, before the compose returns. */
  afterCombine?: (name: string) => void
  objects?: Record<string, StoredObject>
} = {}) => {
  let nextGeneration = 1
  const stored = new Map(
    Object.entries(objects).map(([name, value]) => [
      name,
      { ...value, generation: nextGeneration++ },
    ]),
  )
  /** Writes the object again under the same name, as a new generation. */
  const rewrite = (name: string) => {
    stored.set(name, { ...stored.get(name)!, generation: nextGeneration++ })
  }
  const files = new Map<string, ReturnType<typeof createFile>>()

  const createFile = (name: string) => ({
    name,
    delete: vi.fn(async ({ ignoreNotFound }: { ignoreNotFound?: boolean } = {}) => {
      if (!stored.delete(name) && !ignoreNotFound) {
        throw apiError(404)
      }
    }),
    getMetadata: vi.fn(async () => {
      const storedObject = stored.get(name)

      if (!storedObject) {
        throw apiError(404)
      }

      return [{ contentType: storedObject.contentType, size: String(storedObject.size) }]
    }),
    getSignedUrl: vi.fn(async () => [`https://storage.googleapis.com/bucket/${name}?sig`]),
    metadata: {} as Record<string, unknown>,
  })

  // One instance per name, so tests can assert calls on it.
  const file = (name: string) => {
    if (!files.has(name)) {
      files.set(name, createFile(name))
    }

    return files.get(name)!
  }

  const combine = vi.fn(
    async (
      sources: { metadata?: Record<string, unknown>; name: string }[],
      destination: ReturnType<typeof file> | string,
      _options?: Record<string, unknown>,
    ) => {
      const destinationFile = typeof destination === 'string' ? file(destination) : destination

      for (const { metadata, name } of sources) {
        if (
          metadata?.generation !== undefined &&
          String(metadata.generation) !== String(stored.get(name)?.generation)
        ) {
          throw apiError(412)
        }
      }

      const generation = nextGeneration++

      stored.set(destinationFile.name, {
        contentType: destinationFile.metadata.contentType as string | undefined,
        generation,
        size: sources.reduce((total, { name }) => total + stored.get(name)!.size, 0),
      })

      afterCombine?.(destinationFile.name)

      // Like the SDK: the written object's resource comes back as the second value.
      return [destinationFile, { generation: String(generation) }] as const
    },
  )

  const bucket = {
    combine,
    file,
    getFiles: vi.fn(async ({ prefix = '' }: { prefix?: string } = {}) => [
      [...stored.keys()]
        .filter((name) => name.startsWith(prefix))
        .sort()
        .map((name) =>
          Object.assign(file(name), {
            metadata: {
              generation: String(stored.get(name)!.generation),
              size: String(stored.get(name)!.size),
            },
          }),
        ),
    ]),
  }

  return { bucket, rewrite, stored }
}

const createCapability = ({ bucket }: { bucket: ReturnType<typeof createFakeBucket>['bucket'] }) =>
  createSegmentedUpload({
    bucket: 'bucket',
    collectionPrefix: '',
    getStorageClient: () => ({ bucket: () => bucket }) as unknown as Storage,
  })

const stageParts = ({ count, size }: { count: number; size: number }) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [partPath(i + 1), { size }]))

describe('GCS segmented uploads', () => {
  it('should sign each segment for its own staged object, never the final path', async () => {
    const { bucket } = createFakeBucket()
    const requests = await createCapability({ bucket }).getSegmentRequests({
      collectionSlug: 'videos',
      expiresIn: 900,
      mimeType: 'video/mp4',
      object,
      providerState,
      req,
      segments: [
        { end: 5, number: 1, start: 0 },
        { end: 10, number: 12, start: 5 },
      ],
    })

    expect(
      requests.map(({ method, number, url }) => ({ method, number, path: new URL(url).pathname })),
    ).toEqual([
      { method: 'PUT', number: 1, path: `/bucket/${partPath(1)}` },
      { method: 'PUT', number: 12, path: `/bucket/${partPath(12)}` },
    ])
  })

  it('should report staged parts and ignore intermediates and foreign objects', async () => {
    const { bucket } = createFakeBucket({
      objects: {
        ...stageParts({ count: 2, size: 5 }),
        [`${partsPrefix}composed-1-1`]: { size: 10 },
        [`${partsPrefix}notes.txt`]: { size: 1 },
        'key/video.mp4-other/00001': { size: 1 },
      },
    })

    await expect(
      createCapability({ bucket }).reconcile({ object, providerState, req }),
    ).resolves.toEqual([
      { number: 1, size: 5 },
      { number: 2, size: 5 },
    ])
  })

  it('should report the final object size once it is stored', async () => {
    const { bucket, stored } = createFakeBucket()
    const capability = createCapability({ bucket })

    await expect(capability.getStoredSize!({ object, providerState, req })).resolves.toBeNull()

    stored.set(object.storageFilePath, { size: 11 })

    await expect(capability.getStoredSize!({ object, providerState, req })).resolves.toBe(11)
  })

  it('should compose staged parts in order, create-only, then remove them', async () => {
    const { bucket, stored } = createFakeBucket({
      objects: { [partPath(1)]: { size: 5 }, [partPath(2)]: { size: 2 } },
    })

    const result = await createCapability({ bucket }).complete({
      object,
      providerState,
      req,
      segments: [
        { number: 2, size: 2 },
        { number: 1, size: 5 },
      ],
    })

    expect(result).toEqual({ size: 7 })
    expect(bucket.combine).toHaveBeenCalledTimes(1)

    const [sources, destination, options] = bucket.combine.mock.calls[0]!

    expect(sources.map(({ name }) => name)).toEqual([partPath(1), partPath(2)])
    expect(destination).toMatchObject({ name: object.storageFilePath })
    expect(options).toEqual({ ifGenerationMatch: 0 })
    expect(stored.get(object.storageFilePath)).toMatchObject({ contentType: 'video/mp4', size: 7 })
    expect([...stored.keys()]).toEqual([object.storageFilePath])
  })

  it('should compose more than 32 parts in rounds', async () => {
    const { bucket, stored } = createFakeBucket({ objects: stageParts({ count: 70, size: 1 }) })

    const result = await createCapability({ bucket }).complete({
      object,
      providerState,
      req,
      segments: Array.from({ length: 70 }, (_, i) => ({ number: i + 1, size: 1 })),
    })

    expect(result).toEqual({ size: 70 })
    expect(bucket.combine.mock.calls.map(([sources]) => sources.length)).toEqual([32, 32, 6, 3])
    // Every compose is create-only, which also lets the SDK retry it.
    expect(bucket.combine.mock.calls.map(([, , options]) => options)).toEqual(
      Array.from({ length: 4 }, () => ({ ifGenerationMatch: 0 })),
    )
    expect(bucket.combine.mock.calls[0]![0].map(({ name }) => name)).toEqual(
      Array.from({ length: 32 }, (_, i) => partPath(i + 1)),
    )
    expect([...stored.keys()]).toEqual([object.storageFilePath])
  })

  it('should fail the final compose when an intermediate was rewritten after it was composed', async () => {
    const { bucket, rewrite, stored } = createFakeBucket({
      // A completion that took over the lease rewrites an intermediate this one already composed.
      afterCombine: (name) => {
        if (name.includes('/composed-')) {
          rewrite(name)
        }
      },
      objects: stageParts({ count: 33, size: 1 }),
    })

    await expect(
      createCapability({ bucket }).complete({
        object,
        providerState,
        req,
        segments: Array.from({ length: 33 }, (_, i) => ({ number: i + 1, size: 1 })),
      }),
    ).rejects.toMatchObject({ code: 412 })
    expect(stored.has(object.storageFilePath)).toBe(false)
  })

  it('should not compose a staged part that does not have its listed size', async () => {
    const { bucket } = createFakeBucket({ objects: { [partPath(1)]: { size: 3 } } })

    await expect(
      createCapability({ bucket }).complete({
        object,
        providerState,
        req,
        segments: [{ number: 1, size: 5 }],
      }),
    ).rejects.toThrow('does not have its listed size')
    expect(bucket.combine).not.toHaveBeenCalled()
  })

  it('should finish a retried completion whose final object was already composed', async () => {
    const { bucket, stored } = createFakeBucket({
      objects: { [object.storageFilePath]: { size: 7 }, [partPath(1)]: { size: 7 } },
    })

    const result = await createCapability({ bucket }).complete({
      object,
      providerState,
      req,
      segments: [{ number: 1, size: 7 }],
    })

    expect(result).toEqual({ size: 7 })
    expect(bucket.combine).not.toHaveBeenCalled()
    expect([...stored.keys()]).toEqual([object.storageFilePath])
  })

  it('should remove staged parts and an orphaned final object when aborting', async () => {
    const { bucket, stored } = createFakeBucket({
      objects: {
        ...stageParts({ count: 2, size: 5 }),
        [`${partsPrefix}composed-1-1`]: { size: 10 },
        [object.storageFilePath]: { size: 10 },
        'unrelated.txt': { size: 1 },
      },
    })

    await createCapability({ bucket }).abort({ object, providerState, req })

    expect([...stored.keys()]).toEqual(['unrelated.txt'])
  })

  it('should name the GCS reason of a permanent failure', async () => {
    const { bucket } = createFakeBucket()

    bucket.getFiles.mockRejectedValue(
      Object.assign(apiError(404), { errors: [{ reason: 'notFound' }] }),
    )

    await expect(
      createCapability({ bucket }).initiate({
        collectionSlug: 'videos',
        filename: 'video.mp4',
        mimeType: 'video/mp4',
        req,
      }),
    ).rejects.toThrow('Storage rejected the upload (notFound).')
  })

  it.each([
    { code: 403, isPermanent: true },
    { code: 404, isPermanent: true },
    { code: 429, isPermanent: false },
    { code: 503, isPermanent: false },
  ])(
    'should treat a $code from GCS when starting a session as permanent: $isPermanent',
    async ({ code, isPermanent }) => {
      const { bucket } = createFakeBucket()

      bucket.getFiles.mockRejectedValue(apiError(code))

      const error = await createCapability({ bucket })
        .initiate({
          collectionSlug: 'videos',
          filename: 'video.mp4',
          mimeType: 'video/mp4',
          req,
        })
        .catch((err: unknown) => err)

      expect(error instanceof APIError && error.status === code).toBe(isPermanent)
    },
  )
})
