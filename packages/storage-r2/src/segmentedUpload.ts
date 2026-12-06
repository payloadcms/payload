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

import type { R2Bucket, R2UploadedPart } from './types.js'

const MiB = 1024 * 1024

/** The query parameter that carries a signed segment upload. */
export const SEGMENT_TOKEN_PARAM = 'uploadSessionSegment'

// Separates these signatures from client upload receipts and any future token format.
const SEGMENT_TOKEN_DOMAIN = 'payload-r2-upload-session-segment-v1'

const DELETE_CONCURRENCY = 8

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
      // A completed upload cannot be aborted; its object is removed below.
      if (!(await bucket.head(object.storageFilePath))) {
        throw err
      }
    }

    await deleteMarkers({ bucket, object })

    // Core only aborts unclaimed sessions, so a completed final object here is an orphan.
    await bucket.delete(object.storageFilePath)
  },

  authorize: ({ collectionSlug, req }) =>
    assertUploadInstructionsAccess({ access, collectionSlug, req }),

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

      await bucket.resumeMultipartUpload(object.storageFilePath, uploadId).complete(parts)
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
    // Each part passes through a Worker, which holds it in memory while it uploads.
    maximumConcurrency: 4,
    maximumObjectSize: 10_000 * 32 * MiB,
    maximumSegmentCount: 10_000,
    maximumSegmentSize: 32 * MiB,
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
  const declaredSize = req.headers.get('content-length')

  // Refuse an oversized part before reading it into memory.
  if (declaredSize !== null && Number(declaredSize) !== token.size) {
    throw new APIError('Segment size does not match the upload plan.', 400)
  }

  const body = await (req as Request).arrayBuffer()

  if (body.byteLength !== token.size) {
    throw new APIError('Segment size does not match the upload plan.', 400)
  }

  let etag: string

  try {
    ;({ etag } = await bucket
      .resumeMultipartUpload(token.storageFilePath, token.uploadId)
      .uploadPart(token.number, body))
  } catch (err) {
    // The upload was completed or aborted after this URL was signed. The browser then asks for
    // fresh segment URLs, which core refuses for a session that is no longer active.
    if (isNoSuchUploadError(err)) {
      throw new Forbidden(req.t)
    }

    throw err
  }

  // Written after the part, so a marker always names an ETag R2 holds.
  await bucket.put(token.markerKey, '', {
    customMetadata: { etag, size: String(token.size) },
  })

  return Response.json({ number: token.number })
}

/** R2 error 10024 (`NoSuchUpload`). The binding only reports the code in the message. */
const isNoSuchUploadError = (err: unknown): boolean =>
  err instanceof Error && err.message.includes('(10024)')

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

const deleteMarkers = async ({
  bucket,
  object,
}: {
  bucket: R2Bucket
  object: ReservedObject
}): Promise<void> => {
  const keys = [...(await listMarkers({ bucket, object })).keys()].map((number) =>
    getStagedPartPath({ number, object }),
  )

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
  const expected = encodedToken ? sign({ encodedToken, secret: req.payload.secret }) : ''

  if (
    !encodedToken ||
    !signature ||
    extra !== undefined ||
    signature.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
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
