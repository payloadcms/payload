import type {
  PayloadHandler,
  PayloadRequest,
  ReconciledSegments,
  ReservedObject,
  SegmentedUploadCapability,
  UploadInstructionsAccess,
} from 'payload'

import { resolveSignedURLKey } from '@payloadcms/plugin-cloud-storage/utilities'
import crypto from 'node:crypto'
import { APIError, Forbidden } from 'payload'
import {
  assertUploadInstructionsAccess,
  getStagedPartNumber,
  getStagedPartPath,
  getUploadStagingPath,
  mapWithConcurrency,
  toReservedObject,
} from 'payload/internal'
import { formatAdminURL } from 'payload/shared'

import type { R2Bucket, R2Object, R2UploadedPart } from './types.js'

const MiB = 1024 * 1024

/** The query parameter that carries a signed segment upload. */
export const SEGMENT_TOKEN_PARAM = 'uploadSessionSegment'

// Separates these signatures from client upload receipts and any future token format.
const SEGMENT_TOKEN_DOMAIN = 'payload-r2-upload-session-segment-v1'

const DELETE_CONCURRENCY = 8

/** R2 multipart upload error codes. The binding only reports them in the error message. */
const R2_NO_SUCH_UPLOAD = 10024
const R2_INVALID_PART = 10025

/**
 * Half of an isolate's 128 MB, so one upload sending 4 parts of 16 MiB at once still fits. A
 * Worker isolate shares its memory across every request it serves, so this budget covers all of
 * them, not each upload.
 */
const MAXIMUM_BUFFERED_SEGMENT_BYTES = 64 * MiB

/** Segment bytes this isolate holds in memory right now. */
let bufferedSegmentBytes = 0

/** How long a segment body may send nothing before the request is dropped and its memory freed. */
const SEGMENT_IDLE_TIMEOUT_MS = 30_000

/** The segment bytes one request has reserved from `bufferedSegmentBytes`. */
type SegmentReservation = { bytes: number }

type Args = {
  access?: UploadInstructionsAccess
  bucket: R2Bucket
  collectionPrefix: string
  /** The handler of the R2 upload endpoint, which segment requests are sent to. */
  endpointHandler: PayloadHandler
  useCompositePrefixes?: boolean
}

type R2ProviderState = { uploadId: string }

/** What a signed segment URL lets its holder upload. */
type SegmentToken = {
  expiresAt: number
  /** Where the part's receipt is kept. */
  markerKey: string
  number: number
  size: number
  storageFilePath: string
  uploadId: string
}

/**
 * R2 multipart uploads for durable upload sessions. The Workers binding is only reachable on the
 * server, so the browser sends each segment to the R2 upload endpoint with a URL signed for that
 * one part. The binding cannot list the parts of an upload, so the endpoint keeps each part's
 * ETag on an empty marker object next to the staging path, which `reconcile` lists.
 */
export const createSegmentedUpload = ({
  access,
  bucket,
  collectionPrefix,
  endpointHandler,
  useCompositePrefixes = false,
}: Args): SegmentedUploadCapability => ({
  abort: async ({ object, providerState }) => {
    const { uploadId } = providerState as R2ProviderState

    try {
      await bucket.resumeMultipartUpload(object.storageFilePath, uploadId).abort()
    } catch (err) {
      // Already aborted, by an earlier cleanup or R2's own expiry of incomplete uploads. A
      // completed upload cannot be aborted either; its object is removed below.
      if (
        !isR2Error({ code: R2_NO_SUCH_UPLOAD, err }) &&
        !(await bucket.head(object.storageFilePath))
      ) {
        throw err
      }
    }

    await deleteMarkers({ bucket, object })

    // Core only aborts unclaimed sessions, so a completed final object here is an orphan.
    await bucket.delete(object.storageFilePath)
  },

  authorize: ({ collectionSlug, req }) =>
    assertUploadInstructionsAccess({ access, collectionSlug, req }),

  // Sends refuse to record a part once cleanup ran, but a Worker that stopped mid-send can still
  // leave a pending marker behind. Core calls this again after the segment URLs expire.
  cleanupStaging: ({ object }) => deleteMarkers({ bucket, object }),

  complete: async ({ object, providerState, segments }) => {
    // A retry after a lost response finds the upload already completed and only cleans up.
    if (!(await bucket.head(object.storageFilePath))) {
      const { uploadId } = providerState as R2ProviderState
      const markers = await listMarkers({ bucket, object })
      const parts: R2UploadedPart[] = [...segments]
        .sort((a, b) => a.number - b.number)
        .map(({ number, size }) => {
          const marker = markers.get(number)

          if (!marker || marker.size !== size) {
            throw new Error(`R2 part ${number} does not have its listed size.`)
          }

          return { etag: marker.etag, partNumber: number }
        })

      try {
        await bucket.resumeMultipartUpload(object.storageFilePath, uploadId).complete(parts)
      } catch (err) {
        // A marker can name a part that a later send replaced, e.g. when two sends of one part
        // overlap. R2 cannot say which part, so every part is sent again on the next attempt.
        if (isR2Error({ code: R2_INVALID_PART, err })) {
          await deleteMarkers({ bucket, object })

          throw new APIError('R2 rejected an uploaded part. Send the upload again.', 409)
        }

        throw err
      }
    }

    await deleteMarkers({ bucket, object })

    const stored = await bucket.head(object.storageFilePath)

    if (!stored) {
      throw new Error('R2 did not store the completed upload.')
    }

    return { size: stored.size }
  },

  getSegmentRequests: ({ expiresIn, object, providerState, req, segments }) => {
    const { uploadId } = providerState as R2ProviderState
    const endpointPath = req.payload.config.endpoints?.find(
      ({ handler }) => handler === endpointHandler,
    )?.path

    if (!endpointPath) {
      return Promise.reject(new Error('The R2 upload endpoint is not registered.'))
    }

    const requests = segments.map(({ end, number, start }) => {
      const token = signSegmentToken({
        req,
        token: {
          expiresAt: Date.now() + expiresIn * 1000,
          markerKey: getStagedPartPath({ number, object }),
          number,
          size: end - start,
          storageFilePath: object.storageFilePath,
          uploadId,
        },
      })

      return {
        headers: { 'Content-Type': 'application/octet-stream' },
        method: 'POST' as const,
        number,
        url: `${formatAdminURL({
          apiRoute: req.payload.config.routes.api,
          path: endpointPath as `/${string}`,
          serverURL: req.payload.config.serverURL,
        })}?${new URLSearchParams({ [SEGMENT_TOKEN_PARAM]: token }).toString()}`,
      }
    })

    return Promise.resolve(requests)
  },

  getStoredSize: async ({ object }) => (await bucket.head(object.storageFilePath))?.size ?? null,

  initiate: async ({ collectionSlug, docPrefix, filename, mimeType, req }) => {
    const object = toReservedObject(
      await resolveSignedURLKey({
        collectionPrefix,
        collectionSlug,
        docPrefix,
        filename,
        req,
        useCompositePrefixes,
      }),
    )

    const { uploadId } = await bucket.createMultipartUpload(object.storageFilePath, {
      httpMetadata: { contentType: mimeType },
    })

    return { object, providerState: { uploadId } satisfies R2ProviderState }
  },

  limits: {
    // Each part passes through a Worker, which holds it in memory while it uploads. Four 16 MiB
    // parts fit `MAXIMUM_BUFFERED_SEGMENT_BYTES`, which the endpoint enforces per isolate.
    maximumConcurrency: 4,
    maximumObjectSize: 10_000 * 16 * MiB,
    maximumSegmentCount: 10_000,
    maximumSegmentSize: 16 * MiB,
    // R2 requires parts of 5 MiB or more, all the same size except the last.
    minimumSegmentSize: 5 * MiB,
    segmentSizeGranularity: 1,
  },

  reconcile: async ({ object }) =>
    [...(await listMarkers({ bucket, object }))].map(([number, { size }]) => ({
      number,
      size,
    })) satisfies ReconciledSegments,
})

/**
 * Uploads one segment sent to the R2 upload endpoint with a signed segment URL, then records its
 * ETag. The signature, not the request's user, authorizes it: core signs a URL only after its
 * session and access checks.
 */
export const uploadSessionSegment = async ({
  bucket,
  req,
  signedToken,
}: {
  bucket: R2Bucket
  req: PayloadRequest
  signedToken: string
}): Promise<Response> => {
  const token = verifySegmentToken({ req, signedToken })

  // Refused early while the isolate is already full; the bytes are reserved once they arrive.
  assertSegmentBudget({ size: token.size })

  const reservation: SegmentReservation = { bytes: 0 }

  try {
    await storeSegment({ bucket, req, reservation, token })
  } finally {
    bufferedSegmentBytes -= reservation.bytes
  }

  return Response.json({ number: token.number })
}

/** A 503 makes the browser back off and send the segment again with fresh URLs. */
const assertSegmentBudget = ({ size }: { size: number }): void => {
  if (bufferedSegmentBytes + size > MAXIMUM_BUFFERED_SEGMENT_BYTES) {
    throw new APIError('Too many segments are uploading at once. Try again shortly.', 503)
  }
}

/** Uploads a segment's body as its part, then records the part's ETag on its marker. */
const storeSegment = async ({
  bucket,
  req,
  reservation,
  token,
}: {
  bucket: R2Bucket
  req: PayloadRequest
  reservation: SegmentReservation
  token: SegmentToken
}): Promise<void> => {
  const body = await readSegmentBody({ req, reservation, size: token.size })

  // A pending marker, with no ETag, replaces any earlier record of this part before the part
  // changes. A send that does not finish leaves the part missing, so it is sent again.
  const pending = (await bucket.put(token.markerKey, '')) as R2Object

  let etag: string

  try {
    ;({ etag } = await bucket
      .resumeMultipartUpload(token.storageFilePath, token.uploadId)
      .uploadPart(token.number, body))
  } catch (err) {
    // The upload was completed or aborted after this URL was signed. Its cleanup may have run
    // before the pending marker was written, so remove it here. The browser then asks for fresh
    // segment URLs, which core refuses for a session that is no longer active.
    if (isR2Error({ code: R2_NO_SUCH_UPLOAD, err })) {
      await bucket.delete(token.markerKey)

      throw new Forbidden(req.t)
    }

    throw err
  }

  // Recorded only while this send's pending marker is still there. Cleanup that ran meanwhile
  // removed it, and a later send of the same part replaced it, so neither leaves a stale record.
  const recorded = await bucket.put(token.markerKey, '', {
    customMetadata: { etag, size: String(token.size) },
    onlyIf: { etagMatches: pending.etag },
  })

  if (!recorded) {
    throw new Forbidden(req.t)
  }
}

const SEGMENT_SIZE_MISMATCH = 'Segment size does not match the upload plan.'

/**
 * Reads a segment body of exactly `size` bytes. A longer body is refused as soon as it passes
 * `size`, so a request without `Content-Length` cannot fill the Worker's memory first. Memory is
 * reserved and allocated when the first bytes arrive, so a request whose body never starts holds
 * none, and a body that sends nothing for `SEGMENT_IDLE_TIMEOUT_MS` is dropped.
 */
const readSegmentBody = async ({
  req,
  reservation,
  size,
}: {
  req: PayloadRequest
  reservation: SegmentReservation
  size: number
}): Promise<Uint8Array> => {
  const declaredSize = req.headers.get('content-length')

  if (declaredSize !== null && Number(declaredSize) !== size) {
    throw new APIError(SEGMENT_SIZE_MISMATCH, 400)
  }

  const reader = (req as Request).body?.getReader()
  let body: Uint8Array | undefined
  let received = 0

  if (reader) {
    try {
      for (;;) {
        const { done, value } = await readWithIdleTimeout({ reader })

        if (done) {
          break
        }

        if (received + value.byteLength > size) {
          throw new APIError(SEGMENT_SIZE_MISMATCH, 400)
        }

        if (!body) {
          assertSegmentBudget({ size })
          bufferedSegmentBytes += size
          reservation.bytes = size
          body = new Uint8Array(size)
        }

        body.set(value, received)
        received += value.byteLength
      }
    } catch (err) {
      await reader.cancel().catch(() => {})

      throw err
    }
  }

  if (!body || received !== size) {
    throw new APIError(SEGMENT_SIZE_MISMATCH, 400)
  }

  return body
}

/** Reads the next chunk, or fails with a 408 when none arrives within `SEGMENT_IDLE_TIMEOUT_MS`. */
const readWithIdleTimeout = async ({
  reader,
}: {
  reader: ReadableStreamDefaultReader<Uint8Array>
}): ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']> => {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new APIError('The segment body stopped arriving.', 408)),
      SEGMENT_IDLE_TIMEOUT_MS,
    )
  })

  try {
    return await Promise.race([reader.read(), timeout])
  } finally {
    clearTimeout(timer)
  }
}

const isR2Error = ({ code, err }: { code: number; err: unknown }): boolean =>
  err instanceof Error && err.message.includes(`(${code})`)

const getMarkersPrefix = ({ object }: { object: ReservedObject }): string =>
  `${getUploadStagingPath({ object })}/`

/** The recorded parts of an upload by segment number. */
const listMarkers = async ({
  bucket,
  object,
}: {
  bucket: R2Bucket
  object: ReservedObject
}): Promise<Map<number, { etag: string; size: number }>> => {
  const markers = new Map<number, { etag: string; size: number }>()
  let cursor: string | undefined

  do {
    const page = (await bucket.list({
      cursor,
      include: ['customMetadata'],
      prefix: getMarkersPrefix({ object }),
    })) as {
      cursor?: string
      objects: { customMetadata?: Record<string, string>; key: string }[]
      truncated: boolean
    }

    for (const { customMetadata, key } of page.objects) {
      const number = getStagedPartNumber({ object, path: key })

      if (number !== null && customMetadata?.etag && customMetadata.size) {
        markers.set(number, { etag: customMetadata.etag, size: Number(customMetadata.size) })
      }
    }

    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  return markers
}

/** Every key under an upload's marker folder, recorded or pending. */
const listMarkerFolder = async ({
  bucket,
  object,
}: {
  bucket: R2Bucket
  object: ReservedObject
}): Promise<string[]> => {
  const keys: string[] = []
  let cursor: string | undefined

  do {
    const page = (await bucket.list({ cursor, prefix: getMarkersPrefix({ object }) })) as {
      cursor?: string
      objects: { key: string }[]
      truncated: boolean
    }

    keys.push(...page.objects.map(({ key }) => key))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  return keys
}

const deleteMarkers = async ({
  bucket,
  object,
}: {
  bucket: R2Bucket
  object: ReservedObject
}): Promise<void> => {
  // Every key in the folder, so pending markers without an ETag go too.
  const keys = await listMarkerFolder({ bucket, object })

  // R2 deletes at most 1000 keys per call.
  const batches = Array.from({ length: Math.ceil(keys.length / 1000) }, (_, index) =>
    keys.slice(index * 1000, (index + 1) * 1000),
  )

  await mapWithConcurrency({
    concurrency: DELETE_CONCURRENCY,
    items: batches,
    mapper: (batch) => bucket.delete(batch),
  })
}

const signSegmentToken = ({ req, token }: { req: PayloadRequest; token: SegmentToken }): string => {
  const encodedToken = Buffer.from(JSON.stringify(token)).toString('base64url')

  return `${encodedToken}.${sign({ encodedToken, secret: req.payload.secret })}`
}

/** Refusals answer 403, so the browser asks for fresh segment URLs instead of giving up. */
const verifySegmentToken = ({
  req,
  signedToken,
}: {
  req: PayloadRequest
  signedToken: string
}): SegmentToken => {
  const [encodedToken, signature, extra] = signedToken.split('.')
  const expected = Buffer.from(
    encodedToken ? sign({ encodedToken, secret: req.payload.secret }) : '',
  )
  // Compared as bytes: a non-ASCII signature can match the expected length in characters only.
  const received = Buffer.from(signature ?? '')

  if (
    !encodedToken ||
    !signature ||
    extra !== undefined ||
    received.length !== expected.length ||
    !crypto.timingSafeEqual(received, expected)
  ) {
    throw new Forbidden(req.t)
  }

  let token: unknown

  try {
    token = JSON.parse(Buffer.from(encodedToken, 'base64url').toString())
  } catch {
    throw new Forbidden(req.t)
  }

  if (!isSegmentToken(token) || token.expiresAt <= Date.now()) {
    throw new Forbidden(req.t)
  }

  return token
}

const isSegmentToken = (value: unknown): value is SegmentToken => {
  const token = value as null | Partial<SegmentToken>

  return (
    typeof token === 'object' &&
    token !== null &&
    typeof token.expiresAt === 'number' &&
    typeof token.markerKey === 'string' &&
    Number.isSafeInteger(token.number) &&
    Number.isSafeInteger(token.size) &&
    typeof token.storageFilePath === 'string' &&
    typeof token.uploadId === 'string'
  )
}

const sign = ({ encodedToken, secret }: { encodedToken: string; secret: string }): string =>
  crypto
    .createHmac('sha256', `${SEGMENT_TOKEN_DOMAIN}:${secret}`)
    .update(encodedToken)
    .digest('base64url')
