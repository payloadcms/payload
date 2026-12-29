import type { Payload, Where } from 'payload'

import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { Types } from 'mongoose'
import { randomUUID } from 'node:crypto'
import { buildConfig, getPayload } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { testEmailAdapter } from '../testEmailAdapter.js'
import {
  nestedUUIDDocsSlug,
  numberIDDocsSlug,
  textIDDocsSlug,
  uuidDocsSlug,
  uuidRefsSlug,
} from './shared.js'

const uuidV7Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const createUUIDDoc = async (payload: Payload, title = 'uuid-doc') => {
  const doc = await payload.create({
    collection: uuidDocsSlug,
    data: { title },
    overrideAccess: true,
  })

  return { ...doc, id: String(doc.id) }
}

const createRefDoc = (
  payload: Payload,
  data: {
    nestedRef?: number | string
    polyRef?: { relationTo: string; value: string }[]
    ref?: string
    title: string
  },
) =>
  payload.create({
    collection: uuidRefsSlug,
    data,
    overrideAccess: true,
  })

const findRefTitles = async (payload: Payload, where: Where) => {
  const { docs } = await payload.find({
    collection: uuidRefsSlug,
    overrideAccess: true,
    sort: 'title',
    where,
  })

  return docs.map((doc) => doc.title)
}

const countUUIDDocs = async (payload: Payload, where: Where) => {
  const { totalDocs } = await payload.count({
    collection: uuidDocsSlug,
    overrideAccess: true,
    where,
  })

  return totalDocs
}

const seedRefs = async (payload: Payload) => {
  const first = await createUUIDDoc(payload, 'first')
  const second = await createUUIDDoc(payload, 'second')

  await createRefDoc(payload, { ref: first.id, title: 'a-first' })
  await createRefDoc(payload, { ref: second.id, title: 'b-second' })
  await createRefDoc(payload, { title: 'c-empty' })

  return { first, second }
}

const withAdapterIDType = async ({
  idType,
  payload,
  run,
}: {
  idType: 'number' | 'objectId' | 'text'
  payload: Payload
  run: (instance: Payload) => Promise<void>
}) => {
  const instance = await getPayload({
    config: buildConfig({
      collections: [
        {
          slug: `adapter-${idType}-docs`,
          fields: [
            { name: 'title', type: 'text' },
            { name: 'ref', type: 'relationship', relationTo: `adapter-${idType}-docs` },
          ],
          versions: false,
        },
      ],
      db: mongooseAdapter({
        allowIDOnCreate: true,
        idType,
        url: payload.db.url,
      }),
      email: testEmailAdapter,
      secret: 'SECRET',
      telemetry: false,
      typescript: { autoGenerate: false },
    }),
    key: `adapter-${idType}-${randomUUID()}`,
  })

  try {
    await run(instance)
  } finally {
    await instance.destroy()
  }
}

test.suite('custom uuid id', { config: './config.ts' }, () => {
  test('should generate a UUID v7 id and find the document by it', async ({ payload }) => {
    const doc = await createUUIDDoc(payload)

    expect(doc.id).toMatch(uuidV7Pattern)

    const found = await payload.findByID({
      id: doc.id,
      collection: uuidDocsSlug,
      overrideAccess: true,
    })

    expect(found.id).toBe(doc.id)
    expect(found.title).toBe('uuid-doc')
  })

  test.options(
    'should store a custom uuid id as a binary UUID',
    { db: 'mongo' },
    async ({ payload }) => {
      const doc = await createUUIDDoc(payload)

      const raw = await payload.db.collections[uuidDocsSlug]!.findOne({
        _id: new Types.UUID(doc.id),
      }).lean()

      expect(raw).toBeTruthy()
      expect(raw?._id).toBeInstanceOf(Types.UUID)
      expect(String(raw?._id)).toBe(doc.id)
    },
  )

  test('should store ordinary and localized uuid fields', async ({ payload }) => {
    const externalID = randomUUID()
    const localizedExternalID = randomUUID()

    const doc = await payload.create({
      collection: uuidDocsSlug,
      data: { externalID, localizedExternalID, title: 'with-fields' },
      locale: 'es',
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: uuidDocsSlug,
      locale: 'es',
      overrideAccess: true,
      where: { externalID: { equals: externalID } },
    })

    expect(docs).toHaveLength(1)
    expect(docs[0]!.id).toBe(doc.id)
    expect(docs[0]!.externalID).toBe(externalID)
    expect(docs[0]!.localizedExternalID).toBe(localizedExternalID)
  })

  test('should relate to a collection whose uuid id is inside a row', async ({ payload }) => {
    const target = await payload.create({
      collection: nestedUUIDDocsSlug,
      data: { title: 'nested' },
      overrideAccess: true,
    })

    expect(target.id).toMatch(uuidV7Pattern)

    const ref = await createRefDoc(payload, { nestedRef: target.id, title: 'nested-ref' })

    const found = await payload.findByID({
      id: ref.id,
      collection: uuidRefsSlug,
      depth: 0,
      overrideAccess: true,
    })

    expect(found.nestedRef).toBe(target.id)
    expect(await findRefTitles(payload, { nestedRef: { equals: target.id } })).toEqual([
      'nested-ref',
    ])
  })

  test('should find a custom text id on a collection with a group named version', async ({
    payload,
  }) => {
    await payload.create({
      collection: textIDDocsSlug,
      data: { id: 'article-1', version: { label: 'one' } },
      overrideAccess: true,
    })

    const found = await payload.findByID({
      id: 'article-1',
      collection: textIDDocsSlug,
      overrideAccess: true,
    })

    expect(found.id).toBe('article-1')
  })

  test.options('should store a numeric custom id of 0', { db: 'mongo' }, async ({ payload }) => {
    await payload.create({
      collection: numberIDDocsSlug,
      data: { id: 0 },
      overrideAccess: true,
    })

    const raw = await payload.db.collections[numberIDDocsSlug]!.findOne({ _id: 0 }).lean()

    expect(raw?._id).toBe(0)
  })

  test('should find versions of a document with a custom uuid id', async ({ payload }) => {
    const doc = await createUUIDDoc(payload)

    const { docs } = await payload.findVersions({
      collection: uuidDocsSlug,
      overrideAccess: true,
      where: { parent: { equals: doc.id } },
    })

    expect(docs).toHaveLength(1)

    const version = await payload.findVersionByID({
      id: String(docs[0]!.id),
      collection: uuidDocsSlug,
      overrideAccess: true,
    })

    expect(version.id).toBe(docs[0]!.id)
  })

  test('should filter through a join on a custom uuid id', async ({ payload }) => {
    const parent = await createUUIDDoc(payload, 'parent')
    await createUUIDDoc(payload, 'childless')
    const child = await payload.create({
      collection: nestedUUIDDocsSlug,
      data: { parentDoc: parent.id },
      overrideAccess: true,
    })

    expect(await countUUIDDocs(payload, { 'children.id': { equals: child.id } })).toBe(1)
    expect(await countUUIDDocs(payload, { 'children.id': { equals: 'not-a-uuid' } })).toBe(0)
  })

  test('should keep malformed uuid id filters restrictive', async ({ payload }) => {
    const doc = await createUUIDDoc(payload)
    await createUUIDDoc(payload, 'other')

    expect(await countUUIDDocs(payload, { id: { equals: 'not-a-uuid' } })).toBe(0)
    expect(await countUUIDDocs(payload, { id: { contains: doc.id.slice(0, 8) } })).toBe(0)
    expect(await countUUIDDocs(payload, { id: { like: doc.id.slice(0, 8) } })).toBe(0)
    expect(await countUUIDDocs(payload, { id: { like: doc.id } })).toBe(1)
    expect(await countUUIDDocs(payload, { id: { not_equals: 'not-a-uuid' } })).toBe(2)
    expect(await countUUIDDocs(payload, { id: { in: [doc.id, 'not-a-uuid'] } })).toBe(1)
    expect(await countUUIDDocs(payload, { id: { not_in: [doc.id, 'not-a-uuid'] } })).toBe(1)
  })

  test('should not treat malformed uuid relationship filters as null', async ({ payload }) => {
    const { first } = await seedRefs(payload)

    expect(await findRefTitles(payload, { ref: { equals: 'not-a-uuid' } })).toEqual([])
    expect(await findRefTitles(payload, { ref: { contains: 'not-a-uuid' } })).toEqual([])
    expect(await findRefTitles(payload, { ref: { like: 'not-a-uuid' } })).toEqual([])
    expect(await findRefTitles(payload, { ref: { equals: null } })).toEqual(['c-empty'])
    expect(await findRefTitles(payload, { ref: { in: [first.id, 'not-a-uuid'] } })).toEqual([
      'a-first',
    ])
    expect(await findRefTitles(payload, { ref: { in: ['not-a-uuid'] } })).toEqual([])
    expect(await findRefTitles(payload, { ref: { not_in: [first.id, 'not-a-uuid'] } })).toEqual([
      'b-second',
      'c-empty',
    ])
    expect(await findRefTitles(payload, { ref: { not_equals: 'not-a-uuid' } })).toEqual([
      'a-first',
      'b-second',
      'c-empty',
    ])
  })

  test('should filter polymorphic relationships by custom uuid ids', async ({ payload }) => {
    const doc = await createUUIDDoc(payload)
    const sharedID = randomUUID()

    await createUUIDDoc(payload, 'unrelated')
    await payload.create({
      collection: textIDDocsSlug,
      data: { id: sharedID },
      overrideAccess: true,
    })

    await createRefDoc(payload, {
      polyRef: [{ relationTo: uuidDocsSlug, value: doc.id }],
      title: 'a-uuid',
    })
    await createRefDoc(payload, {
      polyRef: [
        { relationTo: uuidDocsSlug, value: doc.id },
        { relationTo: textIDDocsSlug, value: sharedID },
      ],
      title: 'b-both',
    })
    await createRefDoc(payload, {
      polyRef: [{ relationTo: textIDDocsSlug, value: sharedID }],
      title: 'c-text',
    })

    expect(await findRefTitles(payload, { 'polyRef.value': { equals: doc.id } })).toEqual([
      'a-uuid',
      'b-both',
    ])
    expect(await findRefTitles(payload, { 'polyRef.value': { in: [doc.id] } })).toEqual([
      'a-uuid',
      'b-both',
    ])
    expect(await findRefTitles(payload, { 'polyRef.value': { not_in: [doc.id] } })).toEqual([
      'c-text',
    ])
    expect(await findRefTitles(payload, { 'polyRef.value': { equals: sharedID } })).toEqual([
      'b-both',
      'c-text',
    ])
    expect(await findRefTitles(payload, { 'polyRef.value': { all: [doc.id, sharedID] } })).toEqual([
      'b-both',
    ])
    expect(
      await findRefTitles(payload, {
        polyRef: { equals: { relationTo: uuidDocsSlug, value: doc.id } },
      }),
    ).toEqual(['a-uuid', 'b-both'])
  })

  test.options(
    "should generate IDs when the adapter idType is explicitly 'objectId'",
    { db: (adapter) => adapter === 'mongodb' },
    async ({ payload }) => {
      await withAdapterIDType({
        idType: 'objectId',
        payload,
        run: async (instance) => {
          const doc = await instance.create({
            collection: 'adapter-objectId-docs',
            data: { title: 'generated' },
            overrideAccess: true,
          })

          expect(Types.ObjectId.isValid(String(doc.id))).toBe(true)
        },
      })
    },
  )

  for (const { id, idType } of [
    { id: 'article-1', idType: 'text' },
    { id: 42, idType: 'number' },
  ] as const) {
    test.options(
      `should find documents when the adapter idType is '${idType}'`,
      { db: (adapter) => adapter === 'mongodb' },
      async ({ payload }) => {
        await withAdapterIDType({
          idType,
          payload,
          run: async (instance) => {
            const collection = `adapter-${idType}-docs`

            await instance.create({
              collection,
              data: { id, title: 'target' },
              overrideAccess: true,
            })
            await instance.create({
              collection,
              data: { id: typeof id === 'number' ? id + 1 : `${id}-ref`, ref: id, title: 'ref' },
              overrideAccess: true,
            })

            const found = await instance.findByID({ id, collection, overrideAccess: true })
            expect(found.id).toBe(id)

            const { docs } = await instance.find({
              collection,
              overrideAccess: true,
              where: { ref: { in: [String(id)] } },
            })
            expect(docs.map((doc) => doc.title)).toEqual(['ref'])
          },
        })
      },
    )
  }
})
