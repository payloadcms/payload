import type { DrizzleAdapter } from '@payloadcms/drizzle'

import { and, eq, ne } from '@payloadcms/db-postgres/drizzle'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  postsSlug,
  rowIDStorageGlobalSlug,
  rowIDStorageSlug,
  versionedRowIDStorageGlobalSlug,
  versionedRowIDStorageSlug,
} from './shared.js'

test.suite('row ID storage', { config: './config.ts' }, () => {
  test.options.describe(
    'SQL row ID storage',
    {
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
        test(`should separate public and storage IDs in ${slug}`, ({ payload }) => {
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

      test('should return a zero public row ID when reading through Payload', async ({
        payload,
      }) => {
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
        const indexedItems = [{ parent_uuid: 'first' }, { parent_uuid: 'second' }]
        const document = await payload.create({
          collection,
          data: { indexedItems },
          overrideAccess: true,
        })
        expect(document.indexedItems).toMatchObject(indexedItems)
        const firstRowID = document.indexedItems?.[0]?.id
        assert.exists(firstRowID)

        await expect(
          payload.db.updateOne({
            collection,
            id: document.id,
            data: { indexedItems: { $push: { id: firstRowID, parent_uuid: 'duplicate' } } },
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
        expect(found.docs).toMatchObject([{ id: document.id, indexedItems: document.indexedItems }])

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

      test('preserves a configured uuid field alongside the public block ID', async ({
        payload,
      }) => {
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
        expect(retried.items).toEqual([original, ...additions])
      })

      test('keeps nested values on the correct rows when appending a mixed batch', async ({
        payload,
      }) => {
        const collection = 'reserved-field-name-clashes'
        const { id } = await payload.create({
          collection,
          data: { localizedScores: [{ values: [10] }] },
          overrideAccess: true,
        })
        await payload.db.updateOne({
          collection,
          id,
          data: {
            localizedScores: {
              $push: [{ id: 'empty' }, { id: 'with-scores', values: { en: [20, 30], es: [40] } }],
            },
          },
        })
        const saved = await payload.findByID({
          collection,
          id,
          locale: 'all',
          overrideAccess: true,
        })
        expect(saved.localizedScores).toMatchObject([
          { values: { en: [10] } },
          { id: 'empty' },
          { id: 'with-scores', values: { en: [20, 30], es: [40] } },
        ])
      })

      test('allocates distinct array positions for concurrent appends', async ({ payload }) => {
        const collection = rowIDStorageSlug
        const { id } = await payload.create({
          collection,
          data: { items: [{ label: 'Original' }] },
          overrideAccess: true,
        })
        const append = (prefix: string) =>
          payload.db.updateOne({
            collection,
            id,
            data: {
              items: {
                $push: [1, 2].map((n) => ({ id: `${prefix}-${n}`, label: `${prefix} ${n}` })),
              },
            },
          })

        await Promise.all([append('A'), append('B')])

        const table = payload.db.tables.row_id_storage_items
        const db = payload.db.primaryDrizzle ?? payload.db.drizzle
        const rows: { label: string; order: number }[] = await db
          .select({ label: table.label, order: table._order })
          .from(table)
          .where(eq(table._parentID, id))
          .orderBy(table._order)
        expect(rows.map((row) => row.order)).toEqual([1, 2, 3, 4, 5])
        expect([
          ['Original', 'A 1', 'A 2', 'B 1', 'B 2'],
          ['Original', 'B 1', 'B 2', 'A 1', 'A 2'],
        ]).toContainEqual(rows.map((row) => row.label))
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

  test('filtering by a custom document ID uses the id field when the collection also has a _uuid field', async ({
    payload,
  }) => {
    const collection = 'custom-id-with-uuid'
    await payload.create({
      collection,
      data: { id: 'first', _uuid: 'second' },
      overrideAccess: true,
    })
    await payload.create({
      collection,
      data: { id: 'second', _uuid: 'first' },
      overrideAccess: true,
    })

    const found = await payload.find({
      collection,
      where: { id: { equals: 'first' } },
      overrideAccess: true,
    })

    expect(found.docs.map(({ id }) => id)).toEqual(['first'])
  })

  test('saving one document preserves nested selections on another document', async ({
    payload,
  }) => {
    const collection = 'select-has-many'
    const pageA = await payload.create({
      collection,
      data: { rows: [{ colors: ['red'] }, { colors: ['green'] }] },
      overrideAccess: true,
    })
    const pageB = await payload.create({
      collection,
      data: { rows: [{ colors: ['red'] }] },
      overrideAccess: true,
    })
    const pageBRowID = pageB.rows![0]!.id
    const readPageA = () => payload.findByID({ collection, id: pageA.id, overrideAccess: true })
    const before = await readPageA()
    expect(before.rows?.map(({ colors }) => colors)).toEqual([['red'], ['green']])

    const saved = await payload.update({
      collection,
      id: pageB.id,
      data: { rows: [{ id: pageBRowID, colors: ['blue'] }] },
      overrideAccess: true,
    })

    expect(saved.rows).toMatchObject([{ id: pageBRowID, colors: ['blue'] }])
    expect((await readPageA()).rows).toEqual(before.rows)
  })

  test.describe('public row IDs', () => {
    test.options.describe('nested array rows', { db: 'drizzle' }, () => {
      test.afterEach(async ({ payload }) => {
        if (payload.db.name === 'sqlite') {
          await payload.db.execute({
            drizzle: payload.db.drizzle,
            raw: 'DROP INDEX IF EXISTS select_rows_tied_positions',
          })
        }
      })

      test('saves children with the same public ID under different array rows', async ({
        payload,
      }) => {
        const collection = 'select-has-many'
        if (payload.db.name === 'sqlite') {
          // Rows with equal positions can be returned in either order with this index.
          await payload.db.execute({
            drizzle: payload.db.drizzle,
            raw: 'CREATE INDEX select_rows_tied_positions ON select_has_many_rows (_parent_id, _order, _uuid DESC)',
          })
        }
        const childID = 7
        const firstRow = {
          id: '000000000000000000000002',
          children: [{ id: childID, colors: ['red'], label: { en: 'Red', es: 'Rojo' } }],
        }
        const secondRow = {
          id: '000000000000000000000003',
          children: [{ id: childID, colors: ['blue'], label: { en: 'Blue', es: 'Azul' } }],
        }
        const { id } = await payload.db.create({ collection, data: { rows: [firstRow] } })
        await payload.db.updateOne({
          id,
          collection,
          data: { rows: { $push: secondRow } },
        })

        const readRows = async () =>
          (await payload.findByID({ id, collection, locale: 'all', overrideAccess: true })).rows
        const appended = await readRows()
        expect(appended).toHaveLength(2)
        expect(appended?.find((row) => row.id === firstRow.id)).toMatchObject(firstRow)
        expect(appended?.find((row) => row.id === secondRow.id)).toMatchObject(secondRow)
        const english = await payload.findByID({
          id,
          collection,
          locale: 'en',
          overrideAccess: true,
        })
        const first = english.rows!.find((row) => row.id === firstRow.id)!
        const second = english.rows!.find((row) => row.id === secondRow.id)!
        await payload.update({
          id,
          collection,
          data: { rows: [second, first] },
          overrideAccess: true,
        })
        expect(await readRows()).toMatchObject([secondRow, firstRow])

        await expect(
          payload.db.updateOne({
            id,
            collection,
            data: {
              rows: [{ ...firstRow, children: [...firstRow.children, ...secondRow.children] }],
            },
          }),
        ).rejects.toThrow('Duplicate public row ID in table select_has_many_rows_children.')
        expect(await readRows()).toMatchObject([secondRow, firstRow])

        const cleared = { ...firstRow, children: [{ ...firstRow.children[0], colors: [] }] }
        await payload.db.updateOne({ id, collection, data: { rows: [secondRow, cleared] } })
        expect(await readRows()).toMatchObject([secondRow, cleared])
      })
    })

    test.options(
      'preserves nested selections when SQL normalizes a supplied numeric or UUID key',
      { db: 'drizzle' },
      async ({ payload }) => {
        const collection = 'select-has-many'
        const { id } = await payload.db.create({ collection, data: {} })
        const documentID =
          typeof id === 'number'
            ? String(id).padStart(6, '0')
            : payload.db.name === 'postgres'
              ? id.toUpperCase()
              : id
        await payload.db.updateOne({
          id: documentID,
          collection,
          data: {
            rows: [
              { id: '01', children: [{ id: '07', colors: ['red'] }] },
              { id: '1', children: [{ id: 7, colors: ['blue'] }] },
            ],
          },
        })
        const saved = await payload.findByID({ id, collection, overrideAccess: true })
        expect(saved.rows).toMatchObject([
          { id: '01', children: [{ id: 7, colors: ['red'] }] },
          { id: '1', children: [{ id: 7, colors: ['blue'] }] },
        ])
      },
    )

    test.options(
      'saves rows with the same public ID in different locales',
      { db: 'drizzle' },
      async ({ payload }) => {
        const collection = postsSlug
        const { id } = await payload.create({
          collection,
          data: { title: 'Localized array row IDs' },
          overrideAccess: true,
        })
        const rowID = '000000000000000000000001'
        const rows = {
          en: [{ id: rowID, text: 'English' }],
          es: [{ id: rowID, text: 'Spanish' }],
        }
        await payload.db.updateOne({ id, collection, data: { arrayWithIDsLocalized: rows } })
        const saved = await payload.findByID({
          id,
          collection,
          locale: 'all',
          overrideAccess: true,
        })
        expect(saved.arrayWithIDsLocalized).toMatchObject(rows)
      },
    )

    test.options(
      'keeps selections and translations on blocks with the same public ID under different parents',
      { db: 'drizzle' },
      async ({ payload }) => {
        const collection = postsSlug
        const child = { id: '000000000000000000000001', blockType: 'block-fourth' }
        const first = {
          id: '000000000000000000000002',
          blockType: 'block-third',
          nested: [{ ...child, colors: ['red'], label: { en: 'Red' } }],
        }
        const second = {
          id: '000000000000000000000003',
          blockType: 'block-third',
          nested: [{ ...child, colors: ['blue'], label: { es: 'Azul' } }],
        }
        const { id } = await payload.db.create({
          collection,
          data: { blocks: [first, second], title: 'Nested block row IDs' },
        })
        const read = () => payload.findByID({ id, collection, locale: 'all', overrideAccess: true })
        expect((await read()).blocks).toMatchObject([first, second])
        await expect(
          payload.db.updateOne({
            id,
            collection,
            data: { blocks: [{ ...first, nested: [...first.nested, ...second.nested] }] },
          }),
        ).rejects.toThrow('Duplicate public row ID in table posts_blocks_block_fourth.')
        expect((await read()).blocks).toMatchObject([first, second])
      },
    )
  })

  test.options(
    'appending a duplicate row ID is rejected and the document can still be saved',
    { db: 'drizzle' },
    async ({ payload }) => {
      const collection = 'posts'
      const page = await payload.create({
        collection,
        data: { title: 'Duplicate row ID', arrayWithIDs: [{ text: 'Original' }] },
        overrideAccess: true,
      })
      const originalRow = page.arrayWithIDs![0]!
      const append = payload.db.updateOne({
        collection,
        id: page.id,
        data: { arrayWithIDs: { $push: { id: originalRow.id, text: 'Duplicate' } } },
        returning: false,
      })
      await expect(append).rejects.toMatchObject({
        name: 'ValidationError',
        data: { errors: [{ message: 'Value must be unique' }] },
      })

      const reloaded = await payload.findByID({ collection, id: page.id, overrideAccess: true })
      expect(reloaded.arrayWithIDs).toEqual([originalRow])
      await expect(
        payload.update({
          collection,
          id: page.id,
          data: { arrayWithIDs: reloaded.arrayWithIDs },
          overrideAccess: true,
        }),
      ).resolves.toMatchObject({ arrayWithIDs: [originalRow] })
    },
  )

  test.options(
    'MongoDB can save an array after appending a row with an existing ID',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = postsSlug
      const post = await payload.create({
        collection,
        data: { title: 'Array update', arrayWithIDs: [{ text: 'Original' }] },
        overrideAccess: true,
      })
      const rowID = post.arrayWithIDs![0]!.id
      await payload.db.updateOne({
        collection,
        id: post.id,
        data: { arrayWithIDs: { $push: { id: rowID, text: 'Appended' } } },
      })
      const read = () => payload.findByID({ collection, id: post.id, overrideAccess: true })
      const reloaded = await read()
      expect(reloaded.arrayWithIDs).toMatchObject([
        { id: rowID, text: 'Original' },
        { id: rowID, text: 'Appended' },
      ])

      await payload.update({
        collection,
        id: post.id,
        data: { arrayWithIDs: reloaded.arrayWithIDs },
        overrideAccess: true,
      })
      expect((await read()).arrayWithIDs).toEqual(reloaded.arrayWithIDs)
    },
  )
})
