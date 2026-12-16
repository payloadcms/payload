import type { SQLiteAdapterArgs } from '@payloadcms/db-d1-sqlite'
import type { Payload } from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

import { describe } from '../__helpers/int/vitest.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

let payload: Payload

describe(
  'database - sqlite bound parameters limit',
  { db: (type) => type.startsWith('sqlite') },
  () => {
    beforeAll(async () => {
      ;({ payload } = await initPayloadInt(dirname))
    })

    afterAll(async () => {
      await payload.destroy()
    })

    it('should not use bound parameters for where querying on ID with IN if limitedBoundParameters: true', async () => {
      const defaultExecute = payload.db.drizzle.$client.execute.bind(payload.db.drizzle.$client)

      // Limit bounds parameters length
      payload.db.drizzle.$client.execute = async function execute(...args) {
        const res = await defaultExecute(...args)
        const [{ args: boundParameters }] = args as [{ args: any[] }]

        if (boundParameters.length > 100) {
          throw new Error('Exceeded limit of bound parameters!')
        }
        return res
      }

      payload.db.limitedBoundParameters = false

      const IN = Array.from({ length: 300 }, (_, i) => i)

      // Should fail here because too the length exceeds the limit
      await expect(
        payload.find({
          collection: 'simple',
          pagination: false,
          where: { id: { in: IN } },
        }),
      ).rejects.toBeTruthy()

      // Should fail here because too the length exceeds the limit
      await expect(
        payload.find({
          collection: 'simple',
          pagination: false,
          where: { id: { not_in: IN } },
        }),
      ).rejects.toBeTruthy()

      payload.db.limitedBoundParameters = true

      // Should not fail because limitedBoundParameters: true
      await expect(
        payload.find({
          collection: 'simple',
          pagination: false,
          where: { id: { in: IN } },
        }),
      ).resolves.toBeTruthy()

      // Should not fail because limitedBoundParameters: true
      await expect(
        payload.find({
          collection: 'simple',
          pagination: false,
          where: { id: { not_in: IN } },
        }),
      ).resolves.toBeTruthy()

      // Verify that "in" still works properly

      const docs = await Promise.all(
        Array.from({ length: 300 }, () => payload.create({ collection: 'simple', data: {} })),
      )

      const res = await payload.find({
        collection: 'simple',
        pagination: false,
        where: { id: { in: docs.map((e) => e.id) } },
      })

      expect(res.totalDocs).toBe(300)
      for (const docInRes of res.docs) {
        expect(docs.some((doc) => doc.id === docInRes.id)).toBeTruthy()
      }
    })

    it('should size batch inserts by the widest row when limitedBoundParameters: true', async () => {
      // Repro for https://github.com/payloadcms/payload/issues/16964
      const originalExecute = payload.db.drizzle.$client.execute.bind(payload.db.drizzle.$client)

      payload.db.drizzle.$client.execute = async function execute(...args) {
        const [{ args: boundParameters }] = args as [{ args: any[] }]

        if (Array.isArray(boundParameters) && boundParameters.length > 100) {
          throw new Error('Exceeded limit of bound parameters!')
        }

        return await originalExecute(...args)
      }

      payload.db.limitedBoundParameters = true

      const items = Array.from({ length: 20 }, (_, i) =>
        i === 0
          ? { text1: 'only-first' }
          : Object.fromEntries(Array.from({ length: 8 }, (_, j) => [`text${j + 1}`, `r${i}-${j}`])),
      )

      let created: Awaited<ReturnType<typeof payload.create>> | undefined

      await expect(
        (async () => {
          created = await payload.create({
            collection: 'draft-with-array',
            data: { items },
          })
        })(),
      ).resolves.toBeUndefined()

      payload.db.drizzle.$client.execute = originalExecute

      expect(created!.items).toHaveLength(20)
      expect(created!.items[0].text1).toBe('only-first')
      expect(created!.items[19].text8).toBe('r19-7')

      await payload.delete({ collection: 'draft-with-array', id: created!.id })
    })

    it('should count omitted columns with defaults toward the bound parameters limit when batch inserting', async () => {
      // Drizzle binds a default for every omitted column that has one, so sizing batches by row keys undercounts
      const parent = await payload.create({ collection: 'draft-with-array', data: {} })

      const originalExecute = payload.db.drizzle.$client.execute.bind(payload.db.drizzle.$client)

      payload.db.drizzle.$client.execute = async function execute(...args) {
        const [{ args: boundParameters }] = args as [{ args: any[] }]

        if (Array.isArray(boundParameters) && boundParameters.length > 100) {
          throw new Error('Exceeded limit of bound parameters!')
        }

        return await originalExecute(...args)
      }

      payload.db.limitedBoundParameters = true

      const values = Array.from({ length: 30 }, (_, i) => ({
        id: `row-${i}`,
        _order: i + 1,
        _parentID: parent.id,
      }))

      let inserted: Record<string, unknown>[] | undefined

      try {
        inserted = await payload.db.insert({
          db: payload.db.drizzle,
          tableName: 'draft_with_array_items_with_defaults',
          values,
        })
      } finally {
        payload.db.drizzle.$client.execute = originalExecute
      }

      expect(inserted).toHaveLength(30)
      expect(inserted?.[29]?.text8).toBe('default8')

      await payload.delete({ collection: 'draft-with-array', id: parent.id })
    })

    it('should avoid ambiguous column name errors when limitedBoundParameters: true and multiple joins are present', async () => {
      payload.db.limitedBoundParameters = true

      const simpleLocalizedDoc = await payload.create({
        collection: 'simple-localized',
        data: {
          text: 'Test',
        },
        locale: 'en',
      })

      const res = await payload.find({
        collection: 'simple-localized',
        pagination: false,
        where: {
          text: {
            equals: 'Test',
          },
          id: {
            in: [simpleLocalizedDoc.id],
          },
        },
        locale: 'en',
      })

      expect(res.totalDocs).toBe(1)
      expect(res.docs[0].id).toBe(simpleLocalizedDoc.id)
      expect(res.docs[0].text).toBe('Test')
    })
  },
)

describe('database - D1 bound parameters limit', { db: (type) => type === 'd1' }, () => {
  let dispose: (() => Promise<void>) | undefined

  beforeAll(async () => {
    const { getPlatformProxy } = await import('wrangler')
    const proxy = await getPlatformProxy<{ D1: SQLiteAdapterArgs['binding'] }>({
      configPath: path.join(dirname, 'wrangler.d1.jsonc'),
      persist: false,
    })
    dispose = proxy.dispose
    vi.stubGlobal('d1', proxy.env.D1)
    // This binding is already empty and D1 has no libSQL execute method for dropDatabase.
    vi.stubEnv('PAYLOAD_DROP_DATABASE', 'false')
    ;({ payload } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload?.destroy()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await dispose?.()
  })

  const wideRow = {
    ...Object.fromEntries(Array.from({ length: 92 }, (_, i) => [`field${i}`, `value-${i}`])),
    active: true,
    field0: "What's new? 🦊",
    field1: null,
    metadata: { nested: ['a', 'b'] },
    score: 2.5,
  }

  it('should save a wide row with an array through an upsert', async () => {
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

  it('should append many relationships to a wide row without duplicating existing ones', async () => {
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

  it('should count predicate parameters when updating a wide row', async () => {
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
})
