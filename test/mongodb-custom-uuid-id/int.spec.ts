import { Types } from 'mongoose'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { uuidDocsSlug } from './shared.js'

const uuidV7Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

test.suite('mongodb custom uuid id', { config: './config.ts', db: 'mongo' }, () => {
  const createdIDs: string[] = []

  test.afterEach(async ({ payload }) => {
    for (const id of createdIDs) {
      await payload.delete({ id, collection: uuidDocsSlug, overrideAccess: true })
    }
    createdIDs.length = 0
  })

  test('should store a custom uuid id as a binary UUID v7 and find it by string id', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: uuidDocsSlug,
      data: {
        title: 'uuid-doc',
      },
      overrideAccess: true,
    })

    createdIDs.push(doc.id)

    expect(doc.id).toMatch(uuidV7Pattern)

    const raw = await payload.db.collections[uuidDocsSlug]!.findOne({
      _id: new Types.UUID(doc.id),
    }).lean()

    expect(raw).toBeTruthy()
    expect(raw?._id).toBeInstanceOf(Types.UUID)
    expect(String(raw?._id)).toBe(doc.id)

    const found = await payload.findByID({
      id: doc.id,
      collection: uuidDocsSlug,
      overrideAccess: true,
    })

    expect(found.id).toBe(doc.id)
    expect(found.title).toBe('uuid-doc')
  })
})
