import type {
  ClientUploadSession,
  Payload,
  UploadInstructions,
  UploadSegmentRequest,
} from 'payload'

import { uploadSessionsCollectionSlug } from 'payload/internal'
import { expect } from 'vitest'

import type { RESTClient } from '../shared/RESTClient.js'

const sessionsPath = `/${uploadSessionsCollectionSlug}` as const

/**
 * REST helpers shared by the storage adapter upload session suites. Sessions upload `fileBytes`
 * to `collectionSlug` unless a call names another collection.
 */
export const createUploadSessionHelpers = ({
  collectionSlug: defaultCollectionSlug,
  fileBytes,
  segmentUploadStatus = 200,
}: {
  collectionSlug: string
  fileBytes: Buffer
  /** The status storage answers a segment upload with. */
  segmentUploadStatus?: number
}) => {
  const createBody = ({
    collectionSlug = defaultCollectionSlug,
    filename = 'video.mp4',
    mimeType = 'video/mp4',
    operation = 'create',
    targetID,
  }: {
    collectionSlug?: string
    filename?: string
    mimeType?: string
    operation?: 'create' | 'update'
    targetID?: string
  }) => ({
    collectionSlug,
    file: { filename, lastModified: 1_700_000_000_000, mimeType, size: fileBytes.length },
    operation,
    targetID,
  })

  const createSession = async ({
    collectionSlug,
    operation,
    restClient,
    targetID,
  }: {
    collectionSlug?: string
    operation?: 'create' | 'update'
    restClient: RESTClient
    targetID?: string
  }): Promise<ClientUploadSession> => {
    const response = await restClient.POST(sessionsPath, {
      body: JSON.stringify(createBody({ collectionSlug, operation, targetID })),
    })

    expect(response.status).toBe(201)

    return (await response.json()) as ClientUploadSession
  }

  const getSession = async ({
    restClient,
    session,
  }: {
    restClient: RESTClient
    session: ClientUploadSession
  }): Promise<ClientUploadSession> => {
    const response = await restClient.GET(`${sessionsPath}/${session.id}`)

    return (await response.json()) as ClientUploadSession
  }

  const getInstructions = async ({
    restClient,
    session,
  }: {
    restClient: RESTClient
    session: ClientUploadSession
  }): Promise<{ requests: UploadSegmentRequest[]; session: ClientUploadSession }> => {
    const response = await restClient.POST(`${sessionsPath}/${session.id}/instructions`)

    expect(response.status).toBe(200)

    return response.json()
  }

  const putSegment = async ({
    bytes = fileBytes,
    request,
    restClient,
    session,
  }: {
    bytes?: Buffer
    request: UploadSegmentRequest
    /** Sends segment URLs on the Payload API (`/api/...`) through the in-process server. */
    restClient?: RESTClient
    session: ClientUploadSession
  }) => {
    const segment = session.transfer.segments.find(({ number }) => number === request.number)!
    const init = {
      body: new Uint8Array(bytes.subarray(segment.start, segment.end)),
      headers: request.headers,
      method: request.method,
    }
    const apiPath = request.url.startsWith('/api/')
      ? (request.url.slice('/api'.length) as `/${string}`)
      : undefined

    const response =
      apiPath && restClient
        ? await (request.method === 'PUT'
            ? restClient.PUT(apiPath, init)
            : restClient.POST(apiPath, init))
        : await fetch(request.url, init)

    expect(response.status).toBe(segmentUploadStatus)
  }

  const uploadAllSegments = async ({
    bytes,
    restClient,
    session,
  }: {
    bytes?: Buffer
    restClient: RESTClient
    session: ClientUploadSession
  }) => {
    let { requests } = await getInstructions({ restClient, session })

    while (requests.length) {
      await Promise.all(
        requests.map((request) => putSegment({ bytes, request, restClient, session })),
      )
      ;({ requests } = await getInstructions({ restClient, session }))
    }
  }

  const complete = async ({
    data,
    restClient,
    session,
  }: {
    data: Record<string, unknown>
    restClient: RESTClient
    session: ClientUploadSession
  }): Promise<{ doc: Record<string, any>; session: ClientUploadSession }> => {
    const response = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data }),
    })

    expect(response.status).toBe(200)

    return response.json()
  }

  const completeStorage = async ({
    restClient,
    session,
  }: {
    restClient: RESTClient
    session: ClientUploadSession
  }): Promise<{ file: UploadInstructions['file']; session: ClientUploadSession }> => {
    const response = await restClient.POST(`${sessionsPath}/${session.id}/storage`)

    expect(response.status).toBe(200)

    return response.json()
  }

  const createWithFileReference = ({
    file,
    restClient,
    title,
  }: {
    file: UploadInstructions['file']
    restClient: RESTClient
    title: string
  }) => {
    const formData = new FormData()

    formData.append('_payload', JSON.stringify({ title }))
    formData.append('file', JSON.stringify(file))

    return restClient.POST(`/${defaultCollectionSlug}`, { body: formData })
  }

  return {
    complete,
    completeStorage,
    createBody,
    createSession,
    createWithFileReference,
    getInstructions,
    getSession,
    putSegment,
    uploadAllSegments,
  }
}

/**
 * Runs the browser uploader against the test server: requests to `/api` go to the in-process
 * Payload handler and segment uploads go straight to storage, unless the adapter sends them to a
 * Payload endpoint. `onSegmentRequest` is called for every segment send, before it goes out, and
 * `onStoragePut` for every segment that was accepted. Returns only once every request it sent has
 * settled, then restores `fetch`.
 */
export const withBrowserFetch = async <T>({
  failSegment,
  onSegmentRequest,
  onStoragePut,
  restClient,
  run,
}: {
  /**
   * Fails a segment upload with a network error, without sending it, when this returns `true`.
   * `index` counts segment uploads in the order the uploader sends them, from 0. The failure is
   * reported once the requests sent before it have settled, so they are stored either way.
   */
  failSegment?: (args: { index: number }) => boolean
  onSegmentRequest?: (url: string) => void
  onStoragePut?: (url: string) => void
  restClient: RESTClient
  run: () => Promise<T>
}): Promise<T> => {
  const originalFetch = globalThis.fetch
  const pending = new Set<Promise<Response>>()
  let segmentIndex = 0

  const send: typeof fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

    // The uploader sends each segment as a slice of the file; session requests send JSON.
    const isSegment = init.body instanceof Blob

    if (isSegment) {
      onSegmentRequest?.(url)
    }

    if (isSegment && failSegment?.({ index: segmentIndex++ })) {
      // `pending` holds only the requests sent before this one: it is added after `send` returns.
      await Promise.allSettled(pending)

      throw new TypeError('Failed to fetch')
    }

    let response: Response

    if (url.startsWith('/api/')) {
      const path = url.slice('/api'.length) as `/${string}`
      const { body, method = 'GET', signal } = init

      signal?.throwIfAborted()

      response = await (method === 'DELETE'
        ? restClient.DELETE(path)
        : method === 'GET'
          ? restClient.GET(path)
          : restClient.POST(path, { body: body ?? undefined }))
    } else {
      response = await originalFetch(input, init)
    }

    if (isSegment && response.ok) {
      onStoragePut?.(url)
    }

    return response
  }

  globalThis.fetch = (input, init) => {
    const request = send(input, init)

    pending.add(request)
    void request.then(
      () => pending.delete(request),
      () => pending.delete(request),
    )

    return request
  }

  try {
    return await run()
  } finally {
    // A failed upload rejects before its other segment requests settle, and one the server has
    // already received can still be stored. Wait for them so callers see the final state.
    await Promise.allSettled(pending)
    globalThis.fetch = originalFetch
  }
}

/** When the sweep runs the session's late staging cleanup, or `null` when none is scheduled. */
export const getStagingCleanupDueAt = async ({
  id,
  payload,
}: {
  id: number | string
  payload: Payload
}): Promise<null | string> => {
  const doc = await payload.db.findOne<{ stagingCleanupDueAt?: null | string }>({
    collection: uploadSessionsCollectionSlug,
    where: { id: { equals: id } },
  })

  return doc?.stagingCleanupDueAt ?? null
}

/** Makes the session's late staging cleanup due, so the next sweep runs it. */
export const makeStagingCleanupDue = ({ id, payload }: { id: number | string; payload: Payload }) =>
  payload.db.updateOne({
    id,
    collection: uploadSessionsCollectionSlug,
    data: { stagingCleanupDueAt: new Date(Date.now() - 1000).toISOString() },
  })
