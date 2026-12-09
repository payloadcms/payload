import type { DrizzleAdapter } from '@payloadcms/drizzle'

import { and, eq, ne } from '@payloadcms/db-postgres/drizzle'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  rowIDStorageGlobalSlug,
  rowIDStorageSlug,
  versionedRowIDStorageGlobalSlug,
  versionedRowIDStorageSlug,
} from './shared.js'

test.suite(
  'SQL row ID storage',
  {
    config: './config.ts',
    db: (adapter) =>
      adapter.startsWith('postgres') ||
      adapter.startsWith('sqlite') ||
      adapter.startsWith('vercel-postgres') ||
      adapter === 'supabase' ||
      adapter === 'd1',
  },
  () => {
    for (const slug of [
      rowIDStorageSlug,
      versionedRowIDStorageSlug,
      rowIDStorageGlobalSlug,
      versionedRowIDStorageGlobalSlug,
    ]) {
      test(`should separate public and storage IDs in ${slug}`, async ({ payload }) => {
        const adapter = payload.db as unknown as DrizzleAdapter
        const tableName = slug.replaceAll('-', '_')
        const storageType =
          adapter.idType === 'uuid' || adapter.idType === 'uuidv7'
            ? 'uuid'
            : adapter.name === 'postgres'
              ? 'serial'
              : 'integer'

        for (const name of [`${tableName}_items`, `${tableName}_blocks_content`]) {
          const columns = adapter.rawTables[name].columns

          expect(columns.id).toMatchObject({ type: storageType, primaryKey: true })
          expect(columns._uuid).toMatchObject({ type: 'varchar' })
        }
      })
    }

    test('should return a zero public row ID when reading through Payload', async ({ payload }) => {
      const created = await payload.create({
        collection: rowIDStorageSlug,
        overrideAccess: true,
        data: { numericItems: [{ id: 0, label: 'Zero' }] },
      })
      const found = await payload.findByID({
        collection: rowIDStorageSlug,
        overrideAccess: true,
        id: created.id,
      })

      expect(found.numericItems).toEqual([{ id: 0, label: 'Zero' }])
    })

    test('keeps the parent_uuid field index alongside the unique array row ID index', async ({
      payload,
    }) => {
      const collection = rowIDStorageSlug
      const indexedItems = [
        { id: '507f1f77bcf86cd799439011', parent_uuid: 'first' },
        { id: '507f1f77bcf86cd799439012', parent_uuid: 'second' },
      ]
      const document = await payload.create({
        collection,
        data: { indexedItems },
        overrideAccess: true,
      })
      await expect(
        payload.db.updateOne({
          collection,
          id: document.id,
          data: { indexedItems: { $push: { ...indexedItems[0], parent_uuid: 'duplicate' } } },
        }),
      ).rejects.toMatchObject({
        name: 'ValidationError',
        data: { errors: [{ message: 'Value must be unique' }] },
      })
      const found = await payload.find({
        collection,
        overrideAccess: true,
        where: { 'indexedItems.parent_uuid': { equals: 'second' } },
      })
      expect(found.docs).toMatchObject([{ id: document.id, indexedItems }])

      const { generateDrizzleJson } = await payload.db.requireDrizzleKit()
      const { tables } = await generateDrizzleJson(payload.db.schema)
      const tableName = 'row_id_storage_indexed_items'
      const postgres = payload.db.name === 'postgres'
      const tableKey = postgres ? `${payload.db.schemaName || 'public'}.${tableName}` : tableName
      expect(tables[tableKey]?.indexes[`${tableName}_parent_uuid_idx`]).toMatchObject({
        columns: postgres ? [{ expression: 'parent_uuid' }] : ['parent_uuid'],
        isUnique: false,
      })
    })

    test('keeps both indexes when a field index and a row ID index differ only in case', async ({
      payload,
    }) => {
      const collection = rowIDStorageSlug
      const item = { id: 'case-row', label: 'Original' }
      const { id } = await payload.create({
        collection,
        data: { case_parent_uuid: 'indexed', caseItems: [item] },
        overrideAccess: true,
      })

      const { generateDrizzleJson } = await payload.db.requireDrizzleKit()
      const { tables } = await generateDrizzleJson(payload.db.schema)
      const postgres = payload.db.name === 'postgres'
      const prefix = postgres ? `${payload.db.schemaName || 'public'}.` : ''
      const arrayTableName = 'row_id_storage_Case'
      const rowIDIndex = postgres
        ? `${arrayTableName}_parent_uuid_idx`
        : `${arrayTableName}_parent_uuid_1_idx`
      expect(
        tables[`${prefix}row_id_storage`]?.indexes.row_id_storage_case_parent_uuid_idx,
      ).toMatchObject({ isUnique: false })
      expect(tables[`${prefix}${arrayTableName}`]?.indexes[rowIDIndex]).toMatchObject({
        isUnique: true,
      })

      await expect(
        payload.db.updateOne({ collection, id, data: { caseItems: { $push: item } } }),
      ).rejects.toMatchObject({
        name: 'ValidationError',
        data: { errors: [{ message: 'Value must be unique' }] },
      })
      const saved = await payload.findByID({ collection, id, overrideAccess: true })
      expect(saved.caseItems).toEqual([item])
    })

    test('preserves a configured uuid field alongside the public block ID', async ({ payload }) => {
      const collection = rowIDStorageSlug
      const block = { id: 'first-block', blockType: 'row-reference' as const, uuid: 'ref-42' }
      const { id } = await payload.create({
        collection,
        data: { referenceBlocks: [block] },
        overrideAccess: true,
      })
      const saved = await payload.findByID({ collection, id, overrideAccess: true })
      expect(saved.referenceBlocks).toMatchObject([block])
    })

    test('keeps selections on their own block when configured positions repeat', async ({
      payload,
    }) => {
      const collection = rowIDStorageSlug
      const { id } = await payload.create({
        collection,
        data: {
          referenceBlocks: [
            { id: 'first-block', blockType: 'row-reference', _order: 1, colors: ['red'] },
            { id: 'second-block', blockType: 'row-reference', _order: 1, colors: ['blue'] },
          ],
        },
        overrideAccess: true,
      })
      const saved = await payload.findByID({ collection, id, overrideAccess: true })
      expect(
        Object.fromEntries(saved.referenceBlocks!.map((block) => [block.id, block.colors])),
      ).toEqual({
        'first-block': ['red'],
        'second-block': ['blue'],
      })
    })

    test('rolls back the whole array append when its last row has a duplicate ID', async ({
      payload,
    }) => {
      const collection = rowIDStorageSlug
      const original = { id: 'existing', label: 'Original' }
      const { id } = await payload.create({
        collection,
        data: { items: [original] },
        overrideAccess: true,
      })
      const additions = Array.from({ length: 100 }, (_, i) => ({
        id: `new-${i}`,
        label: `New ${i}`,
      }))
      const append = (items: typeof additions) =>
        payload.db.updateOne({ collection, id, data: { items: { $push: items } } })

      await expect(append([...additions, original])).rejects.toMatchObject({
        name: 'ValidationError',
        data: { errors: [{ message: 'Value must be unique' }] },
      })
      const afterConflict = await payload.findByID({ collection, id, overrideAccess: true })
      expect(afterConflict.items).toEqual([original])

      await append(additions)
      const retried = await payload.findByID({ collection, id, overrideAccess: true })
      expect(retried.items).toHaveLength(additions.length + 1)
      expect(retried.items).toEqual(expect.arrayContaining([original, ...additions]))
    })

    test('rolls back rows with repeated positions when a later public ID already exists', async ({
      payload,
    }) => {
      const collection = rowIDStorageSlug
      const original = { id: 'existing', label: 'Original' }
      const { id } = await payload.create({
        collection,
        data: { caseItems: [original] },
        overrideAccess: true,
      })

      await expect(
        payload.db.updateOne({
          collection,
          id,
          data: {
            caseItems: {
              $push: [
                { id: 'new', _order: 1, label: 'New' },
                { ...original, _order: 1 },
              ],
            },
          },
        }),
      ).rejects.toMatchObject({
        name: 'ValidationError',
        data: { errors: [{ message: 'Value must be unique' }] },
      })

      const saved = await payload.findByID({ collection, id, overrideAccess: true })
      expect(saved.caseItems).toEqual([original])
    })

    test('concurrent appends can reuse an ID across documents but only once per array', async ({
      payload,
    }) => {
      const collection = rowIDStorageSlug
      const first = await payload.create({ collection, data: {}, overrideAccess: true })
      const second = await payload.create({ collection, data: {}, overrideAccess: true })
      const rowID = '507f1f77bcf86cd799439011'
      const append = (id: typeof first.id) =>
        payload.db.updateOne({
          collection,
          id,
          data: { items: { $push: { id: rowID, label: 'Shared ID' } } },
        })

      await append(second.id)
      const attempts = await Promise.allSettled([append(first.id), append(first.id)])
      expect(attempts.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
      expect(attempts.filter(({ status }) => status === 'rejected')).toMatchObject([
        {
          reason: {
            name: 'ValidationError',
            data: { errors: [{ message: 'Value must be unique' }] },
          },
        },
      ])
      for (const id of [first.id, second.id]) {
        const document = await payload.findByID({ collection, id, overrideAccess: true })
        expect(document.items).toEqual([{ id: rowID, label: 'Shared ID' }])
      }
    })

    test('should find documents by public array row ID', async ({ payload }) => {
      const publicID = '507f1f77bcf86cd799439011'
      const created = await payload.create({
        collection: rowIDStorageSlug,
        overrideAccess: true,
        data: { items: [{ id: publicID, label: 'Match' }] },
      })
      await payload.create({
        collection: rowIDStorageSlug,
        overrideAccess: true,
        data: { items: [{ label: 'Other' }] },
      })
      const found = await payload.find({
        collection: rowIDStorageSlug,
        overrideAccess: true,
        where: { 'items.id': { equals: publicID } },
      })

      expect(found.docs.map(({ id }) => id)).toEqual([created.id])
      expect(found.docs[0].items).toEqual([{ id: publicID, label: 'Match' }])
    })

    test('saving a document whose ID matches another array row preserves its selections', async ({
      payload,
    }) => {
      const collection = 'select-has-many'
      const pageA = await payload.create({
        collection,
        data: { rows: [{ colors: ['red'] }, { colors: ['green'] }] },
        overrideAccess: true,
      })
      const rows = payload.db.tables.select_has_many_rows
      const db = payload.db.primaryDrizzle ?? payload.db.drizzle
      const [pageARow] = await db
        .select({ id: rows.id })
        .from(rows)
        .where(and(eq(rows._parentID, pageA.id), ne(rows.id, pageA.id)))
        .limit(1)
      assert.isDefined(pageARow)
      const pageB = await payload.db.create({ collection, customID: pageARow.id, data: {} })
      expect(pageB.id).toBe(pageARow.id)

      const saved = await payload.update({
        collection,
        id: pageB.id,
        data: { rows: [{ colors: ['blue'] }] },
        overrideAccess: true,
      })
      expect(saved.rows?.[0]?.colors).toEqual(['blue'])
      const reloaded = await payload.findByID({ collection, id: pageA.id, overrideAccess: true })
      expect(reloaded.rows).toEqual(pageA.rows)
    })
  },
)
