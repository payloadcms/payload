import type { DrizzleAdapter } from '@payloadcms/drizzle'

import { expect } from 'vitest'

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
  },
)
