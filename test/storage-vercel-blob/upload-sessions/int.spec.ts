/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options", "test.for", "test.each"] }] -- Tests use the shared fixture wrapper. */
import type { ClientUploadSession, UploadInstructions } from 'payload'

import { del, head, list, put } from '@vercel/blob'
import { randomBytes } from 'node:crypto'
import { UPLOAD_STAGING_PREFIX, uploadSessionsCollectionSlug } from 'payload/internal'
import { expect, vi } from 'vitest'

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
import { uploadSessionsPrefix, videosSlug } from '../shared.js'

const sessionsPath = `/${uploadSessionsCollectionSlug}` as const

// Three 5 MiB segments: 5 + 5 + 1.
const fileBytes = randomBytes(11 * 1024 * 1024)

const stagingPrefix = `${UPLOAD_STAGING_PREFIX}${uploadSessionsPrefix}/`

const {
  complete,
  createBody,
  createSession,
  createWithFileReference,
  getInstructions,
  putSegment,
  uploadAllSegments,
} = createUploadSessionHelpers({ collectionSlug: videosSlug, fileBytes })

test.suite('@payloadcms/storage-vercel-blob upload sessions', { config: './config.ts' }, () => {
  test.beforeEach(async () => {
    await clearBlobs()
  })

  test.afterEach(async () => {
    await clearBlobs()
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

    const [blob] = await listBlobs({ prefix: `${uploadSessionsPrefix}/` })

    expect((await head(blob!.url)).contentType).toBe('video/mp4')
  })

  test('should complete a file whose name has characters reserved in URLs', async ({
    restClient,
  }) => {
    // The filename is a folder of each staged part's path, so `#` must not end the URL there.
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({ filename: 'clip#1.mp4' })),
    })

    expect(response.status).toBe(201)

    const session = (await response.json()) as ClientUploadSession

    await uploadAllSegments({ restClient, session })

    const { doc } = await complete({ data: { title: 'Reserved characters' }, restClient, session })

    expect(doc.filesize).toBe(fileBytes.length)
  })

  test('should assemble a large upload over several completion requests', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    // Each completion request runs out of time after its first part.
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 60_000))

    try {
      for (let request = 1; request < session.transfer.segments.length; request++) {
        const pending = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

        expect(pending.status).toBe(202)
      }

      const stored = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

      expect(stored.status).toBe(200)
    } finally {
      clock.mockRestore()
    }

    const { doc } = await complete({ data: { title: 'In steps' }, restClient, session })
    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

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
      expect(new URL(request.url).searchParams.get('pathname')).toMatch(
        new RegExp(`^${stagingPrefix}.+/\\d{5}$`),
      )
    }

    await uploadAllSegments({ restClient, session })

    expect(await listBlobs({ prefix: stagingPrefix })).toHaveLength(3)

    const { doc } = await complete({ data: { title: 'Staged' }, restClient, session })

    expect(await listBlobs({ prefix: stagingPrefix })).toHaveLength(0)
    expect(await listBlobs({ prefix: `${uploadSessionsPrefix}/` })).toHaveLength(1)
    expect(doc.filesize).toBe(fileBytes.length)
  })

  test('should not let a segment token write the stored file or another segment', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await uploadAllSegments({ restClient, session })

    const { doc } = await complete({ data: { title: 'Kept' }, restClient, session })
    const [stored] = await listBlobs({ prefix: `${uploadSessionsPrefix}/` })
    const segmentURL = new URL(requests[0]!.url)

    for (const pathname of [
      stored!.pathname,
      segmentURL.searchParams.get('pathname')!.replace(/1$/, '2'),
    ]) {
      segmentURL.searchParams.set('pathname', pathname)

      const response = await fetch(segmentURL, {
        body: Buffer.from('replaced'),
        headers: requests[0]!.headers,
        method: 'PUT',
      })

      expect(response.status).toBe(400)
    }

    const download = await restClient.GET(`/${videosSlug}/file/${doc.filename}`)

    expect(Buffer.from(await download.arrayBuffer()).equals(fileBytes)).toBe(true)
  })

  test('should finish a completion retried after the final blob was assembled', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    // Simulate a completion that assembled the final blob and removed the staged parts, then lost
    // its response before core recorded it.
    const staged = await listBlobs({ prefix: stagingPrefix })
    const finalPath = staged[0]!.pathname.slice(UPLOAD_STAGING_PREFIX.length).replace(/\/\d+$/, '')

    await put(finalPath, fileBytes, {
      access: 'public',
      addRandomSuffix: false,
      contentType: 'video/mp4',
    })
    await del(staged.map(({ url }) => url))

    const { doc } = await complete({ data: { title: 'Assembled earlier' }, restClient, session })

    expect(doc.filesize).toBe(fileBytes.length)
  })

  test('should return a file reference that a normal create request can claim', async ({
    restClient,
  }) => {
    const session = await createSession({ restClient })

    await uploadAllSegments({ restClient, session })

    const response = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

    expect(response.status).toBe(200)

    const { file } = await response.json<{ file: UploadInstructions['file'] }>()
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
    expect(
      resumedSends.map((url) => Number(new URL(url).searchParams.get('pathname')!.slice(-5))),
    ).toEqual([3])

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

  test('should remove a segment that lands after cleanup once the client tokens expire', async ({
    payload,
    restClient,
  }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await uploadAllSegments({ restClient, session })
    await complete({ data: { title: 'Late segment' }, restClient, session })

    // A send that was still in flight when completion cleaned up, using its still-valid token.
    await putSegment({ request: requests[0]!, session })

    expect(await listBlobs({ prefix: stagingPrefix })).toHaveLength(1)

    await makeStagingCleanupDue({ id: session.id, payload })
    await restClient.GET(sessionsPath)

    expect(await listBlobs({ prefix: stagingPrefix })).toHaveLength(0)
  })

  test('should remove staged segments when the session is cancelled', async ({ restClient }) => {
    const session = await createSession({ restClient })
    const { requests } = await getInstructions({ restClient, session })

    await putSegment({ request: requests[0]!, session })

    expect(await listBlobs({ prefix: stagingPrefix })).toHaveLength(1)

    const cancelled = await restClient
      .DELETE(`${sessionsPath}/${session.id}`)
      .then((res) => res.json<ClientUploadSession>())

    expect(cancelled.status).toBe('cancelled')
    expect(await listBlobs({ prefix: stagingPrefix })).toHaveLength(0)
    expect(await listBlobs({ prefix: `${uploadSessionsPrefix}/` })).toHaveLength(0)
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

const listBlobs = async ({ prefix }: { prefix: string }) => {
  const blobs: { pathname: string; url: string }[] = []
  let cursor: string | undefined

  do {
    const page = await list({ cursor, prefix })

    blobs.push(...page.blobs)
    cursor = page.hasMore ? page.cursor : undefined
  } while (cursor)

  return blobs
}

/** Only this suite's prefixes: the emulator has one store, shared with the other suites. */
const clearBlobs = async () => {
  const blobs = [
    ...(await listBlobs({ prefix: stagingPrefix })),
    ...(await listBlobs({ prefix: `${uploadSessionsPrefix}/` })),
  ]

  if (blobs.length) {
    await del(blobs.map(({ url }) => url))
  }
}
