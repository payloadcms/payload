/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test.options"] }] -- Tests use the shared fixture wrapper. */
import { migrateLocalizedFilenameIndex } from '@payloadcms/db-mongodb/migration-utils'
import path from 'node:path'
import { BasePayload } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { isolateTestStorage } from './isolateTestStorage.js'

const mixedIndexDatabases = { db: (database: string) => database !== 'd1' }

test.suite('Localized filename database indexes', { config: './config.ts' }, () => {
  isolateTestStorage()

  for (const method of ['updateOne', 'updateOne without returning', 'updateMany'] as const) {
    test.options(
      `keeps the public filename index in sync when ${method} replaces every locale`,
      { db: 'mongo' },
      async ({ payload }) => {
        const collection = 'localized-unversioned'
        const doc = await payload.create({
          collection,
          data: {},
          filePath: path.resolve(import.meta.dirname, '../uploads/small.png'),
          locale: 'en',
        })
        const data = { filename: { en: 'new-en.png', fr: 'new-fr.png' } }
        const where = { id: { equals: doc.id } }
        if (method === 'updateMany') {
          await payload.db.updateMany({ collection, data, where })
        } else {
          await payload.db.updateOne({ collection, data, returning: method === 'updateOne', where })
        }
        const stored = await payload.findByID({ collection, id: doc.id, locale: 'all' })
        expect(stored.filename).toEqual({ en: 'new-en.png', fr: 'new-fr.png' })
        await expect(
          payload.db.create({ collection, data: { filename: { de: 'new-fr.png' } } }),
        ).rejects.toThrow()
        const reused = await payload.db.create({
          collection,
          data: { filename: { en: doc.filename } },
        })
        expect(reused.id).not.toBe(doc.id)
      },
    )
  }

  test.options(
    'rejects a mixed D1 index when building the schema',
    { db: (database) => database === 'd1' },
    async ({ payload }) => {
      const config = {
        ...payload.config,
        collections: payload.config.collections.map((collection) =>
          collection.slug === 'localized-prefix-media'
            ? {
                ...collection,
                upload: { ...collection.upload, filenameCompoundIndex: ['prefix', 'filename'] },
              }
            : collection,
        ),
      }
      await expect(new BasePayload().init({ config, disableDBConnect: true })).rejects.toThrow(
        /D1.*mixed filenameCompoundIndex/,
      )
    },
  )
  for (const collection of ['media-local-title', 'media-shared-title'] as const) {
    test.options(
      `enforces the title and filename within each locale of ${collection}`,
      collection === 'media-local-title' ? {} : mixedIndexDatabases,
      async ({ payload }) => {
        const create = (locale: string, title: string, prefix: string) =>
          payload.db.create({
            collection,
            data: {
              filename: { [locale]: 'same.txt' },
              prefix,
              title: collection === 'media-local-title' ? { [locale]: title } : title,
            },
          })

        await create('en', 'first', 'a')
        await create('en', 'second', 'b')
        await create('fr', 'first', 'c')
        await expect(create('en', 'first', 'd')).rejects.toThrow()
      },
    )
  }

  test.options(
    'enforces the public filename across locales for a shared prefix',
    mixedIndexDatabases,
    async ({ payload }) => {
      const collection = 'localized-prefix-media'
      const create = (locale: string, prefix?: string) =>
        payload.db.create({ collection, data: { filename: { [locale]: 'route.txt' }, prefix } })

      await create('en', 'media')
      await create('fr', 'separate')
      await expect(create('fr', 'media')).rejects.toThrow()
      await create('en')
      await expect(create('fr', '')).rejects.toThrow()
    },
  )

  test.options(
    'allows one concurrent owner of a localized filename on MongoDB',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      const writes = await Promise.allSettled(
        ['en', 'fr'].map((locale) =>
          payload.db.create({ collection, data: { filename: { [locale]: 'route.txt' } } }),
        ),
      )
      expect(writes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
      expect(writes.find(({ status }) => status === 'rejected')).toMatchObject({
        reason: { data: { errors: [{ path: 'filename' }] } },
      })
      expect(await payload.db.count({ collection })).toMatchObject({ totalDocs: 1 })
    },
  )

  test.options(
    'updates MongoDB filename locales saved out of schema order',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      const doc = await payload.db.create({ collection, data: { filename: { fr: 'first.txt' } } })
      await payload.db.updateOne({
        collection,
        id: doc.id,
        data: { $set: { 'filename.en': 'second.txt' } },
      })
      const updated = await payload.db.updateOne({
        collection,
        id: doc.id,
        data: { $set: { 'filename.fr': 'replacement.txt' } },
        // Stop the database operation if a regression makes it retry the same snapshot.
        options: { signal: AbortSignal.timeout(3000) },
      })
      expect(updated).toMatchObject({ filename: { en: 'second.txt', fr: 'replacement.txt' } })
      await expect(
        payload.db.create({ collection, data: { filename: { de: 'second.txt' } } }),
      ).rejects.toMatchObject({ data: { errors: [{ path: 'filename' }] } })
      await payload.db.create({ collection, data: { filename: { de: 'first.txt' } } })
    },
  )

  test.options(
    'moves and releases MongoDB routes on partial updates, bulk updates and upserts',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-prefix-media'
      const first = await payload.db.create({
        collection,
        data: { filename: { en: 'one.txt', de: 'two.txt' }, prefix: 'old' },
      })
      const second = await payload.db.create({
        collection,
        data: { filename: { fr: 'one.txt' }, prefix: 'moved' },
      })
      const where = { id: { equals: first.id } }
      await expect(
        payload.db.updateMany({ collection, data: { prefix: 'moved' }, where }),
      ).rejects.toThrow()
      await payload.db.updateOne({
        collection,
        data: { $unset: { 'filename.en': 1 } },
        returning: false,
        where,
      })
      await payload.db.updateMany({ collection, data: { prefix: 'moved' }, where })
      await expect(
        payload.db.upsert({
          collection,
          data: { $set: { 'filename.fr': 'two.txt' } },
          where: { id: { equals: second.id } },
        }),
      ).rejects.toThrow()
      await payload.db.updateMany({ collection, data: { $unset: { filename: 1 } }, where })
      await payload.db.updateOne({
        collection,
        data: { $set: { 'filename.fr': 'two.txt' } },
        where: { id: { equals: second.id } },
      })
      await expect(
        payload.db.create({ collection, data: { filename: { de: 'two.txt' }, prefix: 'moved' } }),
      ).rejects.toThrow()
    },
  )

  test.options(
    'prevents a raw MongoDB write from bypassing the public filename index',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      await payload.db.create({ collection, data: { filename: { en: 'owned.txt' } } })
      await expect(
        payload.db.collections[collection]!.collection.insertOne({ filename: { fr: 'owned.txt' } }),
      ).rejects.toMatchObject({ code: 121 })
    },
  )

  test.options(
    'requires the filename conversion to commit before the MongoDB index migration',
    { db: (db) => db === 'mongodb' || db === 'mongodb-atlas' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      const model = payload.db.collections[collection]!
      const raw = model.collection
      const { insertedId } = await raw.insertOne(
        { filename: 'before.txt' },
        { bypassDocumentValidation: true },
      )
      await model.db.transaction(async (session) => {
        await raw.updateOne(
          { _id: insertedId },
          { $set: { filename: { en: 'before.txt' } } },
          { bypassDocumentValidation: true, session },
        )
        await expect(migrateLocalizedFilenameIndex({ collection, payload })).rejects.toThrow(
          /separate migration/,
        )
      })
      await migrateLocalizedFilenameIndex({ collection, payload })
      await expect(
        payload.db.create({ collection, data: { filename: { fr: 'before.txt' } } }),
      ).rejects.toMatchObject({ data: { errors: [{ path: 'filename' }] } })
    },
  )

  test.options(
    'backfills existing MongoDB filenames before enforcing their public routes',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-prefix-media'
      const raw = payload.db.collections[collection]!.collection
      await raw.insertOne(
        { filename: { en: 'legacy.txt', de: null }, prefix: 'files' },
        { bypassDocumentValidation: true },
      )
      await migrateLocalizedFilenameIndex({ collection, payload })
      await migrateLocalizedFilenameIndex({ collection, payload })
      await expect(
        payload.db.create({
          collection,
          data: { filename: { fr: 'legacy.txt' }, prefix: 'files' },
        }),
      ).rejects.toThrow()
      await payload.db.create({
        collection,
        data: { filename: { fr: 'legacy.txt' }, prefix: 'other' },
      })
    },
  )

  test.options(
    'allows two documents to remove their last file after migrating a legacy unique filename index',
    { db: 'mongo' },
    async ({ onTestFinished, payload }) => {
      const collection = 'localized-unversioned'
      const raw = payload.db.collections[collection]!.collection
      const legacyIndex = await raw.createIndex({ filename: 1 }, { sparse: true, unique: true })
      onTestFinished(async () => {
        if (await raw.indexExists(legacyIndex)) {
          await raw.dropIndex(legacyIndex)
        }
      })
      await migrateLocalizedFilenameIndex({ collection, payload })
      await migrateLocalizedFilenameIndex({ collection, payload })
      for (const name of ['one.txt', 'two.txt']) {
        const doc = await payload.create({
          collection,
          data: {},
          file: { name, data: Buffer.from(name), mimetype: 'text/plain', size: name.length },
          locale: 'en',
        })
        await expect(
          payload.db.create({ collection, data: { filename: { fr: doc.filename } } }),
        ).rejects.toMatchObject({ data: { errors: [{ path: 'filename' }] } })
        const cleared = await payload.update({
          collection,
          id: doc.id,
          data: { filename: null },
          locale: 'en',
        })
        expect(cleared.filename ?? null).toBeNull()
      }
    },
  )

  test.options(
    'uses the cast filename from a MongoDB upsert equality filter',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      const doc = await payload.db.upsert({
        collection,
        data: { $set: { 'filename.fr': 'french.txt' } },
        locale: 'en',
        where: { filename: { equals: 123 } },
      })
      expect(doc.filename).toEqual({ en: '123', fr: 'french.txt' })
      await expect(
        payload.db.create({ collection, data: { filename: { de: '123' } } }),
      ).rejects.toMatchObject({ data: { errors: [{ path: 'filename' }] } })
      const same = await payload.db.upsert({
        collection,
        data: { $set: { 'filename.fr': 'updated.txt' } },
        locale: 'en',
        where: { filename: { equals: '123' } },
      })
      expect(same).toMatchObject({ id: doc.id, filename: { en: '123', fr: 'updated.txt' } })
    },
  )

  test.options(
    'indexes filenames from a MongoDB upsert filter and preserves unrelated locale changes',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      const doc = await payload.db.upsert({
        collection,
        data: { $set: { 'filename.fr': 'french.txt' } },
        locale: 'en',
        where: { filename: { equals: 'english.txt' } },
      })
      expect(doc.filename).toEqual({ en: 'english.txt', fr: 'french.txt' })
      await expect(
        payload.db.create({ collection, data: { filename: { de: 'english.txt' } } }),
      ).rejects.toThrow()
      const updates = await Promise.allSettled([
        payload.db.updateOne({
          collection,
          id: doc.id,
          data: { $set: { 'filename.fr': 'new.txt' } },
        }),
        payload.db.updateOne({ collection, id: doc.id, data: { $unset: { 'filename.en': 1 } } }),
      ])
      expect(updates.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled'])
      await payload.db.create({ collection, data: { filename: { de: 'english.txt' } } })
      await expect(
        payload.db.create({ collection, data: { filename: { de: 'new.txt' } } }),
      ).rejects.toThrow()
    },
  )

  test.options(
    'applies shared field changes to all previously saved locale rows',
    mixedIndexDatabases,
    async ({ payload }) => {
      const collection = 'media-shared-title'
      const first = await payload.db.create({
        collection,
        data: { filename: { en: 'first.txt', fr: 'same.txt' }, title: 'old' },
      })
      const second = await payload.db.create({
        collection,
        data: { filename: { fr: 'same.txt' }, title: 'occupied' },
      })
      await payload.db.updateOne({ id: first.id, collection, data: { title: 'moved' } })
      await expect(
        payload.db.updateOne({ id: second.id, collection, data: { title: 'moved' } }),
      ).rejects.toThrow()
      expect(
        await payload.db.findOne({ collection, where: { id: { equals: second.id } } }),
      ).toMatchObject({ title: 'occupied' })
      await payload.db.create({ collection, data: { filename: { fr: 'same.txt' }, title: 'old' } })
    },
  )

  test.options(
    'keeps both rows when a filename change conflicts and permits changing the whole tuple',
    mixedIndexDatabases,
    async ({ payload }) => {
      const collection = 'media-shared-title'
      const first = await payload.db.create({
        collection,
        data: { title: 'first', filename: { en: 'one.txt' } },
      })
      await payload.db.create({
        collection,
        data: { title: 'second', filename: { en: 'one.txt' } },
      })
      await payload.db.create({
        collection,
        data: { title: 'second', filename: { en: 'occupied.txt' } },
      })
      const replace = (filename: string) =>
        payload.db.updateOne({
          id: first.id,
          collection,
          data: { title: 'second', filename: { en: filename } },
        })
      await expect(replace('occupied.txt')).rejects.toThrow()
      expect(
        await payload.db.findOne({ collection, where: { id: { equals: first.id } } }),
      ).toMatchObject({
        title: 'first',
        filename: { en: 'one.txt' },
      })
      await expect(replace('free.txt')).resolves.toMatchObject({
        title: 'second',
        filename: { en: 'free.txt' },
      })
      await expect(
        payload.db.create({ collection, data: { title: 'second', filename: { en: 'free.txt' } } }),
      ).rejects.toThrow()
      expect((await payload.db.count({ collection, where: {} })).totalDocs).toBe(3)
    },
  )
})
