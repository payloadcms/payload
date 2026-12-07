import type { Bucket, File, Storage } from '@google-cloud/storage'
import type {
  ReconciledSegments,
  ReservedObject,
  SegmentedUploadCapability,
  UploadInstructionsAccess,
} from 'payload'

import { resolveSignedURLKey } from '@payloadcms/plugin-cloud-storage/utilities'
import crypto from 'node:crypto'
import {
  assertUploadInstructionsAccess,
  getStagedPartNumber,
  getStagedPartPath,
  getUploadStagingPath,
  mapWithConcurrency,
  toReservedObject,
  withPermanentStorageErrors,
} from 'payload/internal'

const MiB = 1024 * 1024
const GiB = 1024 * MiB
const TiB = 1024 * GiB

/** GCS composes at most 32 source objects per request. */
const MAXIMUM_COMPOSE_SOURCES = 32

/** Compose and delete requests the server sends at once. */
const REQUEST_CONCURRENCY = 8

type Args = {
  access?: UploadInstructionsAccess
  bucket: string
  collectionPrefix: string
  getStorageClient: () => Storage
  useCompositePrefixes?: boolean
}

type GcsProviderState = { contentType: string }

/**
 * GCS uploads for durable upload sessions. The browser uploads each segment as its own staged
 * object, with a V4 signed URL for that object only. The server reconciles progress by listing the
 * staged objects, then composes them into the final object inside GCS, so no segment passes
 * through Payload. XML API multipart uploads can list parts too, but the Node SDK does not expose
 * them and fake-gcs-server does not implement them.
 *
 * Like a single client upload, the composed object keeps the bucket's default access: the
 * adapter's `acl` applies only to files uploaded through Payload.
 */
export const createSegmentedUpload = ({
  access,
  bucket,
  collectionPrefix,
  getStorageClient,
  useCompositePrefixes = false,
}: Args): SegmentedUploadCapability => {
  const getBucket = () => getStorageClient().bucket(bucket)

  return {
    abort: async ({ object }) => {
      await deleteStagedObjects({ bucket: getBucket(), object })

      // Core only aborts unclaimed sessions, so a composed final object here is an orphan.
      await getBucket().file(object.storageFilePath).delete({ ignoreNotFound: true })
    },

    authorize: ({ collectionSlug, req }) =>
      assertUploadInstructionsAccess({ access, collectionSlug, req }),

    // A signed segment URL stays valid after cleanup, so a segment sent just before the session
    // ended can still land. Core calls this again after the segment URLs expire.
    cleanupStaging: ({ object }) => deleteStagedObjects({ bucket: getBucket(), object }),

    complete: async ({ object, providerState, req, segments }) => {
      const finalFile = getBucket().file(object.storageFilePath)

      // A retry after a lost response finds the final object already composed and only finishes
      // what came after.
      if ((await getSize({ file: finalFile })) === null) {
        const stagedParts = await listStagedParts({ bucket: getBucket(), object })
        const sources = [...segments]
          .sort((a, b) => a.number - b.number)
          .map(({ number, size }) => {
            const part = stagedParts.get(number)

            if (!part || Number(part.metadata.size) !== size) {
              throw new Error(`GCS staged part ${number} does not have its listed size.`)
            }

            return part
          })

        await composeParts({
          bucket: getBucket(),
          contentType: (providerState as GcsProviderState).contentType,
          destination: finalFile,
          object,
          sources,
        })
      }

      const size = await getSize({ file: finalFile })

      if (size === null) {
        throw new Error('GCS did not store the composed upload.')
      }

      // The final object is stored, so staged objects that cannot be deleted yet (e.g. under a
      // bucket retention policy) must not fail completion. A lifecycle rule removes them later.
      await deleteStagedObjects({ bucket: getBucket(), object }).catch((err: unknown) => {
        req.payload.logger.warn({
          err,
          msg: `Could not remove the staged parts of ${object.storageFilePath}.`,
        })
      })

      return { size }
    },

    getSegmentRequests: ({ expiresIn, object, segments }) =>
      Promise.all(
        segments.map(async ({ number }) => {
          // No content type is signed: staged parts are raw bytes, and the browser sends a slice
          // of the file without one.
          const [url] = await getBucket()
            .file(getStagedPartPath({ number, object }))
            .getSignedUrl({
              action: 'write',
              expires: Date.now() + expiresIn * 1000,
              version: 'v4',
            })

          return { method: 'PUT' as const, number, url }
        }),
      ),

    getStoredSize: ({ object }) => getSize({ file: getBucket().file(object.storageFilePath) }),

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

      // Signing segment URLs never touches the bucket (it is local with a private key, or an IAM
      // `signBlob` call with other credentials), so check the bucket up front: a missing bucket or
      // missing access would otherwise only surface after the browser started sending segments.
      // Listing needs no bucket-level permission, unlike reading the bucket's metadata.
      await withPermanentStorageErrors({
        getPermanentStatus: getClientErrorStatus,
        getReason: getErrorReason,
        operation: () =>
          getBucket().getFiles({
            autoPaginate: false,
            maxResults: 1,
            prefix: getPartsPrefix({ object }),
          }),
      })

      return { object, providerState: { contentType: mimeType } satisfies GcsProviderState }
    },

    limits: {
      maximumConcurrency: 8,
      maximumObjectSize: 5 * TiB,
      // Bounds the listing and the compose rounds at completion.
      maximumSegmentCount: 10_000,
      maximumSegmentSize: 5 * GiB,
      // Composing has no minimum source size.
      minimumSegmentSize: 1,
      // One compose request takes 32 sources, so 32 MiB parts compose up to 1 GiB at once.
      recommendedSegmentSize: 32 * MiB,
      segmentSizeGranularity: 1,
    },

    reconcile: async ({ object }) =>
      [...(await listStagedParts({ bucket: getBucket(), object }))].map(([number, file]) => ({
        number,
        size: Number(file.metadata.size),
      })) satisfies ReconciledSegments,
  }
}

const getPartsPrefix = ({ object }: { object: ReservedObject }): string =>
  `${getUploadStagingPath({ object })}/`

/** Staged parts by segment number. Composed intermediates in the same folder are left out. */
const listStagedParts = async ({
  bucket,
  object,
}: {
  bucket: Bucket
  object: ReservedObject
}): Promise<Map<number, File>> => {
  const [files] = await bucket.getFiles({ prefix: getPartsPrefix({ object }) })

  return new Map(
    files.flatMap((file) => {
      const number = getStagedPartNumber({ object, path: file.name })

      return number === null ? [] : [[number, file] as const]
    }),
  )
}

/** Removes staged parts and composed intermediates. */
const deleteStagedObjects = async ({
  bucket,
  object,
}: {
  bucket: Bucket
  object: ReservedObject
}): Promise<void> => {
  const [files] = await bucket.getFiles({ prefix: getPartsPrefix({ object }) })

  await mapWithConcurrency({
    concurrency: REQUEST_CONCURRENCY,
    items: files,
    mapper: (file) => file.delete({ ignoreNotFound: true }),
  })
}

/**
 * Composes the parts in order. Above 32 parts, groups are first composed into intermediate
 * objects next to the parts, round by round, until one request can compose the rest. Sources keep
 * the generation they were listed with, so a part replaced after the size check fails the compose.
 */
const composeParts = async ({
  bucket,
  contentType,
  destination,
  object,
  sources,
}: {
  bucket: Bucket
  contentType: string
  destination: File
  object: ReservedObject
  sources: File[]
}): Promise<void> => {
  // Unique per attempt: under a retention policy, a retry cannot replace a failed attempt's
  // intermediates. Cleanup removes every attempt's by the staging prefix.
  const attempt = crypto.randomBytes(6).toString('hex')
  let level = sources

  for (let round = 1; level.length > MAXIMUM_COMPOSE_SOURCES; round++) {
    const groups = Array.from(
      { length: Math.ceil(level.length / MAXIMUM_COMPOSE_SOURCES) },
      (_, i) => level.slice(i * MAXIMUM_COMPOSE_SOURCES, (i + 1) * MAXIMUM_COMPOSE_SOURCES),
    )

    level = await mapWithConcurrency({
      concurrency: REQUEST_CONCURRENCY,
      items: groups.map((group, index) => ({ group, index })),
      mapper: async ({ group, index }) => {
        // Create-only, which is safe with names unique per attempt. The SDK also retries a compose
        // only when it has a generation precondition.
        const [composed, response] = await bucket.combine(
          group,
          `${getPartsPrefix({ object })}composed-${attempt}-${round}-${index + 1}`,
          { ifGenerationMatch: 0 },
        )

        // `combine` leaves the returned file's metadata unset. Pin the generation it wrote, so a
        // later rewrite of this intermediate fails the next round instead of changing its bytes.
        composed.metadata = {
          ...composed.metadata,
          generation: (response as { generation?: number | string }).generation,
        }

        return composed
      },
    })
  }

  // `combine` reads the destination's content type from its metadata.
  destination.metadata = { ...destination.metadata, contentType }

  // Create-only, like every other client upload path: an existing final object is never replaced.
  await bucket.combine(level, destination, { ifGenerationMatch: 0 })
}

/** The object's size, or `null` when there is no object at that path. */
const getSize = async ({ file }: { file: File }): Promise<null | number> => {
  try {
    const [metadata] = await file.getMetadata()

    return Number(metadata.size ?? 0)
  } catch (err) {
    if (getStatusCode({ err }) === 404) {
      return null
    }

    throw err
  }
}

/**
 * GCS client errors (a missing bucket, denied access) are permanent. Timeouts and throttling stay
 * retryable.
 */
const getClientErrorStatus = (err: unknown): null | number => {
  const status = getStatusCode({ err })

  return status && status >= 400 && status < 500 && status !== 408 && status !== 429 ? status : null
}

/** GCS names the cause of an `ApiError` in `errors[0].reason`, e.g. `notFound` or `forbidden`. */
const getErrorReason = (err: unknown): string => {
  const [firstError] =
    typeof err === 'object' && err !== null && 'errors' in err && Array.isArray(err.errors)
      ? (err.errors as { reason?: unknown }[])
      : []

  return typeof firstError?.reason === 'string' ? firstError.reason : 'ApiError'
}

/** The HTTP status of a GCS `ApiError`. Network errors carry a string `code` instead. */
const getStatusCode = ({ err }: { err: unknown }): number | undefined =>
  typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'number'
    ? err.code
    : undefined
