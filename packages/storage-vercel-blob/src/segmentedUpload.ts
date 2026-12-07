import type {
  ReconciledSegments,
  ReservedObject,
  SegmentedUploadCapability,
  UploadInstructionsAccess,
} from 'payload'

import { resolveSignedURLKey } from '@payloadcms/plugin-cloud-storage/utilities'
import {
  BlobAccessError,
  BlobNotFoundError,
  BlobStoreNotFoundError,
  BlobStoreSuspendedError,
  completeMultipartUpload,
  createMultipartUpload,
  del,
  head,
  list,
  uploadPart,
} from '@vercel/blob'
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client'
import {
  assertUploadInstructionsAccess,
  getStagedPartNumber,
  getStagedPartPath,
  getStagedPartsPrefix,
  mapWithConcurrency,
  toReservedObject,
  withPermanentStorageErrors,
} from 'payload/internal'

const MiB = 1024 * 1024

/** The REST API version `@vercel/blob` sends. Browser requests skip the SDK, so they send it themselves. */
const BLOB_API_VERSION = '12'

const DEFAULT_BLOB_API_URL = 'https://vercel.com/api/blob'

/** Staged parts are read once at completion, so they never need a long CDN lifetime. */
const STAGING_CACHE_CONTROL_MAX_AGE = 60

/** Staged parts the server reads and uploads at once while assembling the final blob. */
const COMPLETION_CONCURRENCY = 4

/**
 * How long one completion request copies staged parts before it stops and the browser calls
 * again. Well under any function time limit, so a large file is assembled over several requests.
 */
const COMPLETION_STEP_MS = 10_000

const DELETE_BATCH_SIZE = 100

type Args = {
  access?: UploadInstructionsAccess
  baseUrl: string
  blobAccess: 'public'
  cacheControlMaxAge: number
  collectionPrefix: string
  token: string
  useCompositePrefixes?: boolean
}

/** The final blob's multipart upload and the parts copied into it so far. */
type CompletionProgress = {
  key: string
  parts: { etag: string; partNumber: number }[]
  uploadId: string
}

type VercelBlobProviderState = {
  /** Kept between completion requests, so each one carries on where the last one stopped. */
  completion?: CompletionProgress
  contentType: string
}

/**
 * Vercel Blob uploads for durable upload sessions. The browser uploads each segment straight to
 * Vercel Blob as a staged blob, with a client token scoped to that one pathname. The server
 * reconciles progress by listing staged blobs, then assembles them into the final blob with a
 * multipart upload, so no segment passes through a function request body.
 */
export const createSegmentedUpload = ({
  access,
  baseUrl,
  blobAccess,
  cacheControlMaxAge,
  collectionPrefix,
  token,
  useCompositePrefixes = false,
}: Args): SegmentedUploadCapability => {
  const limits: SegmentedUploadCapability['limits'] = {
    maximumConcurrency: 8,
    maximumObjectSize: 10_000 * 64 * MiB,
    maximumSegmentCount: 10_000,
    // Completion holds `COMPLETION_CONCURRENCY` segments in memory at once.
    maximumSegmentSize: 64 * MiB,
    // Staged parts become multipart parts, which Vercel Blob requires to be 5MiB or more.
    minimumSegmentSize: 5 * MiB,
    segmentSizeGranularity: 1,
  }

  const deleteStagedParts = async ({ object }: { object: ReservedObject }) => {
    const urls = (await listStagedParts({ object, token })).map(({ url }) => url)

    for (let index = 0; index < urls.length; index += DELETE_BATCH_SIZE) {
      await del(urls.slice(index, index + DELETE_BATCH_SIZE), { token })
    }
  }

  return {
    abort: async ({ object }) => {
      await deleteStagedParts({ object })

      // Core only aborts unclaimed sessions, so a completed final blob here is an orphan.
      // A multipart upload that never completed has no delete call; Vercel Blob discards it.
      if ((await getSize({ pathname: object.storageFilePath, token })) !== null) {
        await del(object.storageFilePath, { token })
      }
    },

    authorize: ({ collectionSlug, req }) =>
      assertUploadInstructionsAccess({ access, collectionSlug, req }),

    // A segment's client token stays valid after cleanup and cannot be revoked, so a segment sent
    // just before the session ended can still land. Core calls this again after the tokens expire.
    cleanupStaging: ({ object }) => deleteStagedParts({ object }),

    complete: async ({ object, providerState, segments }) => {
      const finalPath = object.storageFilePath
      const existingSize = await getSize({ pathname: finalPath, token })

      // A retry after a lost response: the final blob was already assembled.
      if (existingSize !== null) {
        await deleteStagedParts({ object })

        return { size: existingSize }
      }

      const state = providerState as VercelBlobProviderState
      const blobOptions = {
        access: blobAccess,
        addRandomSuffix: false,
        allowOverwrite: false,
        cacheControlMaxAge,
        contentType: state.contentType,
        token,
      }

      const completion: CompletionProgress = state.completion ?? {
        ...(await createMultipartUpload(finalPath, blobOptions)),
        parts: [],
      }
      const copied = new Set(completion.parts.map(({ partNumber }) => partNumber))
      const stopAt = performance.now() + COMPLETION_STEP_MS
      let started = 0

      try {
        const parts = await mapWithConcurrency({
          concurrency: COMPLETION_CONCURRENCY,
          items: [...segments]
            .filter(({ number }) => !copied.has(number))
            .sort((a, b) => a.number - b.number),
          mapper: async ({ number, size }) => {
            // Every request copies at least one part, so completion always moves forward.
            if (started > 0 && performance.now() >= stopAt) {
              return null
            }

            started++

            const body = await readStagedPart({ baseUrl, number, object, size })

            return uploadPart(finalPath, body, {
              access: blobAccess,
              key: completion.key,
              partNumber: number,
              token,
              uploadId: completion.uploadId,
            })
          },
        })

        completion.parts.push(...parts.filter((part) => part !== null))

        if (completion.parts.length < segments.length) {
          return { providerState: { ...state, completion } satisfies VercelBlobProviderState }
        }

        await completeMultipartUpload(
          finalPath,
          [...completion.parts].sort((a, b) => a.partNumber - b.partNumber),
          { ...blobOptions, key: completion.key, uploadId: completion.uploadId },
        )
      } catch (err) {
        // Vercel Blob no longer knows the multipart upload, e.g. after a long pause. The next
        // request starts a new one.
        if (state.completion && isBlobError({ err, errorClass: BlobNotFoundError })) {
          return {
            providerState: { contentType: state.contentType } satisfies VercelBlobProviderState,
          }
        }

        throw err
      }

      await deleteStagedParts({ object })

      const size = await getSize({ pathname: finalPath, token })

      if (size === null) {
        throw new Error('Vercel Blob did not store the assembled upload.')
      }

      return { size }
    },

    getSegmentRequests: ({ expiresIn, object, segments }) =>
      Promise.all(
        segments.map(async ({ end, number, start }) => {
          const pathname = getStagedPartPath({ number, object })
          const clientToken = await generateClientTokenFromReadWriteToken({
            addRandomSuffix: false,
            // A segment whose response was lost is sent again with the same bytes.
            allowOverwrite: true,
            cacheControlMaxAge: STAGING_CACHE_CONTROL_MAX_AGE,
            maximumSizeInBytes: end - start,
            pathname,
            token,
            validUntil: Date.now() + expiresIn * 1000,
          })

          return {
            headers: {
              authorization: `Bearer ${clientToken}`,
              'x-api-version': BLOB_API_VERSION,
              'x-content-type': 'application/octet-stream',
              'x-vercel-blob-access': blobAccess,
            },
            method: 'PUT' as const,
            number,
            url: `${getBlobApiUrl()}/?${new URLSearchParams({ pathname }).toString()}`,
          }
        }),
      ),

    // Once the final blob is assembled its staged parts are gone, so core reports every segment as
    // uploaded from this instead, even when it never recorded the completion.
    getStoredSize: ({ object }) => getSize({ pathname: object.storageFilePath, token }),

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

      // Segments are signed offline, so check the store up front: a revoked token or missing
      // store would otherwise only surface after the browser started sending segments.
      await withPermanentStorageErrors({
        getPermanentStatus,
        operation: () => list({ limit: 1, prefix: getStagedPartsPrefix({ object }), token }),
      })

      return {
        object,
        providerState: { contentType: mimeType } satisfies VercelBlobProviderState,
      }
    },

    limits,

    reconcile: async ({ object }) =>
      (await listStagedParts({ object, token })).flatMap(({ pathname, size }) => {
        const number = getStagedPartNumber({ object, path: pathname })

        return number === null ? [] : [{ number, size }]
      }) satisfies ReconciledSegments,
  }
}

/** Same resolution as `@vercel/blob`, so browser requests reach the store the SDK uses. */
const getBlobApiUrl = (): string =>
  process.env.VERCEL_BLOB_API_URL ||
  process.env.NEXT_PUBLIC_VERCEL_BLOB_API_URL ||
  DEFAULT_BLOB_API_URL

const listStagedParts = async ({
  object,
  token,
}: {
  object: ReservedObject
  token: string
}): Promise<{ pathname: string; size: number; url: string }[]> => {
  const blobs: { pathname: string; size: number; url: string }[] = []
  let cursor: string | undefined

  do {
    const page = await list({ cursor, prefix: getStagedPartsPrefix({ object }), token })

    blobs.push(...page.blobs)
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)

  return blobs
}

const readStagedPart = async ({
  baseUrl,
  number,
  object,
  size,
}: {
  baseUrl: string
  number: number
  object: ReservedObject
  size: number
}): Promise<Buffer> => {
  // Every component is encoded: the filename is a folder of the staged path, and a `#` or `?` in it
  // would otherwise end the URL's path.
  const encodedPath = getStagedPartPath({ number, object })
    .split('/')
    .map((component) => encodeURIComponent(component))
    .join('/')
  const response = await fetch(`${baseUrl}/${encodedPath}`, { cache: 'no-store' })

  if (!response.ok) {
    throw new Error(`Vercel Blob staged part ${number} is not readable (${response.status}).`)
  }

  const body = Buffer.from(await response.arrayBuffer())

  if (body.byteLength !== size) {
    throw new Error(`Vercel Blob staged part ${number} does not have its listed size.`)
  }

  return body
}

/** The blob's size, or `null` when there is no blob at that pathname. */
const getSize = async ({
  pathname,
  token,
}: {
  pathname: string
  token: string
}): Promise<null | number> => {
  try {
    return (await head(pathname, { token })).size
  } catch (err) {
    if (isBlobError({ err, errorClass: BlobNotFoundError })) {
      return null
    }

    throw err
  }
}

/**
 * The 4xx status of a store fault a retry cannot fix (a revoked token, a missing or suspended
 * store), so core marks the session failed instead of retrying it until it expires.
 */
const getPermanentStatus = (err: unknown): null | number =>
  [
    { errorClass: BlobAccessError, status: 403 },
    { errorClass: BlobStoreNotFoundError, status: 404 },
    { errorClass: BlobStoreSuspendedError, status: 403 },
  ].find(({ errorClass }) => isBlobError({ err, errorClass }))?.status ?? null

/**
 * Matches by constructor name too, since a bundled copy of `@vercel/blob` has its own error
 * classes. Its errors do not set `name`.
 */
const isBlobError = ({
  err,
  errorClass,
}: {
  err: unknown
  errorClass: abstract new (...args: never[]) => Error
}): boolean =>
  err instanceof errorClass || (err instanceof Error && err.constructor.name === errorClass.name)
