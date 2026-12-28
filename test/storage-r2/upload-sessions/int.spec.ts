/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options", "test.for", "test.each"] }] -- Tests use the shared fixture wrapper. */
import type {
  ClientUploadSession,
  Payload,
  UploadInstructions,
  UploadSegmentRequest,
} from 'payload'

import { randomBytes } from 'node:crypto'
import { UPLOAD_STAGING_PREFIX, uploadSessionsCollectionSlug } from 'payload/internal'
import { expect, vi } from 'vitest'

import type { RESTClient } from '../../__helpers/shared/RESTClient.js'

/* eslint-disable payload/no-relative-monorepo-imports -- Exercise the real browser uploader, which is not exported. */
import {
  resumeUploadSession,
  uploadWithSession,
} from '../../../packages/ui/src/utilities/uploadWithSession.js'
/* eslint-enable payload/no-relative-monorepo-imports */
import {
  createUploadSessionHelpers,
  makeStagingCleanupDue,
  withBrowserFetch,
} from '../../__helpers/int/uploadSessions.js'
import { test } from '../../__helpers/int/vitest.js'
import { videosSlug } from '../shared.js'
import { r2Environment } from './config.js'

const sessionsPath = `/${uploadSessionsCollectionSlug}` as const

// Three 5 MiB parts: 5 + 5 + 1.
const fileBytes = randomBytes(11 * 1024 * 1024)

const {
  complete,
  createBody,
  createSession,
  createWithFileReference,
  getInstructions,
  putSegment,
  uploadAllSegments,
} = createUploadSessionHelpers({ collectionSlug: videosSlug, fileBytes })

const bucket = r2Environment.env.R2

test.suite('@payloadcms/storage-r2 upload sessions', { config: './config.ts' }, () => {
  test.beforeEach(async () => {
    await clearBucket()
  })

  test.afterEach(async () => {
    await clearBucket()
  })

  test.afterAll(async () => {
    await r2Environment.dispose()
  })

  test('should upload a file in segments and create the document on completion', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    expect(session.transfer.segments).toHaveLength(3)

    await uploadAllSegments({ restClient, session })

    const { doc, session: completedSession } = await complete({
      data: { title: 'Trailer' },
      restClient,
      session,
    })

    expect(completedSession.status).toBe('completed')
    expect(doc.filesize).toBe(fileBytes.length)

    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(download.status).toBe(200)
    expect(Buffer.from(await download.arrayBuffer()).equals(fileBytes)).toBe(true)

    const [stored] = await listStoredKeys()

    expect((await bucket.head(stored!))?.httpMetadata?.contentType).toBe('video/mp4')
  })

  test('should only return missing segments after an interruption', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, restClient, session })

    const resumed = await getInstructions({ restClient, session })

    expect(resumed.session.completedSegments).toEqual([1])
    expect(resumed.requests.map(({ number }) => number)).toEqual([2, 3])
  })

  test('should complete with a segment sent again after its response was lost', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    // R2 gives the part a new ETag, which the marker must follow for completion to succeed.
    await putSegment({ request: requests[0]!, restClient, session })
    await putSegment({ request: requests[0]!, restClient, session })
    await uploadAllSegments({ restClient, session })

    const { doc } = await complete({ data: { title: 'Sent twice' }, restClient, session })

    expect(doc.filesize).toBe(fileBytes.length)
  })

  test('should send segments to the R2 endpoint and remove their markers on completion', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    for (const request of requests) {
      expect(request).toMatchObject({ method: 'POST' })
      expect(request.url).toMatch(/^\/api\/storage-r2-multi-part-upload\?uploadSessionSegment=/)
    }

    await uploadAllSegments({ restClient, session })

    expect(await listMarkerKeys()).toHaveLength(3)

    await complete({ data: { title: 'Markers' }, restClient, session })

    expect(await listMarkerKeys()).toHaveLength(0)
    expect(await listStoredKeys()).toHaveLength(1)
  })

  test('should refuse a segment URL that was changed', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })
    const url = new URL(requests[0]!.url, 'http://localhost')
    const [encodedToken, signature] = url.searchParams.get('uploadSessionSegment')!.split('.')
    const otherPart = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(encodedToken!, 'base64url').toString()),
        number: 2,
      }),
    ).toString('base64url')

    url.searchParams.set('uploadSessionSegment', `${otherPart}.${signature}`)

    const response = await sendSegment({
      request: { ...requests[0]!, url: `${url.pathname}${url.search}` },
      restClient,
      session,
    })

    expect(response.status).toBe(403)
    expect(await listMarkerKeys()).toHaveLength(0)
  })

  test('should refuse a signature with characters outside base64url', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })
    const url = new URL(requests[0]!.url, 'http://localhost')
    const signedToken = url.searchParams.get('uploadSessionSegment')!

    // Same length in characters as the real signature, but longer in bytes.
    url.searchParams.set('uploadSessionSegment', `${signedToken.slice(0, -1)}é`)

    const response = await sendSegment({
      request: { ...requests[0]!, url: `${url.pathname}${url.search}` },
      restClient,
      session,
    })

    expect(response.status).toBe(403)
  })

  test('should refuse a segment whose size differs from the plan', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    const response = await sendSegment({
      bytes: fileBytes.subarray(0, 1024),
      request: requests[0]!,
      restClient,
      session,
    })

    expect(response.status).toBe(400)
    expect(await listMarkerKeys()).toHaveLength(0)
  })

  test('should ask for segments again once the isolate holds 64 MiB of them', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })
    const request = requests[0]!

    // Twelve 5 MiB sends that stall after their first byte keep 60 MiB of the budget reserved.
    const held = holdSegmentBodies({ count: 12, request, restClient, sentBytes: 1 })

    try {
      await vi.waitFor(() => expect(held.stalled).toHaveLength(12))

      const throttled = await sendSegment({ request, restClient, session })

      expect(throttled.status).toBe(503)
    } finally {
      // Frees the budget even when an assertion fails, so later tests are not throttled.
      await held.release()
    }

    const accepted = await sendSegment({ request, restClient, session })

    expect(accepted.status).toBe(200)
  })

  test('should not reserve memory for a segment whose body has not started', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })
    const request = requests[0]!
    // More than the budget would allow if headers alone reserved a segment's bytes.
    const held = holdSegmentBodies({ count: 13, request, restClient, sentBytes: 0 })

    try {
      await vi.waitFor(() => expect(held.stalled).toHaveLength(13))

      const accepted = await sendSegment({ request, restClient, session })

      expect(accepted.status).toBe(200)
    } finally {
      await held.release()
    }
  })

  test('should drop a segment body that stops arriving', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })
    const request = requests[0]!

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const held = holdSegmentBodies({ count: 1, request, restClient, sentBytes: 1 })

    try {
      await vi.waitFor(() => expect(held.stalled).toHaveLength(1))
      await vi.advanceTimersByTimeAsync(30_000)

      expect((await held.responses[0]!).status).toBe(408)
    } finally {
      vi.useRealTimers()
      await held.release()
    }
  })

  test('should refuse an expired segment URL', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })
    const now = Date.now()

    // Segment URLs are signed for 15 minutes.
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now + 16 * 60 * 1000)

    try {
      const response = await sendSegment({ request: requests[0]!, restClient, session })

      expect(response.status).toBe(403)
    } finally {
      dateNow.mockRestore()
    }

    expect(await listMarkerKeys()).toHaveLength(0)
  })

  test('should not let an unexpired segment URL change the stored file', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await uploadAllSegments({ restClient, session })

    const { doc } = await complete({ data: { title: 'Kept' }, restClient, session })

    // Same size as the first part, so only the completed multipart upload can stop it.
    const response = await sendSegment({
      bytes: randomBytes(5 * 1024 * 1024),
      request: requests[0]!,
      restClient,
      session,
    })

    // A refusal, so a browser still uploading asks for fresh URLs instead of retrying.
    expect(response.status).toBe(403)
    expect(await listMarkerKeys()).toHaveLength(0)

    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(Buffer.from(await download.arrayBuffer()).equals(fileBytes)).toBe(true)
  })

  test('should reject completion while a part is missing', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, restClient, session })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data: { title: 'Incomplete' } }),
    })

    expect(response.status).toBe(409)
    expect(await listStoredKeys()).toHaveLength(0)
  })

  test('should finish a completion retried after R2 completed the multipart upload', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    // Simulate a completion that R2 finished but whose response was lost before core recorded it.
    await completeInR2({ payload, session })

    const { doc } = await complete({ data: { title: 'Completed earlier' }, restClient, session })

    expect(doc.filesize).toBe(fileBytes.length)
    expect(await listMarkerKeys()).toHaveLength(0)
  })

  test('should ask for every part again when R2 rejects a recorded part', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    // A send that overlapped the recorded one replaced the part, so its marker names an old ETag.
    const { storageFilePath, uploadId } = await getR2Upload({ payload, session })

    await bucket
      .resumeMultipartUpload(storageFilePath, uploadId)
      .uploadPart(1, fileBytes.subarray(0, 5 * 1024 * 1024))

    const rejected = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data: { title: 'Replaced part' } }),
    })

    expect(rejected.status).toBe(409)
    expect(await listMarkerKeys()).toHaveLength(0)

    await uploadAllSegments({ restClient, session })

    const { doc } = await complete({ data: { title: 'Sent again' }, restClient, session })
    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(Buffer.from(await download.arrayBuffer()).equals(fileBytes)).toBe(true)
  })

  test('should return a file reference that a normal create request can claim', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

    expect(response.status).toBe(200)

    const { file } = (await response.json()) as { file: UploadInstructions['file'] }
    const created = await createWithFileReference({ file, restClient, title: 'Form save' })

    expect(created.status).toBe(201)
  })

  test('should resume a browser upload without resending confirmed segments', async ({
    restClient,
  }) => {
    const file = new File([fileBytes], 'browser.mp4', {
      type: 'video/mp4',
      lastModified: 1_700_000_000_000,
    })
    await withBrowserFetch({
      // The connection drops before the last segment is sent.
      failSegment: ({ index }) => index === 2,
      restClient,
      run: async () => {
        await expect(
          uploadWithSession({
            apiRoute: '/api',
            collectionSlug: videosSlug,
            file,
            retries: 0,
            serverURL: '',
          }),
        ).rejects.toThrow()
      },
    })

    const { docs } = (await restClient.GET(sessionsPath).then((res) => res.json())) as {
      docs: ClientUploadSession[]
    }
    const interrupted = docs[0]!
    const { session: reconciled } = await getInstructions({ restClient, session: interrupted })

    expect(reconciled.completedSegments).toEqual([1, 2])

    // Recorded before each send goes out, so a resend that storage refused counts too.
    const resumedSends: string[] = []

    const uploadedFile = await withBrowserFetch({
      onSegmentRequest: (url) => resumedSends.push(url),
      restClient,
      run: () =>
        resumeUploadSession({ apiRoute: '/api', file, serverURL: '', session: interrupted }),
    })

    expect(resumedSends.map((url) => getSegmentNumber({ url }))).toEqual([3])

    const response = await createWithFileReference({
      file: uploadedFile,
      restClient,
      title: 'Resumed',
    })

    expect(response.status).toBe(201)
  })

  test('should replace the file of an existing document', async ({ restClient }) => {
    const original = await createSession({ restClient })

    await uploadAllSegments({ restClient, session: original })

    const { doc: originalDoc } = await complete({
      data: { title: 'Original' },
      restClient,
      session: original,
    })

    const replacement = await createSession({
      operation: 'update',
      restClient,
      targetID: String(originalDoc.id),
    })

    // Same size, so the frozen segment plan matches, but different bytes.
    const replacementBytes = randomBytes(fileBytes.length)

    await uploadAllSegments({ bytes: replacementBytes, restClient, session: replacement })

    const { doc } = await complete({ data: {}, restClient, session: replacement })

    expect(doc.id).toBe(originalDoc.id)
    expect(doc.title).toBe('Original')

    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(Buffer.from(await download.arrayBuffer()).equals(replacementBytes)).toBe(true)
  })

  test('should abort the upload and remove its markers when the session is cancelled', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, restClient, session })

    expect(await listMarkerKeys()).toHaveLength(1)

    const cancelled = (await restClient
      .DELETE(`${sessionsPath}/${session.id}`)
      .then((res) => res.json())) as ClientUploadSession

    expect(cancelled.status).toBe('cancelled')
    expect(await listMarkerKeys()).toHaveLength(0)
    expect(await listStoredKeys()).toHaveLength(0)
  })

  test('should remove the object when a session is cancelled after R2 completed its upload', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    // R2 cannot abort a completed multipart upload, so cancelling must delete the orphan instead.
    await completeInR2({ payload, session })

    const response = await restClient.DELETE(`${sessionsPath}/${session.id}`)

    expect(response.status).toBe(200)
    expect(((await response.json()) as ClientUploadSession).status).toBe('cancelled')
    expect(await listMarkerKeys()).toHaveLength(0)
    expect(await listStoredKeys()).toHaveLength(0)
  })

  test('should remove a marker left behind once the segment URLs expire', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })
    await complete({ data: { title: 'Late marker' }, restClient, session })

    // A pending marker from a send whose Worker stopped after completion cleaned up.
    const { storageFilePath } = await getR2Upload({ payload, session })

    await bucket.put(`${UPLOAD_STAGING_PREFIX}${storageFilePath}/00001`, '')

    expect(await listMarkerKeys()).toHaveLength(1)

    await makeStagingCleanupDue({ id: session.id, payload })
    await restClient.GET(sessionsPath)

    expect(await listMarkerKeys()).toHaveLength(0)
    expect(await listStoredKeys()).toHaveLength(1)
  })

  test('should refuse a session denied by the adapter clientUploads access rule', async ({
    restClient,
  }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({})),
      headers: { 'x-disallow-access': 'true' },
    })

    expect(response.status).toBe(403)
  })
})

/** The R2 multipart upload behind a session. */
const getR2Upload = async ({
  payload,
  session,
}: {
  payload: Payload
  session: ClientUploadSession
}): Promise<{ storageFilePath: string; uploadId: string }> => {
  // `storage` is internal to the sessions collection and not part of its public type.
  const { storage } = (await payload.db.findOne({
    collection: uploadSessionsCollectionSlug,
    where: { id: { equals: session.id } },
  })) as unknown as {
    storage: { object: { storageFilePath: string }; providerState: { uploadId: string } }
  }

  return {
    storageFilePath: storage.object.storageFilePath,
    uploadId: storage.providerState.uploadId,
  }
}

/**
 * Completes the session's multipart upload directly in R2 from its recorded parts, as if a
 * completion succeeded in R2 but core never recorded it.
 */
const completeInR2 = async ({
  payload,
  session,
}: {
  payload: Payload
  session: ClientUploadSession
}) => {
  const { storageFilePath, uploadId } = await getR2Upload({ payload, session })
  const { objects } = (await bucket.list({
    include: ['customMetadata'],
    prefix: UPLOAD_STAGING_PREFIX,
  })) as { objects: { customMetadata: { etag: string }; key: string }[] }

  await bucket.resumeMultipartUpload(storageFilePath, uploadId).complete(
    objects.map(({ customMetadata, key }) => ({
      etag: customMetadata.etag,
      partNumber: Number(key.slice(-5)),
    })),
  )
}

/** The segment number a signed R2 segment URL was issued for. */
const getSegmentNumber = ({ url }: { url: string }): number => {
  const signedToken = new URL(url, 'http://localhost').searchParams.get('uploadSessionSegment')!
  const [encodedToken] = signedToken.split('.')

  return (JSON.parse(Buffer.from(encodedToken!, 'base64url').toString()) as { number: number })
    .number
}

/**
 * Sends `count` copies of a segment request whose bodies stall after `sentBytes` bytes until
 * `release`. `stalled` gets a body's controller once the endpoint waits for more of it.
 */
const holdSegmentBodies = ({
  count,
  request,
  restClient,
  sentBytes,
}: {
  count: number
  request: UploadSegmentRequest
  restClient: RESTClient
  sentBytes: number
}) => {
  const stalled: ReadableStreamDefaultController<Uint8Array>[] = []
  let released = false

  const responses = Array.from({ length: count }, () => {
    let sent = false

    return restClient.POST(
      request.url.slice('/api'.length) as `/${string}`,
      {
        // Pulled only when the endpoint reads, so a stalled body means the endpoint is waiting.
        body: new ReadableStream<Uint8Array>(
          {
            pull: (controller) => {
              if (released) {
                controller.error(new Error('Released'))
              } else if (sentBytes && !sent) {
                sent = true
                controller.enqueue(new Uint8Array(sentBytes))
              } else {
                stalled.push(controller)
              }
            },
          },
          { highWaterMark: 0 },
        ),
        duplex: 'half',
      } as RequestInit,
    )
  })

  const release = () => {
    released = true

    for (const controller of stalled) {
      controller.error(new Error('Released'))
    }

    return Promise.allSettled(responses)
  }

  return { release, responses, stalled }
}

/** Sends one segment and returns the response, for tests that expect a refusal. */
const sendSegment = ({
  bytes,
  request,
  restClient,
  session,
}: {
  bytes?: Buffer
  request: UploadSegmentRequest
  restClient: RESTClient
  session: ClientUploadSession
}) => {
  const segment = session.transfer.segments.find(({ number }) => number === request.number)!

  return restClient.POST(request.url.slice('/api'.length) as `/${string}`, {
    body: new Uint8Array(bytes ?? fileBytes.subarray(segment.start, segment.end)),
    headers: request.headers,
  })
}

const listKeys = async ({ prefix }: { prefix?: string } = {}): Promise<string[]> => {
  const keys: string[] = []
  let cursor: string | undefined

  do {
    const page = (await bucket.list({ cursor, prefix })) as {
      cursor?: string
      objects: { key: string }[]
      truncated: boolean
    }

    keys.push(...page.objects.map(({ key }) => key))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)

  return keys
}

const listMarkerKeys = () => listKeys({ prefix: UPLOAD_STAGING_PREFIX })

const listStoredKeys = async () =>
  (await listKeys()).filter((key) => !key.startsWith(UPLOAD_STAGING_PREFIX))

const clearBucket = async () => {
  const keys = await listKeys()

  if (keys.length) {
    await bucket.delete(keys)
  }
}
