import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

// D1 allows at most 100 bound parameters per query. One more document than that is enough to hit it
// wherever Payload binds one parameter per ID or value.
const overLimit = 101

test.suite(
  'database - d1 bound parameters limit',
  { config: './config.ts', db: (adapter) => adapter === 'd1' },
  () => {
    const wideRow = {
      ...Object.fromEntries(Array.from({ length: 92 }, (_, i) => [`field${i}`, `value-${i}`])),
      active: true,
      field0: "What's new? 🦊",
      field1: null,
      metadata: { nested: ['a', 'b'] },
      score: 2.5,
    }

    test('should save a wide row with an array through an upsert', async ({ payload }) => {
      const { id } = await payload.create({
        collection: 'wide-row',
        data: { field1: 'clear me' },
        overrideAccess: true,
      })
      const data = { ...wideRow, items: [{ label: 'item' }] }
      const updated = await payload.update({
        id,
        collection: 'wide-row',
        data,
        overrideAccess: true,
      })

      expect(updated).toMatchObject(data)
      expect(
        await payload.findByID({ id, collection: 'wide-row', overrideAccess: true }),
      ).toMatchObject(data)
    })

    test('should append many relationships to a wide row without duplicating existing ones', async ({
      payload,
    }) => {
      // Each duplicate check binds the parent, path and related ID.
      const related = await Promise.all(
        Array.from({ length: 35 }, () =>
          payload.create({ collection: 'simple', data: {}, overrideAccess: true }),
        ),
      )
      const ids = related.map(({ id }) => id)
      const existing = ids.pop()!
      const { id } = await payload.create({
        collection: 'wide-row',
        data: { related: [existing] },
        overrideAccess: true,
      })

      await payload.db.updateOne({
        id,
        collection: 'wide-row',
        data: { ...wideRow, related: { $push: [...ids, existing] } },
      })

      const saved = await payload.findByID({
        id,
        collection: 'wide-row',
        depth: 0,
        overrideAccess: true,
      })
      expect(saved).toMatchObject(wideRow)
      expect(saved.related).toEqual([existing, ...ids])
    })

    test('should count predicate parameters when updating a wide row', async ({ payload }) => {
      const { id } = await payload.create({
        collection: 'wide-row',
        data: {
          field0: 'before',
          field1: 'clear me',
          field2: 'old',
          field3: 'more',
          field4: 'extra',
          score: 10,
        },
        overrideAccess: true,
      })
      // Even without an upsert, the SET and WHERE parameters together exceed 100.
      const where = {
        id: { equals: id },
        field0: { equals: 'before' },
        field1: { equals: 'clear me' },
        field2: { equals: 'old' },
        field3: { equals: 'more' },
        field4: { equals: 'extra' },
        score: { equals: 10 },
      }
      const updated = await payload.db.updateOne({
        collection: 'wide-row',
        data: { ...wideRow },
        where,
      })

      expect(updated).toMatchObject(wideRow)
      // A stale predicate must still prevent the whole write.
      const stale = await payload.db.updateOne({
        collection: 'wide-row',
        data: { ...wideRow, field0: 'stale write' },
        options: { atomic: true },
        where,
      })
      expect(stale).toBeNull()
      expect(
        await payload.findByID({ id, collection: 'wide-row', overrideAccess: true }),
      ).toMatchObject(wideRow)
    })

    test('should query `in` and `not_in` lists longer than the limit', async ({ payload }) => {
      const docs = await Promise.all(
        Array.from({ length: overLimit }, (_, i) =>
          payload.create({
            collection: 'simple',
            data: { text: `text-${i}` },
            overrideAccess: true,
          }),
        ),
      )
      const texts = docs.map((doc) => doc.text!)

      const inResult = await payload.find({
        collection: 'simple',
        overrideAccess: true,
        pagination: false,
        where: { text: { in: texts } },
      })

      expect(inResult.totalDocs).toBe(overLimit)

      const notInResult = await payload.find({
        collection: 'simple',
        overrideAccess: true,
        pagination: false,
        where: { text: { not_in: texts.slice(1) } },
      })

      expect(notInResult.docs.map((doc) => doc.id)).toEqual([docs[0]!.id])
    })

    test('should bulk update and delete documents while checking their locks', async ({
      payload,
    }) => {
      // `payload-locked-documents.document` relates to every collection, so the lock check binds each
      // ID once per collection.
      const docs = await Promise.all(
        Array.from({ length: overLimit }, () =>
          payload.create({ collection: 'simple', data: {}, overrideAccess: true }),
        ),
      )
      const ids = docs.map((doc) => doc.id)

      const updated = await payload.update({
        collection: 'simple',
        data: { text: 'updated' },
        overrideAccess: true,
        overrideLock: false,
        where: { id: { in: ids } },
      })

      expect(updated.errors).toEqual([])
      expect(updated.docs).toHaveLength(overLimit)

      const deleted = await payload.delete({
        collection: 'simple',
        overrideAccess: true,
        overrideLock: false,
        where: { id: { in: ids } },
      })

      expect(deleted.errors).toEqual([])
      expect(deleted.docs).toHaveLength(overLimit)
    })

    test('should find and delete documents matched through a joined table', async ({ payload }) => {
      // Querying a localized field joins the locales table, so Payload first selects the matching
      // IDs and then fetches or deletes the documents by those IDs.
      await Promise.all(
        Array.from({ length: overLimit }, () =>
          payload.create({
            collection: 'simple-localized',
            data: { text: 'joined' },
            locale: 'en',
            overrideAccess: true,
          }),
        ),
      )

      const found = await payload.find({
        collection: 'simple-localized',
        locale: 'en',
        overrideAccess: true,
        pagination: false,
        where: { text: { equals: 'joined' } },
      })

      expect(found.totalDocs).toBe(overLimit)

      await payload.db.deleteMany({
        collection: 'simple-localized',
        req: await createPayloadRequest({ locale: 'en', payload }),
        where: { text: { equals: 'joined' } },
      })

      const { totalDocs } = await payload.count({
        collection: 'simple-localized',
        overrideAccess: true,
      })

      expect(totalDocs).toBe(0)
    })
  },
)
