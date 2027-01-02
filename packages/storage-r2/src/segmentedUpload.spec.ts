import type { PayloadHandler, PayloadRequest, ReservedObject } from 'payload'

import { Forbidden } from 'payload'
import { UPLOAD_STAGING_PREFIX } from 'payload/internal'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { R2Bucket } from './types.js'

import {
  createSegmentedUpload,
  SEGMENT_TOKEN_PARAM,
  uploadSessionSegment,
} from './segmentedUpload.js'

const object: ReservedObject = {
  _objectKey: 'key',
  filename: 'video.mp4',
  prefix: '',
  storageFilePath: 'key/video.mp4',
}

const markerKey = (number: number) =>
  `${UPLOAD_STAGING_PREFIX}key/video.mp4/${String(number).padStart(5, '0')}`

const providerState = { uploadId: 'upload-1' }

const endpointHandler: PayloadHandler = () => new Response()

const createReq = ({
  body,
  endpoints = [{ handler: endpointHandler, method: 'post', path: '/storage-r2-multi-part-upload' }],
}: { body?: Uint8Array; endpoints?: unknown[] } = {}) =>
  ({
    body: new Response(body ?? new Uint8Array()).body,
    headers: new Headers(),
    payload: { config: { endpoints, routes: { api: '/api' }, serverURL: '' }, secret: 'secret' },
    t: (key: string) => key,
  }) as unknown as PayloadRequest

type Marker = { etag: string; size: number }

/** An in-memory bucket with the calls the segmented upload makes. */
const createFakeBucket = ({ markers = {} }: { markers?: Record<number, Marker> } = {}) => {
  let nextObjectEtag = 1
  const objects = new Map<
    string,
    { customMetadata?: Record<string, string>; etag: string; size: number }
  >(
    Object.entries(markers).map(([number, { etag, size }]) => [
      markerKey(Number(number)),
      { customMetadata: { etag, size: String(size) }, etag: `object-${nextObjectEtag++}`, size: 0 },
    ]),
  )
  const multipart = {
    abort: vi.fn(async () => undefined),
    complete: vi.fn(async (parts: { etag: string; partNumber: number }[]) => {
      objects.set(object.storageFilePath, {
        etag: `object-${nextObjectEtag++}`,
        size: parts.length,
      })

      return { key: object.storageFilePath, size: parts.length }
    }),
    uploadPart: vi.fn(async (partNumber: number) => ({ etag: `etag-${partNumber}`, partNumber })),
  }

  const bucket = {
    createMultipartUpload: vi.fn(async () => ({ uploadId: 'upload-1' })),
    delete: vi.fn(async (keys: string | string[]) => {
      for (const key of [keys].flat()) {
        objects.delete(key)
      }
    }),
    head: vi.fn(async (key: string) =>
      objects.has(key) ? { size: objects.get(key)!.size } : null,
    ),
    list: vi.fn(async ({ prefix = '' }: { prefix?: string }) => ({
      objects: [...objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, { customMetadata }]) => ({ customMetadata, key })),
      truncated: false,
    })),
    // Like R2: a failed `onlyIf.etagMatches` (also on a missing object) stores nothing and
    // returns null.
    put: vi.fn(
      async (
        key: string,
        _value: unknown,
        options?: { customMetadata?: Record<string, string>; onlyIf?: { etagMatches?: string } },
      ) => {
        const etagMatches = options?.onlyIf?.etagMatches

        if (etagMatches !== undefined && objects.get(key)?.etag !== etagMatches) {
          return null
        }

        const etag = `object-${nextObjectEtag++}`

        objects.set(key, { customMetadata: options?.customMetadata, etag, size: 0 })

        return { etag, key }
      },
    ),
    resumeMultipartUpload: vi.fn(() => multipart),
  }

  return { bucket: bucket as unknown as R2Bucket, multipart, objects }
}

const createCapability = ({ bucket }: { bucket: R2Bucket }) =>
  createSegmentedUpload({ bucket, collectionPrefix: '', endpointHandler })

const getSignedToken = async ({ bucket, size = 5 }: { bucket: R2Bucket; size?: number }) => {
  const [request] = await createCapability({ bucket }).getSegmentRequests({
    collectionSlug: 'videos',
    expiresIn: 900,
    mimeType: 'video/mp4',
    object,
    providerState,
    req: createReq(),
    segments: [{ end: size, number: 1, start: 0 }],
  })

  return new URL(request!.url, 'http://localhost').searchParams.get(SEGMENT_TOKEN_PARAM)!
}

describe('R2 segmented uploads', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('should send segments to the registered R2 upload endpoint', async () => {
    const { bucket } = createFakeBucket()
    const requests = await createCapability({ bucket }).getSegmentRequests({
      collectionSlug: 'videos',
      expiresIn: 900,
      mimeType: 'video/mp4',
      object,
      providerState,
      req: createReq({
        endpoints: [
          { handler: () => new Response(), method: 'post', path: '/other' },
          { handler: endpointHandler, method: 'post', path: '/storage-r2-multi-part-upload-1' },
        ],
      }),
      segments: [{ end: 5, number: 1, start: 0 }],
    })

    expect(requests[0]).toMatchObject({ method: 'POST', number: 1 })
    expect(requests[0]!.url).toMatch(
      new RegExp(`^/api/storage-r2-multi-part-upload-1\\?${SEGMENT_TOKEN_PARAM}=`),
    )
  })

  it('should refuse to sign segments when the upload endpoint is not registered', async () => {
    const { bucket } = createFakeBucket()

    await expect(
      createCapability({ bucket }).getSegmentRequests({
        collectionSlug: 'videos',
        expiresIn: 900,
        mimeType: 'video/mp4',
        object,
        providerState,
        req: createReq({ endpoints: [] }),
        segments: [{ end: 5, number: 1, start: 0 }],
      }),
    ).rejects.toThrow('not registered')
  })

  it('should upload a signed segment and record its ETag', async () => {
    const { bucket, multipart, objects } = createFakeBucket()
    const signedToken = await getSignedToken({ bucket })

    await uploadSessionSegment({
      bucket,
      req: createReq({ body: new Uint8Array(5) }),
      signedToken,
    })

    expect(multipart.uploadPart).toHaveBeenCalledWith(1, expect.any(Uint8Array))
    expect(objects.get(markerKey(1))?.customMetadata).toEqual({ etag: 'etag-1', size: '5' })
  })

  it('should not record a part whose markers were cleaned up while it uploaded', async () => {
    const { bucket, multipart, objects } = createFakeBucket()
    const signedToken = await getSignedToken({ bucket })

    // A cancel aborts the upload and deletes its markers while R2 accepts this part.
    multipart.uploadPart.mockImplementationOnce(async (partNumber: number) => {
      await createCapability({ bucket }).abort({ object, providerState, req: createReq() })

      return { etag: `etag-${partNumber}`, partNumber }
    })

    await expect(
      uploadSessionSegment({
        bucket,
        req: createReq({ body: new Uint8Array(5) }),
        signedToken,
      }),
    ).rejects.toThrow()
    expect(objects.has(markerKey(1))).toBe(false)
  })

  it('should refuse an expired segment URL', async () => {
    const { bucket, multipart } = createFakeBucket()
    const signedToken = await getSignedToken({ bucket })

    vi.useFakeTimers({ now: Date.now() + 901 * 1000 })

    await expect(
      uploadSessionSegment({ bucket, req: createReq({ body: new Uint8Array(5) }), signedToken }),
    ).rejects.toBeInstanceOf(Forbidden)
    expect(multipart.uploadPart).not.toHaveBeenCalled()
  })

  it('should refuse a segment URL that is not a signed token', async () => {
    const { bucket } = createFakeBucket()

    await expect(
      uploadSessionSegment({ bucket, req: createReq(), signedToken: 'not-a-token' }),
    ).rejects.toBeInstanceOf(Forbidden)
  })

  it('should report recorded parts and ignore other objects', async () => {
    const { bucket, objects } = createFakeBucket({ markers: { 1: { etag: 'a', size: 5 } } })

    objects.set(`${UPLOAD_STAGING_PREFIX}key/video.mp4/notes`, { etag: 'notes', size: 1 })

    await expect(
      createCapability({ bucket }).reconcile({ object, providerState, req: createReq() }),
    ).resolves.toEqual([{ number: 1, size: 5 }])
  })

  it('should complete with the recorded ETags in order, then remove the markers', async () => {
    const { bucket, multipart, objects } = createFakeBucket({
      markers: { 1: { etag: 'a', size: 5 }, 2: { etag: 'b', size: 2 } },
    })

    await createCapability({ bucket }).complete({
      object,
      providerState,
      req: createReq(),
      segments: [
        { number: 2, size: 2 },
        { number: 1, size: 5 },
      ],
    })

    expect(multipart.complete).toHaveBeenCalledWith([
      { etag: 'a', partNumber: 1 },
      { etag: 'b', partNumber: 2 },
    ])
    expect([...objects.keys()]).toEqual([object.storageFilePath])
  })

  it('should not complete without a recorded part of the listed size', async () => {
    const { bucket, multipart } = createFakeBucket({ markers: { 1: { etag: 'a', size: 3 } } })

    await expect(
      createCapability({ bucket }).complete({
        object,
        providerState,
        req: createReq(),
        segments: [{ number: 1, size: 5 }],
      }),
    ).rejects.toThrow('does not have its listed size')
    expect(multipart.complete).not.toHaveBeenCalled()
  })

  it('should abort an upload that R2 already completed without failing', async () => {
    const { bucket, multipart, objects } = createFakeBucket({
      markers: { 1: { etag: 'a', size: 5 } },
    })

    objects.set(object.storageFilePath, { etag: 'final', size: 5 })
    multipart.abort.mockRejectedValue(new Error('NoSuchUpload'))

    await createCapability({ bucket }).abort({ object, providerState, req: createReq() })

    expect([...objects.keys()]).toEqual([])
  })

  it('should fail an abort that R2 refused while the upload is unfinished', async () => {
    const { bucket, multipart } = createFakeBucket()

    multipart.abort.mockRejectedValue(new Error('internal error'))

    await expect(
      createCapability({ bucket }).abort({ object, providerState, req: createReq() }),
    ).rejects.toThrow('internal error')
  })
})
