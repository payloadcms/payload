/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import type { Payload } from 'payload'

import { readFile } from 'fs/promises'
import path from 'path'
import { createPayloadRequest } from 'payload'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports -- Internal core helper, not exported.
import { writeFileMetadata } from '../../packages/payload/src/uploads/metadata/writeFileMetadata.js'
import { test } from '../__helpers/int/vitest.js'
import { mediaSlug, usersSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const imagePath = path.resolve(dirname, './image.png')

test.suite('Uploads - _metadata field', { config: './config.ts' }, () => {
  test('should add _metadata to upload collections only', ({ payload }) => {
    const mediaField = payload.collections[mediaSlug].config.flattenedFields.find(
      (field) => field.name === '_metadata',
    )
    const userField = payload.collections[usersSlug].config.flattenedFields.find(
      (field) => field.name === '_metadata',
    )

    expect(mediaField?.type).toBe('json')
    expect(userField).toBeUndefined()
  })

  test('should save a new upload with _metadata set to null', async ({ payload }) => {
    const doc = await payload.create({
      collection: mediaSlug,
      data: {},
      filePath: imagePath,
      overrideAccess: true,
    })
    const found = await payload.findByID({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
    })

    expect(doc._metadata).toBeNull()
    expect(found._metadata).toBeNull()
  })

  const createWithMetadata = async ({ payload }: { payload: Payload }) => {
    const doc = await payload.create({
      collection: mediaSlug,
      data: { alt: 'first' },
      filePath: imagePath,
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload })

    await writeFileMetadata({
      id: doc.id,
      collection: payload.collections[mediaSlug].config,
      req,
      value: { cameraMake: 'Canon', iso: 200 },
    })

    return doc
  }

  test('should write _metadata and keep updatedAt', async ({ payload }) => {
    const doc = await createWithMetadata({ payload })
    const saved = await payload.findByID({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
    })

    expect(saved._metadata).toEqual({ cameraMake: 'Canon', iso: 200 })
    expect(saved.updatedAt).toBe(doc.updatedAt)
    expect(saved.alt).toBe('first')
    expect(saved.filename).toBe(doc.filename)
  })

  test('should return _metadata through REST and GraphQL, and with select', async ({
    payload,
    restClient,
  }) => {
    const doc = await createWithMetadata({ payload })

    const rest = await restClient.GET(`/${mediaSlug}/${doc.id}`)
    expect((await rest.json())._metadata).toEqual({ cameraMake: 'Canon', iso: 200 })

    const graphql = await restClient.GRAPHQL_POST({
      body: JSON.stringify({ query: `{ Media(id: ${JSON.stringify(doc.id)}) { _metadata } }` }),
    })
    expect((await graphql.json()).data.Media._metadata).toEqual({ cameraMake: 'Canon', iso: 200 })

    const selected = await payload.findByID({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
      select: { _metadata: true },
    })
    expect(selected._metadata).toEqual({ cameraMake: 'Canon', iso: 200 })
    expect(selected.alt).toBeUndefined()
  })

  test('should query _metadata with nested equality and exists', async ({ payload }) => {
    const withMetadata = await createWithMetadata({ payload })
    const without = await payload.create({
      collection: mediaSlug,
      data: {},
      filePath: imagePath,
      overrideAccess: true,
    })

    const byMake = await payload.find({
      collection: mediaSlug,
      overrideAccess: true,
      where: { '_metadata.cameraMake': { equals: 'Canon' } },
    })
    const withAny = await payload.find({
      collection: mediaSlug,
      overrideAccess: true,
      where: { _metadata: { exists: true } },
    })

    expect(byMake.docs.map(({ id }) => id)).toEqual([withMetadata.id])
    expect(withAny.docs.map(({ id }) => id)).toContain(withMetadata.id)
    expect(withAny.docs.map(({ id }) => id)).not.toContain(without.id)
  })

  test('should return the same _metadata in every locale', async ({ payload }) => {
    const doc = await createWithMetadata({ payload })

    for (const locale of ['en', 'es', 'fr'] as const) {
      expect(
        (
          await payload.findByID({
            id: doc.id,
            collection: mediaSlug,
            locale,
            overrideAccess: true,
          })
        )._metadata,
      ).toEqual({ cameraMake: 'Canon', iso: 200 })
    }
  })

  const expected = { cameraMake: 'Canon', iso: 200 }

  test('should clear _metadata when a new file replaces the old one', async ({ payload }) => {
    const doc = await createWithMetadata({ payload })

    const updated = await payload.update({
      id: doc.id,
      collection: mediaSlug,
      data: {},
      filePath: path.resolve(dirname, './small.png'),
      overrideAccess: true,
    })

    expect(updated._metadata).toBeNull()
  })

  test('should keep _metadata when the file stays the same', async ({ payload }) => {
    const doc = await createWithMetadata({ payload })

    await payload.update({
      id: doc.id,
      collection: mediaSlug,
      data: { alt: 'edited' },
      overrideAccess: true,
    })
    await payload.update({
      id: doc.id,
      collection: mediaSlug,
      data: { focalX: 10, focalY: 20 },
      overrideAccess: true,
    })
    await payload.update({
      id: doc.id,
      collection: mediaSlug,
      data: { _transforms: { crop: { height: 10, width: 10, x: 0, y: 0 } } },
      overrideAccess: true,
    })
    await payload.renameFile({
      id: doc.id,
      collection: mediaSlug,
      filename: 'renamed.png',
      overrideAccess: true,
    })

    expect(
      (await payload.findByID({ id: doc.id, collection: mediaSlug, overrideAccess: true }))
        ._metadata,
    ).toEqual(expected)
  })

  test('should copy _metadata on duplicate', async ({ payload }) => {
    const doc = await createWithMetadata({ payload })

    const copy = await payload.duplicate({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
    })

    expect(copy._metadata).toEqual(expected)
  })

  const forged = { cameraMake: 'Forged' }

  test('should keep _metadata when a client sends the whole document back', async ({
    payload,
    restClient,
  }) => {
    const doc = await createWithMetadata({ payload })
    const read = await (await restClient.GET(`/${mediaSlug}/${doc.id}`)).json()

    const response = await restClient.PATCH(`/${mediaSlug}/${doc.id}`, {
      body: JSON.stringify({ ...read, alt: 'second' }),
    })

    expect(response.status).toBe(200)
    const saved = await payload.findByID({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
    })
    expect(saved.alt).toBe('second')
    expect(saved._metadata).toEqual(expected)
  })

  test('should ignore _metadata from REST, GraphQL and the Local API', async ({
    payload,
    restClient,
  }) => {
    const doc = await createWithMetadata({ payload })

    const restResponse = await restClient.PATCH(`/${mediaSlug}/${doc.id}`, {
      body: JSON.stringify({ _metadata: forged, alt: 'rest' }),
    })
    const restBody = await restResponse.json()
    expect(restResponse.status).toBe(200)
    expect(restBody.doc.alt).toBe('rest')
    const graphql = await (
      await restClient.GRAPHQL_POST({
        body: JSON.stringify({
          query: `mutation { updateMedia(id: ${JSON.stringify(doc.id)}, data: { alt: "graphql", _metadata: { cameraMake: "Forged" } }) { id alt _metadata } }`,
        }),
      })
    ).json()
    // GraphQL accepts the input and ignores it: the update succeeds and the stored value stays.
    expect(graphql.errors).toBeUndefined()
    expect(graphql.data.updateMedia.alt).toBe('graphql')
    expect(graphql.data.updateMedia._metadata).toEqual(expected)
    await payload.update({
      id: doc.id,
      collection: mediaSlug,
      data: { _metadata: forged, alt: 'local' },
      overrideAccess: true,
    })
    await payload.update({
      collection: mediaSlug,
      data: { _metadata: forged },
      overrideAccess: true,
      where: { id: { equals: doc.id } },
    })

    const saved = await payload.findByID({
      id: doc.id,
      collection: mediaSlug,
      overrideAccess: true,
    })
    expect(saved.alt).toBe('local')
    expect(saved._metadata).toEqual(expected)
  })

  test('should ignore _metadata on create, also in form data', async ({ payload, restClient }) => {
    const fromLocal = await payload.create({
      collection: mediaSlug,
      data: { _metadata: forged },
      filePath: imagePath,
      overrideAccess: true,
    })

    const formData = new FormData()
    formData.append(
      'file',
      new Blob([await readFile(imagePath)], { type: 'image/png' }),
      'image.png',
    )
    formData.append('_payload', JSON.stringify({ _metadata: forged }))
    const fromForm = await (await restClient.POST(`/${mediaSlug}`, { body: formData })).json()

    // A create without a file skips generateFileData's `_metadata: null`, so only the operation
    // drops the input here.
    const withoutFile = await payload.create({
      collection: 'optional-file',
      data: { _metadata: forged },
      overrideAccess: true,
    })

    // SQL adapters return null for a missing value, MongoDB returns undefined.
    expect(withoutFile._metadata ?? null).toBeNull()
    expect(fromLocal._metadata).toBeNull()
    expect(fromForm.doc._metadata).toBeNull()
  })
})
