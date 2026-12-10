/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import type { Payload } from 'payload'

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

  const createWithMetadata = async ({
    payload,
    value = { cameraMake: 'Canon', iso: 200 },
  }: {
    payload: Payload
    value?: Record<string, unknown>
  }) => {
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
      value,
    })

    return doc
  }

  test('should write _metadata without hooks or a new updatedAt', async ({ payload }) => {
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
})
