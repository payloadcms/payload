/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options", "test.for", "test.each"] }] -- Tests use the shared fixture wrapper. */
import type { ClientUploadSession, Payload, UploadInstructions } from 'payload'

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListPartsCommand,
} from '@aws-sdk/client-s3'
import { randomBytes } from 'node:crypto'
import { uploadSessionsCollectionSlug } from 'payload/internal'
import sharp from 'sharp'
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
  getStagingCleanupDueAt,
  makeStagingCleanupDue,
  withBrowserFetch,
} from '../../__helpers/int/uploadSessions.js'
import { test } from '../../__helpers/int/vitest.js'
import { RESTClient as RESTClientClass } from '../../__helpers/shared/RESTClient.js'
import { regularUser } from '../../credentials.js'
import { checkLocalizedUploadSession } from '../../plugin-cloud-storage/localizedUploadSession.js'
import {
  imagesTransformedSlug,
  videosMissingBucketSlug,
  videosSlug,
  videosWithDraftsSlug,
} from '../shared.js'
import {
  clearTestBucket,
  createTestBucket,
  getAWSClient,
  getTestBucketName,
  MB,
} from '../test-utils.js'
import { maxActiveSessions } from './config.js'
import { holdSlowSave, slowSaveTitle } from './saveGate.js'

const sessionsPath = `/${uploadSessionsCollectionSlug}` as const

// Three S3 parts at the 5 MiB minimum: 5 + 5 + 1.
const fileBytes = randomBytes(MB(11))

const {
  complete,
  completeStorage,
  createBody,
  createSession,
  createWithFileReference,
  getInstructions,
  getSession,
  putSegment,
  uploadAllSegments,
} = createUploadSessionHelpers({ collectionSlug: videosSlug, fileBytes })

test.suite('@payloadcms/storage-s3 upload sessions', { config: './config.ts' }, () => {
  test.beforeEach(async () => {
    await createTestBucket()
    await clearTestBucket()
    await abortMultipartUploads()
  })

  test.afterEach(async () => {
    await clearTestBucket()
    await abortMultipartUploads()
  })

  test('keeps a localized upload claimed after cancellation and expiry in another locale', async ({
    payload,
    restClient,
  }) => {
    expect(
      await checkLocalizedUploadSession({ payload, restClient, segmentUploadStatus: 200 }),
    ).toMatchObject({ status: 'completed' })
  })

  test('should upload a file in segments and create the document on completion', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    expect(session.status).toBe('pending')
    expect(session.transfer.segments).toHaveLength(3)
    expect(session).not.toHaveProperty('storage')

    await uploadAllSegments({ restClient, session })

    const { doc, session: completedSession } = await complete({
      data: { title: 'Trailer' },
      restClient,
      session,
    })

    expect(completedSession.status).toBe('completed')
    expect(completedSession.documentID).toBe(String(doc.id))
    expect(doc.filesize).toBe(fileBytes.length)

    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(download.status).toBe(200)
    expect(Buffer.from(await download.arrayBuffer()).equals(fileBytes)).toBe(true)
  })

  test('should only return missing segments after an interruption', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })

    const resumed = await getInstructions({ restClient, session })

    expect(resumed.session.completedSegments).toEqual([1])
    expect(resumed.requests.map(({ number }) => number)).toEqual([2, 3])
  })

  test('should reject completion while segments are missing', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data: { title: 'Incomplete' } }),
    })

    expect(response.status).toBe(409)
  })

  test('should return the same document when completion is retried', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const first = await complete({ data: { title: 'Once' }, restClient, session })
    const second = await complete({ data: { title: 'Twice' }, restClient, session })

    expect(second.doc.id).toBe(first.doc.id)
    expect((await payload.count({ collection: videosSlug })).totalDocs).toBe(1)
  })

  test('should finish a completion retried after S3 completed the multipart upload', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })
    await completeMultipartUploads()

    const { doc } = await complete({ data: { title: 'Completed earlier' }, restClient, session })

    expect(doc.filesize).toBe(fileBytes.length)
  })

  test('should clean up staging instead of completing again once the object is stored', async ({
    payload,
    restClient,
  }) => {
    const { cleanupStaging, restore } = addCleanupStaging({ payload })
    const segmented = payload.collections[videosSlug]!.config.upload.uploadInstructions!.segmented!
    const { complete: adapterComplete } = segmented
    const completeSpy = vi.fn(adapterComplete)

    segmented.complete = completeSpy

    try {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })
      await completeMultipartUploads()

      const { doc } = await complete({ data: { title: 'Stored earlier' }, restClient, session })

      expect(doc.filesize).toBe(fileBytes.length)
      expect(completeSpy).not.toHaveBeenCalled()
      expect(cleanupStaging).toHaveBeenCalledTimes(1)
    } finally {
      segmented.complete = adapterComplete
      restore()
    }
  })

  test('should report every segment once S3 completed the multipart upload', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })
    await completeMultipartUploads()

    const { requests, session: resumed } = await getInstructions({ restClient, session })

    expect(requests).toEqual([])
    expect(resumed.completedSegments).toEqual([1, 2, 3])
  })

  test('should let only one of two concurrent completions finalize', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const responses = await Promise.all(
      ['A', 'B'].map((title) =>
        restClient.POST(`${sessionsPath}/${session.id}/complete`, {
          body: JSON.stringify({ data: { title } }),
        }),
      ),
    )

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await payload.count({ collection: videosSlug })).totalDocs).toBe(1)
  })

  test('should keep the stored object when document validation fails', async ({ restClient }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const failed = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data: {} }),
    })

    expect(failed.status).toBe(400)

    const afterFailure = await getSession({ restClient, session })

    expect(afterFailure.status).toBe('pending')
    expect(afterFailure.isStorageComplete).toBe(true)
    expect(afterFailure.error?.retryable).toBe(true)

    const { doc } = await complete({ data: { title: 'Fixed' }, restClient, session })

    expect(doc.title).toBe('Fixed')
  })

  test('should finish a save with the stored intent', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const withIntent = await setIntent({ data: { title: 'Saved early' }, restClient, session })

    expect(withIntent.status).toBe(200)
    expect((await withIntent.json<ClientUploadSession>()).hasIntent).toBe(true)

    await uploadAllSegments({ restClient, session })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/complete`)

    expect(response.status).toBe(200)

    const { doc, session: completedSession } = await response.json()

    expect(doc.title).toBe('Saved early')
    expect(completedSession.hasIntent).toBe(false)
  })

  test('should require document data when no intent is stored', async ({ restClient }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/complete`)

    expect(response.status).toBe(400)
  })

  test('should reject an oversized intent', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const response = await setIntent({
      data: { title: 'x'.repeat(300 * 1024) },
      restClient,
      session,
    })

    expect(response.status).toBe(413)
  })

  test('should discard the intent when the session is cancelled', async ({ restClient }) => {
    const session = await createSession({ restClient })

    await setIntent({ data: { title: 'Never saved' }, restClient, session })

    const cancelled = (await restClient
      .DELETE(`${sessionsPath}/${session.id}`)
      .then((res) => res.json())) as ClientUploadSession

    expect(cancelled.hasIntent).toBe(false)
  })

  test('should not let another user store an intent', async ({ payload, restClient }) => {
    const session = await createSession({ restClient })
    const otherUser = new RESTClientClass(payload.config)

    await otherUser.login({ slug: 'users', credentials: regularUser })

    const response = await setIntent({ data: { title: 'Hijack' }, restClient: otherUser, session })

    expect(response.status).toBe(404)
  })

  test('should return a file reference that a normal create request can claim', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const { file } = await completeStorage({ restClient, session })
    const response = await createWithFileReference({ file, restClient, title: 'Form submit' })

    expect(response.status).toBe(201)

    const { doc } = await response.json()
    const completedSession = await getSession({ restClient, session })

    expect(completedSession.status).toBe('completed')
    expect(completedSession.documentID).toBe(String(doc.id))
  })

  test('should not create a duplicate when a form submit is retried', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const { file } = await completeStorage({ restClient, session })

    await createWithFileReference({ file, restClient, title: 'First' })
    const retry = await createWithFileReference({ file, restClient, title: 'Retry' })

    expect(retry.status).toBe(400)
    expect((await payload.count({ collection: videosSlug })).totalDocs).toBe(1)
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

    await uploadAllSegments({ restClient, session: replacement })

    const stillServed = await restClient.GET(`/${videosSlug}/file/${originalDoc.filename}`)

    expect(stillServed.status).toBe(200)

    const { doc } = await complete({ data: {}, restClient, session: replacement })

    expect(doc.id).toBe(originalDoc.id)
    expect(doc.title).toBe('Original')
    expect(doc.filename).not.toBe(originalDoc.filename)
  })

  test('should resume a browser upload without resending confirmed segments', async ({
    restClient,
  }) => {
    const file = new File([fileBytes], 'browser.mp4', {
      type: 'video/mp4',
      lastModified: 1_700_000_000_000,
    })
    const controller = new AbortController()
    const storagePuts: string[] = []

    await withBrowserFetch({
      onStoragePut: (url) => {
        storagePuts.push(url)

        // Simulate the tab going away after the first segment reaches storage.
        if (storagePuts.length === 2) {
          controller.abort()
        }
      },
      restClient,
      run: async () => {
        await expect(
          uploadWithSession({
            apiRoute: '/api',
            collectionSlug: videosSlug,
            file,
            retries: 0,
            serverURL: '',
            signal: controller.signal,
          }),
        ).rejects.toThrow()
      },
    })

    const { docs } = await restClient.GET(sessionsPath).then((res) => res.json())
    const interrupted = docs[0] as ClientUploadSession
    const resumedPuts: string[] = []
    const progress: number[] = []

    const uploadedFile = await withBrowserFetch({
      onStoragePut: (url) => resumedPuts.push(url),
      restClient,
      run: () =>
        resumeUploadSession({
          apiRoute: '/api',
          file,
          onProgress: ({ loadedBytes }) => progress.push(loadedBytes),
          serverURL: '',
          session: interrupted,
        }),
    })

    expect(resumedPuts.length).toBeLessThan(interrupted.transfer.segments.length)
    expect(progress.at(-1)).toBe(fileBytes.length)

    const response = await createWithFileReference({
      file: uploadedFile,
      restClient,
      title: 'Resumed',
    })

    expect(response.status).toBe(201)
  })

  test('should resume the same session when a failed save is retried', async ({
    payload,
    restClient,
  }) => {
    const file = new File([fileBytes], 'retry.mp4', { type: 'video/mp4' })
    const sessionIDs: (number | string)[] = []
    const retryPuts: string[] = []

    const upload = ({ onStoragePut }: { onStoragePut: (url: string) => void }) =>
      withBrowserFetch({
        onStoragePut,
        restClient,
        run: () =>
          uploadWithSession({
            apiRoute: '/api',
            collectionSlug: videosSlug,
            file,
            onSession: (session) => sessionIDs.push(session.id),
            reusableSessionID: sessionIDs.at(-1),
            serverURL: '',
          }),
      })

    // The document save after this upload is treated as failed, so the form submits the file again.
    await upload({ onStoragePut: () => undefined })

    const uploadedFile = await upload({ onStoragePut: (url) => retryPuts.push(url) })

    expect(sessionIDs[1]).toBe(sessionIDs[0])
    expect(retryPuts).toHaveLength(0)
    expect((await payload.db.count({ collection: uploadSessionsCollectionSlug })).totalDocs).toBe(1)

    const response = await createWithFileReference({
      file: uploadedFile,
      restClient,
      title: 'Saved on retry',
    })

    expect(response.status).toBe(201)
  })

  test('should start a new session when the reusable one is no longer unfinished', async ({
    restClient,
  }) => {
    const cancelled = await createSession({ restClient })

    await restClient.DELETE(`${sessionsPath}/${cancelled.id}`)

    const file = new File([fileBytes], 'video.mp4', { type: 'video/mp4' })
    let sessionID: number | string | undefined

    await withBrowserFetch({
      onStoragePut: () => undefined,
      restClient,
      run: () =>
        uploadWithSession({
          apiRoute: '/api',
          collectionSlug: videosSlug,
          file,
          onSession: (session) => {
            sessionID = session.id
          },
          reusableSessionID: cancelled.id,
          serverURL: '',
        }),
    })

    expect(sessionID).toBeDefined()
    expect(sessionID).not.toBe(cancelled.id)
  })

  test('should reserve the filename for the whole session', async ({ payload, restClient }) => {
    const first = await createSession({ restClient })
    const second = await createSession({ restClient })

    expect(first.file.filename).toBe('video.mp4')
    expect(second.file.filename).toBe('video-1.mp4')

    // A server-side upload during the session also avoids the reserved name.
    const serverUpload = await payload.create({
      collection: videosSlug,
      data: { title: 'Server upload' },
      file: { name: 'video.mp4', data: Buffer.from('small'), mimetype: 'video/mp4', size: 5 },
      overrideAccess: true,
    })

    expect(serverUpload.filename).not.toBe('video.mp4')

    await uploadAllSegments({ restClient, session: first })

    const { doc } = await complete({ data: { title: 'Kept its name' }, restClient, session: first })

    expect(doc.filename).toBe('video.mp4')
  })

  test('should give two sessions started at the same moment different filenames', async ({
    restClient,
  }) => {
    const sessions = await Promise.all([
      createSession({ restClient }),
      createSession({ restClient }),
    ])
    const filenames = sessions.map(({ file }) => file.filename)

    expect(new Set(filenames).size).toBe(2)
    expect(filenames).toContain('video.mp4')
  })

  test('should start one provider upload when instructions are requested concurrently', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    // Return the session to its state after a temporary initiation failure.
    await abortMultipartUploads()
    await payload.db.updateOne({
      id: session.id,
      collection: uploadSessionsCollectionSlug,
      data: { reservedFilename: null, storage: { object: null, providerState: null } },
    })

    const responses = await Promise.all(
      [1, 2, 3].map(() => restClient.POST(`${sessionsPath}/${session.id}/instructions`)),
    )
    const statuses = responses.map(({ status }) => status)

    expect(statuses).toContain(200)
    expect(statuses.every((status) => status === 200 || status === 409)).toBe(true)

    const { Uploads } = await getAWSClient().send(
      new ListMultipartUploadsCommand({ Bucket: getTestBucketName() }),
    )

    expect(Uploads ?? []).toHaveLength(1)
  })

  test('should keep a file saved into a draft when its session is cancelled', async ({
    restClient,
  }) => {
    const original = await createSession({ collectionSlug: videosWithDraftsSlug, restClient })

    await uploadAllSegments({ restClient, session: original })

    const { doc: published } = await complete({
      data: { _status: 'published', title: 'Published' },
      restClient,
      session: original,
    })

    const replacement = await createSession({
      collectionSlug: videosWithDraftsSlug,
      operation: 'update',
      restClient,
      targetID: String(published.id),
    })

    await uploadAllSegments({ restClient, session: replacement })

    const { file } = await completeStorage({ restClient, session: replacement })
    const formData = new FormData()

    formData.append('_payload', JSON.stringify({ _status: 'draft' }))
    formData.append('file', JSON.stringify(file))

    const draftSave = await restClient.PATCH(
      `/${videosWithDraftsSlug}/${published.id}?draft=true`,
      { body: formData },
    )

    expect(draftSave.status).toBe(200)

    // The draft lives only in the versions table; the session must still count as claimed.
    const cancel = await restClient.DELETE(`${sessionsPath}/${replacement.id}`)

    expect(cancel.status).toBe(409)
    expect((await getSession({ restClient, session: replacement })).documentID).toBe(
      String(published.id),
    )

    // Both the published file and the draft's replacement are still stored.
    const { Contents = [] } = await getAWSClient().send(
      new ListObjectsV2Command({ Bucket: getTestBucketName() }),
    )

    expect(Contents.filter(({ Size }) => Size === fileBytes.length)).toHaveLength(2)
  })

  test('should keep the stored file when a session is cancelled while its file reference is valid', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const { file } = await completeStorage({ restClient, session })
    const cancel = await restClient.DELETE(`${sessionsPath}/${session.id}`)

    expect(cancel.status).toBe(200)
    expect(await countStoredFiles()).toBe(1)

    // A form that received the file reference before the cancel can still save it.
    const response = await createWithFileReference({ file, restClient, title: 'Saved late' })

    expect(response.status).toBe(201)

    const { doc } = await response.json()
    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(download.status).toBe(200)
  })

  test('should complete a cancelled session whose file was saved before its file reference expired', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const { file } = await completeStorage({ restClient, session })

    await restClient.DELETE(`${sessionsPath}/${session.id}`)

    const { doc } = await (
      await createWithFileReference({ file, restClient, title: 'Saved late' })
    ).json()

    await expireFileReferences({ payload, session })

    // Listing runs the cleanup sweep.
    await restClient.GET(sessionsPath)

    const swept = await payload.db.findOne<{ documentID?: string; status: string }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: session.id } },
    })

    expect(swept).toMatchObject({ documentID: String(doc.id), status: 'completed' })
    expect(await countStoredFiles()).toBe(1)
  })

  test('should delete the stored file of a cancelled session once its file references expire', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })
    await completeStorage({ restClient, session })
    await restClient.DELETE(`${sessionsPath}/${session.id}`)

    expect(await countStoredFiles()).toBe(1)

    await expireFileReferences({ payload, session })

    // Listing runs the cleanup sweep.
    await restClient.GET(sessionsPath)

    const swept = await payload.db.findOne<{ cleanupCompletedAt?: string; status: string }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: session.id } },
    })

    expect(swept?.status).toBe('cancelled')
    expect(swept?.cleanupCompletedAt).toBeTruthy()
    expect(await countStoredFiles()).toBe(0)
  })

  test('should keep the stored file while a save that checked its file reference is running', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const { file } = await completeStorage({ restClient, session })

    await restClient.DELETE(`${sessionsPath}/${session.id}`)

    // The references run out just as the save checks its receipt.
    await expireFileReferences({ payload, session })

    const slowSave = holdSlowSave()

    try {
      const save = createWithFileReference({ file, restClient, title: slowSaveTitle })

      await slowSave.reached

      // Listing runs the cleanup sweep while the save is still running.
      await restClient.GET(sessionsPath)

      expect(await countStoredFiles()).toBe(1)

      slowSave.release()

      const response = await save

      expect(response.status).toBe(201)

      const { doc } = await response.json()
      const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

      expect(download.status).toBe(200)
    } finally {
      slowSave.release()
    }
  })

  test('should refuse a save whose file reference was checked after cleanup removed the file', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const { file } = await completeStorage({ restClient, session })

    await restClient.DELETE(`${sessionsPath}/${session.id}`)
    await expireFileReferences({ payload, session })
    await restClient.GET(sessionsPath)

    const response = await createWithFileReference({ file, restClient, title: 'Too late' })

    expect(response.status).toBe(400)
    expect((await response.json()).errors[0].message).toBe('Invalid upload reference.')
    expect((await payload.count({ collection: videosSlug })).totalDocs).toBe(0)
  })

  test('should release the filename when the session is cancelled', async ({ restClient }) => {
    const first = await createSession({ restClient })

    await restClient.DELETE(`${sessionsPath}/${first.id}`)

    const second = await createSession({ restClient })

    expect(second.file.filename).toBe('video.mp4')
  })

  test('should count expiry from creation, not from activity', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })
    await setIntent({ data: { title: 'Still uploading' }, restClient, session })
    await getInstructions({ restClient, session })

    expect((await getSession({ restClient, session })).expiresAt).toBe(session.expiresAt)
  })

  test('should expire overdue sessions and abort their multipart upload', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })
    await payload.db.updateOne({
      id: session.id,
      collection: uploadSessionsCollectionSlug,
      data: { expiresAt: new Date(Date.now() - 1000).toISOString() },
    })

    // Listing runs the cleanup sweep.
    const { docs } = await restClient.GET(sessionsPath).then((res) => res.json())

    expect(docs).toHaveLength(0)

    const expired = await payload.db.findOne<{
      cancelReason: string
      cleanupCompletedAt?: string
      status: string
    }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: session.id } },
    })

    expect(expired).toMatchObject({ cancelReason: 'expired', status: 'cancelled' })
    expect(expired?.cleanupCompletedAt).toBeTruthy()

    const { Uploads } = await getAWSClient().send(
      new ListMultipartUploadsCommand({ Bucket: getTestBucketName() }),
    )

    expect(Uploads ?? []).toHaveLength(0)
  })

  test('should expire overdue sessions while other sessions keep failing cleanup', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await payload.db.updateOne({
      id: session.id,
      collection: uploadSessionsCollectionSlug,
      data: { expiresAt: new Date(Date.now() - 1000).toISOString() },
    })

    const now = new Date().toISOString()

    // Cleanup of these always fails: their bucket does not exist. More than one sweep batch.
    for (let i = 0; i < 12; i++) {
      await payload.db.create({
        collection: uploadSessionsCollectionSlug,
        data: {
          cancelledAt: now,
          cancelReason: 'user',
          collectionSlug: videosMissingBucketSlug,
          createdAt: now,
          // Earlier than the overdue session, so an expiry-ordered single batch would pick these first.
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          file: { filename: `stuck-${i}.mp4`, mimeType: 'video/mp4', size: fileBytes.length },
          lastActivityAt: now,
          operation: 'create',
          ownerCollection: 'users',
          ownerID: 'someone-else',
          reservationKey: `stuck-${i}`,
          status: 'cancelled',
          storage: {
            object: {
              _objectKey: `stuck-${i}`,
              filename: `stuck-${i}.mp4`,
              prefix: '',
              storageFilePath: `stuck-${i}.mp4`,
            },
            providerState: { uploadId: `stuck-${i}` },
          },
          transfer: { concurrency: 1, segments: [] },
          updatedAt: now,
        },
      })
    }

    // Listing runs the cleanup sweep.
    await restClient.GET(sessionsPath)

    const expired = await payload.db.findOne<{ status: string }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: session.id } },
    })

    expect(expired?.status).toBe('cancelled')

    const { docs: stuckSessions } = await payload.db.find<{ error?: { attempts: number } }>({
      collection: uploadSessionsCollectionSlug,
      limit: 0,
      where: { ownerID: { equals: 'someone-else' } },
    })

    // Failed attempts are recorded, which moves those sessions to the back of the next batch.
    expect(stuckSessions.filter(({ error }) => error?.attempts).length).toBeGreaterThan(0)
  })

  test('should complete a session when a normal save transforms the main file', async ({
    payload,
    restClient,
  }) => {
    let sessionID: number | string | undefined

    const uploadedFile = await uploadImage({
      onSession: (session) => {
        sessionID = session.id
      },
      restClient,
    })

    const formData = new FormData()

    formData.append('_payload', JSON.stringify({ title: 'Transformed' }))
    formData.append('file', JSON.stringify(uploadedFile))

    const response = await restClient.POST(`/${imagesTransformedSlug}`, { body: formData })

    expect(response.status).toBe(201)

    const { doc } = await response.json()
    const sessionDoc = await payload.db.findOne<{ storage: { object: { _objectKey: string } } }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: sessionID } },
    })
    const sessionObjectKey = sessionDoc!.storage.object._objectKey

    expect(doc.mimeType).toBe('image/webp')
    expect(doc._objectKey).not.toBe(sessionObjectKey)
    expect(doc.original._objectKey).toBe(sessionObjectKey)

    const reconciled = await restClient
      .GET(`${sessionsPath}/${sessionID}`)
      .then((res) => res.json<ClientUploadSession>())

    expect(reconciled.status).toBe('completed')
    expect(reconciled.documentID).toBe(String(doc.id))
  })

  test('should save a background-finished upload in the locale of the original save', async ({
    restClient,
  }) => {
    const session = await uploadImageSession({ restClient })

    await restClient.POST(`${sessionsPath}/${session.id}/intent`, {
      body: JSON.stringify({ data: { caption: 'Hallo' }, options: { locale: 'de' } }),
    })

    const { doc } = await restClient
      .POST(`${sessionsPath}/${session.id}/complete`)
      .then((res) => res.json<{ doc: { id: string } }>())

    const inGerman = await restClient
      .GET(`/${imagesTransformedSlug}/${doc.id}?locale=de`)
      .then((res) => res.json<{ caption?: string }>())
    const inEnglish = await restClient
      .GET(`/${imagesTransformedSlug}/${doc.id}?locale=en&fallback-locale=null`)
      .then((res) => res.json<{ caption?: string }>())

    expect(inGerman.caption).toBe('Hallo')
    expect(inEnglish.caption).toBeUndefined()
  })

  test('should check access in the locale of the original save', async ({ restClient }) => {
    const session = await uploadImageSession({ restClient })

    await restClient.POST(`${sessionsPath}/${session.id}/intent`, {
      body: JSON.stringify({ data: { caption: 'Hallo' }, options: { locale: 'de' } }),
    })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      headers: { 'x-required-locale': 'de' },
    })

    expect(response.status).toBe(200)
  })

  test('should return a retried completion in the locale of the original save', async ({
    restClient,
  }) => {
    const session = await uploadImageSession({ restClient })
    const body = JSON.stringify({ data: { caption: 'Hallo' }, options: { locale: 'de' } })

    await restClient.POST(`${sessionsPath}/${session.id}/complete`, { body })

    const { doc } = await restClient
      .POST(`${sessionsPath}/${session.id}/complete`, { body })
      .then((res) => res.json<{ doc: { caption?: string } }>())

    expect(doc.caption).toBe('Hallo')
  })

  test('should apply the upload edits of the original save to a background-finished upload', async ({
    restClient,
  }) => {
    const session = await uploadImageSession({ restClient })

    await restClient.POST(`${sessionsPath}/${session.id}/intent`, {
      body: JSON.stringify({
        data: {},
        options: {
          uploadEdits: {
            // Strings, as the Admin sends them in its query string.
            crop: { height: '25', unit: '%', width: '50', x: '25', y: '50' },
            heightInPixels: '500',
            widthInPixels: '1000',
          },
        },
      }),
    })

    const { doc } = await restClient
      .POST(`${sessionsPath}/${session.id}/complete`)
      .then((res) =>
        res.json<{ doc: { _transforms?: { crop?: unknown }; height: number; width: number } }>(),
      )

    // A quarter of the height and half the width of the 2000×2000 original.
    expect(doc).toMatchObject({ height: 500, width: 1000 })
    expect(doc._transforms?.crop).toMatchObject({ height: 500, width: 1000, x: 500, y: 1000 })
  })

  test('should offer a cleared intent for saving instead of saving it in the background', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await setIntent({ data: { title: 'Abandoned' }, restClient, session })

    const response = await restClient.DELETE(`${sessionsPath}/${session.id}/intent`)

    expect(response.status).toBe(200)
    expect((await getSession({ restClient, session })).hasIntent).toBe(false)

    await uploadAllSegments({ restClient, session })

    const completion = await restClient.POST(`${sessionsPath}/${session.id}/complete`)

    expect(completion.status).toBe(400)
  })

  test('should reject malformed request bodies', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const validCreateBody = createBody({})
    const cases = [
      ...[
        { ...validCreateBody, operation: 'delete' },
        { ...validCreateBody, file: undefined },
        { ...validCreateBody, file: { ...validCreateBody.file, size: 0 } },
        { ...validCreateBody, file: { ...validCreateBody.file, lastModified: 1.5 } },
      ].map((body) => ({ body, message: 'Invalid upload session request.', path: sessionsPath })),
      ...[
        {},
        { data: [] },
        { data: {}, draft: 'yes' },
        { data: {}, options: { locale: 1 } },
        { data: {}, options: { uploadEdits: [] } },
      ].map((body) => ({
        body,
        message: 'Invalid upload session intent request.',
        path: `${sessionsPath}/${session.id}/intent`,
      })),
      ...[[], { data: 'title' }, { draft: 'yes' }].map((body) => ({
        body,
        message: 'Invalid upload session completion request.',
        path: `${sessionsPath}/${session.id}/complete`,
      })),
    ]
    const results: { body: unknown; message?: string; status: number }[] = []

    for (const { body, path } of cases) {
      const response = await restClient.POST(path, { body: JSON.stringify(body) })
      const { errors } = await response.json<{ errors: { message: string }[] }>()

      results.push({ body, message: errors[0]?.message, status: response.status })
    }

    expect(results).toEqual(cases.map(({ body, message }) => ({ body, message, status: 400 })))
  })

  test('should complete a session whose object was kept as the original of a transformed file', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })
    await completeStorage({ restClient, session })

    const { _objectKey } = (await payload.db.findOne<{
      storage: { object: { _objectKey: string } }
    }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: session.id } },
    }))!.storage.object

    // Transforming the main file gives it a new key and keeps the uploaded object as the original.
    const doc = await payload.db.create({
      collection: videosSlug,
      data: {
        _objectKey: 'transformed-main',
        filename: 'transformed.mp4',
        original: { _objectKey, filename: session.file.filename },
        title: 'Transformed',
      },
    })

    const reconciled = await getSession({ restClient, session })

    expect(reconciled.status).toBe('completed')
    expect(reconciled.documentID).toBe(String(doc.id))
  })

  test('should abort the provider upload when cancelled', async ({ restClient }) => {
    const session = await createSession({ restClient })

    const cancelled = (await restClient
      .DELETE(`${sessionsPath}/${session.id}`)
      .then((res) => res.json())) as ClientUploadSession

    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.cancelReason).toBe('user')

    const instructions = await restClient.POST(`${sessionsPath}/${session.id}/instructions`)

    expect(instructions.status).toBe(409)

    const { Uploads } = await getAWSClient().send(
      new ListMultipartUploadsCommand({ Bucket: getTestBucketName() }),
    )

    expect(Uploads ?? []).toHaveLength(0)
  })

  test('should keep storage pending while an adapter commits in steps', async ({
    payload,
    restClient,
  }) => {
    const { restore, seenProgress } = commitInSteps({ payload, steps: 2 })

    try {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })

      for (const step of [1, 2]) {
        const pending = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

        expect(pending.status).toBe(202)
        expect(await pending.json()).toMatchObject({
          committing: true,
          session: { id: session.id },
        })
        expect(seenProgress).toHaveLength(step)
      }

      const stored = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

      expect(stored.status).toBe(200)
      // Each call got the progress the previous one returned.
      expect(seenProgress).toEqual([undefined, 1, 2])
    } finally {
      restore()
    }
  })

  test('should save the document once an adapter that commits in steps is done', async ({
    payload,
    restClient,
  }) => {
    const { restore } = commitInSteps({ payload, steps: 1 })

    try {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })

      const body = JSON.stringify({ data: { title: 'In steps' } })
      const pending = await restClient.POST(`${sessionsPath}/${session.id}/complete`, { body })

      expect(pending.status).toBe(202)

      const saved = await restClient.POST(`${sessionsPath}/${session.id}/complete`, { body })

      expect(saved.status).toBe(200)
      expect((await saved.json()).doc).toMatchObject({ title: 'In steps' })
    } finally {
      restore()
    }
  })

  test('should finish a browser upload while an adapter commits in steps', async ({
    payload,
    restClient,
  }) => {
    const { restore } = commitInSteps({ payload, steps: 2 })

    try {
      const file = new File([fileBytes], 'steps.mp4', {
        type: 'video/mp4',
        lastModified: 1_700_000_000_000,
      })

      const uploadedFile = await withBrowserFetch({
        onStoragePut: () => {},
        restClient,
        run: () =>
          uploadWithSession({ apiRoute: '/api', collectionSlug: videosSlug, file, serverURL: '' }),
      })

      const response = await createWithFileReference({
        file: uploadedFile,
        restClient,
        title: 'Browser in steps',
      })

      expect(response.status).toBe(201)
    } finally {
      restore()
    }
  })

  test('should not schedule a late staging cleanup for an adapter without one', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })
    await complete({ data: { title: 'No staging cleanup' }, restClient, session })

    expect(await getStagingCleanupDueAt({ id: session.id, payload })).toBeNull()
  })

  test('should clean up staging once more after the segment URLs of a completed session expire', async ({
    payload,
    restClient,
  }) => {
    const { cleanupStaging, restore } = addCleanupStaging({ payload })

    try {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })
      await complete({ data: { title: 'Late segments' }, restClient, session })

      const dueAt = await getStagingCleanupDueAt({ id: session.id, payload })

      // Not before the segment URLs it handed out, which last 15 minutes, have expired.
      expect(new Date(dueAt!).getTime()).toBeGreaterThan(Date.now() + 15 * 60 * 1000)

      await restClient.GET(sessionsPath)

      expect(cleanupStaging).not.toHaveBeenCalled()

      await makeStagingCleanupDue({ id: session.id, payload })
      await restClient.GET(sessionsPath)

      expect(cleanupStaging).toHaveBeenCalledTimes(1)
      expect(cleanupStaging.mock.calls[0]![0].object.filename).toBe('video.mp4')
      expect(await getStagingCleanupDueAt({ id: session.id, payload })).toBeNull()

      await restClient.GET(sessionsPath)

      expect(cleanupStaging).toHaveBeenCalledTimes(1)
    } finally {
      restore()
    }
  })

  test('should clean up staging once more after the segment URLs of a cancelled session expire', async ({
    payload,
    restClient,
  }) => {
    const { cleanupStaging, restore } = addCleanupStaging({ payload })

    try {
      const session = await createSession({ restClient })
      const { requests } = await getInstructions({ restClient, session })

      await putSegment({ request: requests[0]!, session })
      await restClient.DELETE(`${sessionsPath}/${session.id}`)

      expect(await getStagingCleanupDueAt({ id: session.id, payload })).not.toBeNull()

      await makeStagingCleanupDue({ id: session.id, payload })
      await restClient.GET(sessionsPath)

      expect(cleanupStaging).toHaveBeenCalledTimes(1)
      expect(await getStagingCleanupDueAt({ id: session.id, payload })).toBeNull()
    } finally {
      restore()
    }
  })

  test('should retry a late staging cleanup that failed', async ({ payload, restClient }) => {
    const { cleanupStaging, restore } = addCleanupStaging({ payload })

    try {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })
      await complete({ data: { title: 'Retried cleanup' }, restClient, session })

      cleanupStaging.mockRejectedValueOnce(new Error('Storage is unavailable'))
      await makeStagingCleanupDue({ id: session.id, payload })
      await restClient.GET(sessionsPath)

      // Moved forward by a lease, so the next sweeps leave it until then.
      const retryAt = await getStagingCleanupDueAt({ id: session.id, payload })

      expect(new Date(retryAt!).getTime()).toBeGreaterThan(Date.now())

      await makeStagingCleanupDue({ id: session.id, payload })
      await restClient.GET(sessionsPath)

      expect(cleanupStaging).toHaveBeenCalledTimes(2)
      expect(await getStagingCleanupDueAt({ id: session.id, payload })).toBeNull()
    } finally {
      restore()
    }
  })

  test('should stop retrying a late staging cleanup after five failed attempts', async ({
    payload,
    restClient,
  }) => {
    const { cleanupStaging, restore } = addCleanupStaging({ payload })

    try {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })
      await complete({ data: { title: 'Failing cleanup' }, restClient, session })

      cleanupStaging.mockRejectedValue(new Error('Storage is unavailable'))

      for (let attempt = 1; attempt <= 4; attempt++) {
        await makeStagingCleanupDue({ id: session.id, payload })
        await restClient.GET(sessionsPath)
      }

      expect(await getStagingCleanupDueAt({ id: session.id, payload })).not.toBeNull()

      await makeStagingCleanupDue({ id: session.id, payload })
      await restClient.GET(sessionsPath)

      expect(cleanupStaging).toHaveBeenCalledTimes(5)
      expect(await getStagingCleanupDueAt({ id: session.id, payload })).toBeNull()
    } finally {
      restore()
    }
  })

  test('should not run a late staging cleanup that another sweep attempted since it was read', async ({
    payload,
    restClient,
  }) => {
    const { cleanupStaging, restore } = addCleanupStaging({ payload })

    try {
      const sessions: ClientUploadSession[] = []

      for (const title of ['First', 'Second']) {
        const session = await createSession({ restClient })

        await uploadAllSegments({ restClient, session })
        await complete({ data: { title }, restClient, session })
        sessions.push(session)
      }

      const [first, second] = sessions as [ClientUploadSession, ClientUploadSession]
      const setStagingCleanup = ({
        id,
        attempts,
        dueAgoMs,
      }: {
        attempts: number
        dueAgoMs: number
        id: number | string
      }) =>
        payload.db.updateOne({
          id,
          collection: uploadSessionsCollectionSlug,
          data: {
            stagingCleanupAttempts: attempts,
            stagingCleanupDueAt: new Date(Date.now() - dueAgoMs).toISOString(),
          },
        })

      // The sweep reads both, then cleans the first one up while it still holds its old read of the
      // second. Meanwhile, another sweep failed an attempt on the second and its lease expired.
      await setStagingCleanup({ id: first.id, attempts: 0, dueAgoMs: 2000 })
      await setStagingCleanup({ id: second.id, attempts: 0, dueAgoMs: 1000 })
      cleanupStaging.mockImplementationOnce(async () => {
        await setStagingCleanup({ id: second.id, attempts: 3, dueAgoMs: 1000 })
      })

      await restClient.GET(sessionsPath)

      expect(cleanupStaging).toHaveBeenCalledTimes(1)

      const secondDoc = await payload.db.findOne<{ stagingCleanupAttempts?: null | number }>({
        collection: uploadSessionsCollectionSlug,
        where: { id: { equals: second.id } },
      })

      expect(secondDoc?.stagingCleanupAttempts).toBe(3)
    } finally {
      restore()
    }
  })

  test('should not cancel while a completion holds the lease', async ({ payload, restClient }) => {
    const session = await createSession({ restClient })

    await getInstructions({ restClient, session })
    await holdLease({ payload, session })

    const cancel = await restClient.DELETE(`${sessionsPath}/${session.id}`)

    expect(cancel.status).toBe(409)
    expect((await getSession({ restClient, session })).status).not.toBe('cancelled')

    const { Uploads } = await getAWSClient().send(
      new ListMultipartUploadsCommand({ Bucket: getTestBucketName() }),
    )

    expect(Uploads ?? []).toHaveLength(1)
  })

  test('should not expire a session while a completion holds the lease', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await getInstructions({ restClient, session })
    await holdLease({ payload, session })
    await payload.db.updateOne({
      id: session.id,
      collection: uploadSessionsCollectionSlug,
      data: { expiresAt: new Date(Date.now() - 1000).toISOString() },
    })

    // Listing runs the cleanup sweep.
    await restClient.GET(sessionsPath)

    const swept = await payload.db.findOne<{ status: string }>({
      collection: uploadSessionsCollectionSlug,
      where: { id: { equals: session.id } },
    })

    expect(swept?.status).toBe('active')
  })

  test('should not reactivate a session cancelled during an instructions request', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await getInstructions({ restClient, session })

    const segmented = payload.collections[videosSlug]!.config.upload.uploadInstructions!.segmented!
    const reconcile = segmented.reconcile

    // A cancel lands after the request has read the session but before it writes it back.
    segmented.reconcile = async (args) => {
      const reconciled = await reconcile(args)

      await payload.db.updateOne({
        id: session.id,
        collection: uploadSessionsCollectionSlug,
        data: { status: 'cancelled' },
      })

      return reconciled
    }

    try {
      const instructions = await restClient.POST(`${sessionsPath}/${session.id}/instructions`)

      expect(instructions.status).toBe(409)
    } finally {
      segmented.reconcile = reconcile
    }

    expect((await getSession({ restClient, session })).status).toBe('cancelled')
  })

  test('should hide sessions from other users', async ({ payload, restClient }) => {
    const session = await createSession({ restClient })
    const otherUser = new RESTClientClass(payload.config)

    await otherUser.login({ slug: 'users', credentials: regularUser })

    const response = await otherUser.GET(`${sessionsPath}/${session.id}`)
    const list = await otherUser.GET(sessionsPath).then((res) => res.json())

    expect(response.status).toBe(404)
    expect(list.docs).toHaveLength(0)
  })

  test('should limit unfinished sessions per user', async ({ restClient }) => {
    for (let i = 0; i < maxActiveSessions; i++) {
      await createSession({ restClient })
    }

    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({})),
    })

    expect(response.status).toBe(429)
  })

  test('should not count sessions saved through a form submit as unfinished', async ({
    restClient,
  }) => {
    for (let i = 0; i < maxActiveSessions; i++) {
      const session = await createSession({ restClient })

      await uploadAllSegments({ restClient, session })

      const { file } = await completeStorage({ restClient, session })
      const response = await createWithFileReference({ file, restClient, title: `Saved ${i}` })

      expect(response.status).toBe(201)
    }

    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({})),
    })

    expect(response.status).toBe(201)
  })

  test('should keep generic CRUD closed', async ({ restClient }) => {
    const session = await createSession({ restClient })

    const update = await restClient.PATCH(`${sessionsPath}/${session.id}`, {
      body: JSON.stringify({ status: 'completed' }),
    })

    expect(update.status).toBe(403)
  })

  test('should refuse a session denied by the adapter clientUploads access rule', async ({
    payload,
    restClient,
  }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({})),
      headers: { 'x-disallow-access': 'true' },
    })

    expect(response.status).toBe(403)
    // The Local API would apply the collection's deny-all access, so read through the adapter.
    expect((await payload.db.count({ collection: uploadSessionsCollectionSlug })).totalDocs).toBe(0)
  })

  test('should re-check the adapter access rule on later session actions', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    const instructions = await restClient.POST(`${sessionsPath}/${session.id}/instructions`, {
      headers: { 'x-disallow-access': 'true' },
    })

    expect(instructions.status).toBe(403)
  })

  test('should free the quota slot when initiation fails permanently', async ({
    payload,
    restClient,
  }) => {
    for (let i = 0; i < maxActiveSessions; i++) {
      const response = await restClient.POST(sessionsPath, {
        body: JSON.stringify(createBody({})),
        headers: { 'x-fail-initiate': 'permanent' },
      })

      expect(response.status).toBe(400)
    }

    const { docs } = await payload.db.find<ClientUploadSession>({
      collection: uploadSessionsCollectionSlug,
    })

    expect(docs.map(({ status }) => status)).toEqual(['failed', 'failed', 'failed'])

    // Creating a session runs the cleanup sweep, which also finishes failed sessions.
    await createSession({ restClient })

    const { docs: failedSessions } = await payload.db.find<{ cleanupCompletedAt?: string }>({
      collection: uploadSessionsCollectionSlug,
      where: { status: { equals: 'failed' } },
    })

    expect(failedSessions.every(({ cleanupCompletedAt }) => Boolean(cleanupCompletedAt))).toBe(true)
  })

  test('should fail permanently when S3 rejects the upload', async ({ payload, restClient }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify({ ...createBody({}), collectionSlug: videosMissingBucketSlug }),
    })

    expect(response.status).toBe(404)

    const { docs } = await payload.db.find<ClientUploadSession>({
      collection: uploadSessionsCollectionSlug,
    })

    expect(docs[0]?.status).toBe('failed')
    expect(docs[0]?.error?.retryable).toBe(false)
  })

  test('should not expose sessions through GraphQL', async ({ restClient }) => {
    const response = await restClient.GRAPHQL_POST({
      body: JSON.stringify({ query: '{ PayloadUploadSessions { docs { id } } }' }),
    })
    const { errors } = await response.json()

    expect(errors?.[0]?.message).toContain('Cannot query field')
  })

  test('should keep a session pending when initiation fails temporarily', async ({
    restClient,
  }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({})),
      headers: { 'x-fail-initiate': 'temporary' },
    })

    expect(response.status).toBe(201)

    const session = await response.json<ClientUploadSession>()

    expect(session.status).toBe('pending')
    expect(session.error?.retryable).toBe(true)

    const { requests } = await getInstructions({ restClient, session })

    expect(requests).toHaveLength(3)
  })

  test('should enforce collection create access', async ({ restClient }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({})),
      headers: { 'x-disallow-create': 'true' },
    })

    expect(response.status).toBe(403)
  })

  test('should reject file types that need server validation', async ({ restClient }) => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({ filename: 'vector.svg', mimeType: 'image/svg+xml' })),
    })

    expect(response.status).toBe(400)
  })
})

/** Simulates a completion in progress on another request. */
const holdLease = ({ payload, session }: { payload: Payload; session: ClientUploadSession }) =>
  payload.db.updateOne({
    id: session.id,
    collection: uploadSessionsCollectionSlug,
    data: { finalizingUntil: new Date(Date.now() + 60_000).toISOString(), status: 'active' },
  })

/** Completes open multipart uploads in S3 directly, like a completion whose response was lost. */
const completeMultipartUploads = async () => {
  const client = getAWSClient()
  const Bucket = getTestBucketName()
  const { Uploads = [] } = await client.send(new ListMultipartUploadsCommand({ Bucket }))

  for (const { Key, UploadId } of Uploads) {
    const { Parts = [] } = await client.send(new ListPartsCommand({ Bucket, Key, UploadId }))

    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket,
        Key,
        MultipartUpload: { Parts: Parts.map(({ ETag, PartNumber }) => ({ ETag, PartNumber })) },
        UploadId,
      }),
    )
  }
}

/** Interrupted uploads leave multipart state that clearing objects does not remove. */
const abortMultipartUploads = async () => {
  const client = getAWSClient()
  const { Uploads = [] } = await client.send(
    new ListMultipartUploadsCommand({ Bucket: getTestBucketName() }),
  )

  for (const { Key, UploadId } of Uploads) {
    await client.send(
      new AbortMultipartUploadCommand({ Bucket: getTestBucketName(), Key, UploadId }),
    )
  }
}

const setIntent = ({
  data,
  restClient,
  session,
}: {
  data: Record<string, unknown>
  restClient: RESTClient
  session: ClientUploadSession
}) => restClient.POST(`${sessionsPath}/${session.id}/intent`, { body: JSON.stringify({ data }) })

/** Counts stored objects with the size of the uploaded file. */
const countStoredFiles = async (): Promise<number> => {
  const { Contents = [] } = await getAWSClient().send(
    new ListObjectsV2Command({ Bucket: getTestBucketName() }),
  )

  return Contents.filter(({ Size }) => Size === fileBytes.length).length
}

/** Moves the expiry of every file reference the session handed out into the past. */
const expireFileReferences = ({
  payload,
  session,
}: {
  payload: Payload
  session: ClientUploadSession
}) =>
  payload.db.updateOne({
    id: session.id,
    collection: uploadSessionsCollectionSlug,
    data: { fileReferencesValidUntil: new Date(Date.now() - 1000).toISOString() },
  })

/** A PNG of noise, which does not compress, so it is well above the 6 MiB session threshold. */
const createLargePNG = (): Promise<Buffer> =>
  sharp({
    create: {
      background: '#000',
      channels: 3,
      height: 2000,
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
      width: 2000,
    },
  })
    .png({ compressionLevel: 0 })
    .toBuffer()

/** Uploads a large PNG to the transforming image collection through the browser uploader. */
const uploadImage = async ({
  onSession,
  restClient,
}: {
  onSession?: (session: ClientUploadSession) => void
  restClient: RESTClient
}): Promise<UploadInstructions['file']> => {
  const file = new File([await createLargePNG()], 'noise.png', { type: 'image/png' })

  return withBrowserFetch({
    onStoragePut: () => undefined,
    restClient,
    run: () =>
      uploadWithSession({
        apiRoute: '/api',
        collectionSlug: imagesTransformedSlug,
        file,
        onSession,
        serverURL: '',
      }),
  })
}

/** Uploads a large PNG and returns its session, with storage complete and no document yet. */
const uploadImageSession = async ({
  restClient,
}: {
  restClient: RESTClient
}): Promise<ClientUploadSession> => {
  let uploadSession: ClientUploadSession | undefined

  await uploadImage({
    onSession: (session) => {
      uploadSession = session
    },
    restClient,
  })

  return uploadSession!
}

/**
 * Gives the S3 collection a `cleanupStaging` spy, as an adapter whose segment URLs can still write
 * after cleanup would have. S3 itself needs none.
 */
const addCleanupStaging = ({ payload }: { payload: Payload }) => {
  const segmented = payload.collections[videosSlug]?.config.upload?.uploadInstructions?.segmented

  if (!segmented) {
    throw new Error(`${videosSlug} has no upload sessions.`)
  }

  const cleanupStaging = vi.fn<NonNullable<typeof segmented.cleanupStaging>>(async () => {})

  segmented.cleanupStaging = cleanupStaging

  return {
    cleanupStaging,
    restore: () => {
      delete segmented.cleanupStaging
    },
  }
}

/**
 * Makes the S3 collection's `complete` return progress `steps` times before committing, as an
 * adapter that copies parts within a time limit would. `seenProgress` records the step each call
 * received from core.
 */
const commitInSteps = ({ payload, steps }: { payload: Payload; steps: number }) => {
  const segmented = payload.collections[videosSlug]?.config.upload?.uploadInstructions?.segmented

  if (!segmented) {
    throw new Error(`${videosSlug} has no upload sessions.`)
  }

  const { complete } = segmented
  const seenProgress: (number | undefined)[] = []

  segmented.complete = (args) => {
    const { step, ...providerState } = args.providerState as { step?: number }

    seenProgress.push(step)

    if ((step ?? 0) < steps) {
      return Promise.resolve({ providerState: { ...providerState, step: (step ?? 0) + 1 } })
    }

    return complete({ ...args, providerState })
  }

  return {
    restore: () => {
      segmented.complete = complete
    },
    seenProgress,
  }
}
