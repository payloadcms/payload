import type { ClientUploadSession, Payload } from 'payload'

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { uploadSessionsCollectionSlug } from 'payload/internal'
import { expect } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { createUploadSessionHelpers } from '../__helpers/int/uploadSessions.js'
import { localizedMediaSlug } from './localizedMedia.js'

export async function checkLocalizedUploadSession({
  payload,
  restClient,
  segmentUploadStatus,
}: {
  payload: Payload
  restClient: RESTClient
  segmentUploadStatus: number
}) {
  const bytes = await readFile(path.resolve(import.meta.dirname, '../uploads/small.png'))
  const { completeStorage, createBody, uploadAllSegments } = createUploadSessionHelpers({
    collectionSlug: localizedMediaSlug,
    fileBytes: bytes,
    segmentUploadStatus,
  })
  const sessions = `/${uploadSessionsCollectionSlug}` as const
  const created = await restClient.POST(`${sessions}?locale=fr`, {
    body: JSON.stringify(createBody({ filename: 'session.png', mimeType: 'image/png' })),
  })
  expect(created.status).toBe(201)
  const session: ClientUploadSession = await created.json()
  expect(session.locale).toBe('fr')
  await uploadAllSegments({ restClient, session })
  const { file } = await completeStorage({ restClient, session })
  expect((await restClient.DELETE(`${sessions}/${session.id}?locale=en`)).status).toBe(200)

  const form = new FormData()
  form.set('_payload', '{}')
  form.set('file', JSON.stringify(file))
  expect((await restClient.POST(`/${localizedMediaSlug}?locale=en`, { body: form })).status).toBe(
    400,
  )
  const saved = await restClient.POST(`/${localizedMediaSlug}?locale=fr`, { body: form })
  expect(saved.status).toBe(201)
  const { doc } = await saved.json()
  await payload.db.updateOne({
    collection: uploadSessionsCollectionSlug,
    data: { fileReferencesValidUntil: new Date(Date.now() - 1000).toISOString() },
    where: { id: { equals: session.id } },
  })
  expect((await restClient.GET(`${sessions}?locale=en`)).status).toBe(200)
  const swept = await payload.db.findOne({
    collection: uploadSessionsCollectionSlug,
    where: { id: { equals: session.id } },
  })
  expect(swept).toMatchObject({ documentID: String(doc.id) })
  const download = await restClient.GET(`/${localizedMediaSlug}/file/${doc.filename}?locale=en`)
  expect(download.status).toBe(200)
  expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes)
  return swept
}
