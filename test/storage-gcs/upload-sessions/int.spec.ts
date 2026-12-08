/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options", "test.for", "test.each"] }] -- Tests use the shared fixture wrapper. */
import type { Bucket } from '@google-cloud/storage'
import type { ClientUploadSession, UploadInstructions } from 'payload'

import { Storage } from '@google-cloud/storage'
import { randomBytes } from 'node:crypto'
import { UPLOAD_STAGING_PREFIX, uploadSessionsCollectionSlug } from 'payload/internal'
import { expect } from 'vitest'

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
import { videosMissingBucketSlug, videosSlug, videosSmallSegmentsSlug } from '../shared.js'
import { uploadSessionsBucket } from './config.js'

const sessionsPath = `/${uploadSessionsCollectionSlug}` as const

// Three 5 MiB segments: 5 + 5 + 1.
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

let bucket: Bucket

test.suite('@payloadcms/storage-gcs upload sessions', { config: './config.ts' }, () => {
  test.beforeEach(async () => {
    bucket = new Storage({
      apiEndpoint: process.env.GCS_ENDPOINT,
      projectId: process.env.GCS_PROJECT_ID,
    }).bucket(uploadSessionsBucket)

    const [exists] = await bucket.exists()

    if (!exists) {
      await bucket.create()
    }

    await clearBucket()
  })

  test.afterEach(async () => {
    await clearBucket()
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

    const [stored] = await listStoredFiles()
    const [metadata] = await stored!.getMetadata()

    expect(metadata.contentType).toBe('video/mp4')
  })

  test('should only return missing segments after an interruption', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })

    const resumed = await getInstructions({ restClient, session })

    expect(resumed.session.completedSegments).toEqual([1])
    expect(resumed.requests.map(({ number }) => number)).toEqual([2, 3])
  })

  test('should accept a segment sent again after its response was lost', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })
    await putSegment({ request: requests[0]!, session })

    const resumed = await getInstructions({ restClient, session })

    expect(resumed.session.completedSegments).toEqual([1])
  })

  test('should stage segments away from the final path and remove them on completion', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    for (const request of requests) {
      expect(new URL(request.url).pathname).toMatch(
        new RegExp(`^/${uploadSessionsBucket}/${UPLOAD_STAGING_PREFIX}.+/\\d{5}$`),
      )
    }

    await uploadAllSegments({ restClient, session })

    expect(await listStagedFiles()).toHaveLength(3)

    const { doc } = await complete({ data: { title: 'Staged' }, restClient, session })

    expect(await listStagingObjects()).toHaveLength(0)
    expect(await listStoredFiles()).toHaveLength(1)
    expect(doc.filesize).toBe(fileBytes.length)
  })

  test('should compose more segments than one compose request takes', async ({ restClient }) => {
    const session = await createSession({ collectionSlug: videosSmallSegmentsSlug, restClient })

    expect(session.transfer.segments.length).toBeGreaterThan(32 * 5)

    await uploadAllSegments({ restClient, session })

    const { doc } = await complete({ data: { title: 'Many parts' }, restClient, session })
    const download = await restClient.GET(`/${videosSmallSegmentsSlug}/file/${doc.filename}`)

    expect(Buffer.from(await download.arrayBuffer()).equals(fileBytes)).toBe(true)
    // Intermediate `composed-` objects too.
    expect(await listStagingObjects()).toHaveLength(0)
  })

  test('should finish a completion retried after the final object was composed', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    // Simulate a completion that composed the final object and removed the staged parts, then
    // lost its response before core recorded it.
    const staged = await listStagedFiles()
    const finalPath = staged[0]!.name.slice(UPLOAD_STAGING_PREFIX.length).replace(/\/\d+$/, '')

    await bucket.combine(staged, finalPath)
    await Promise.all(staged.map((file) => file.delete()))

    const { doc } = await complete({ data: { title: 'Composed earlier' }, restClient, session })

    expect(doc.filesize).toBe(fileBytes.length)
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

    const { docs } = await restClient.GET(sessionsPath).then((res) => res.json())
    const interrupted = docs[0] as ClientUploadSession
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

    // Staged parts end in their zero-padded segment number.
    expect(resumedSends.map((url) => Number(new URL(url).pathname.slice(-5)))).toEqual([3])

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

  test('should remove a segment that lands after cleanup once the segment URLs expire', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await uploadAllSegments({ restClient, session })
    await complete({ data: { title: 'Late segment' }, restClient, session })

    // A send that was still in flight when completion cleaned up, using its still-valid URL.
    await putSegment({ request: requests[0]!, session })

    expect(await listStagedFiles()).toHaveLength(1)

    await makeStagingCleanupDue({ id: session.id, payload })
    await restClient.GET(sessionsPath)

    expect(await listStagingObjects()).toHaveLength(0)
    expect(await listStoredFiles()).toHaveLength(1)
  })

  test('should remove staged segments when the session is cancelled', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })

    expect(await listStagedFiles()).toHaveLength(1)

    const cancelled = (await restClient
      .DELETE(`${sessionsPath}/${session.id}`)
      .then((res) => res.json())) as ClientUploadSession

    expect(cancelled.status).toBe('cancelled')
    expect(await listStagingObjects()).toHaveLength(0)
    expect(await listStoredFiles()).toHaveLength(0)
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

  test('should fail permanently when the bucket does not exist', async ({
    payload,
    restClient,
  }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({ collectionSlug: videosMissingBucketSlug })),
    })

    expect(response.status).toBe(404)

    const { docs } = await payload.db.find<ClientUploadSession>({
      collection: uploadSessionsCollectionSlug,
    })

    expect(docs[0]?.status).toBe('failed')
    expect(docs[0]?.error?.retryable).toBe(false)
  })
})

/** Everything under the staging prefix: staged parts and composed intermediates. */
const listStagingObjects = async () => (await bucket.getFiles({ prefix: UPLOAD_STAGING_PREFIX }))[0]

/** Staged parts only, the inputs of a compose. */
const listStagedFiles = async () =>
  (await listStagingObjects()).filter(({ name }) => !name.includes('/composed-'))

const listStoredFiles = async () =>
  (await bucket.getFiles())[0].filter(({ name }) => !name.startsWith(UPLOAD_STAGING_PREFIX))

const clearBucket = async () => {
  const [files] = await bucket.getFiles()

  await Promise.all(files.map((file) => file.delete({ ignoreNotFound: true })))
}
