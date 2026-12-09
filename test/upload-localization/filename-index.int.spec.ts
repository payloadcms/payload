/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test.options"] }] -- Tests use the shared fixture wrapper. */
import { BasePayload } from 'payload'
import { expect } from 'vitest'

import { isMongo, test } from '../__helpers/int/vitest.js'

const mixedIndexDatabases = { db: (database: string) => !isMongo && database !== 'd1' }

test.suite('Localized filename database indexes', { config: './config.ts' }, () => {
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
      collection === 'media-local-title' ? { db: 'drizzle' } : mixedIndexDatabases,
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
