import type { SelectType } from 'payload'

import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite('Reference registry', { config: './config.ts' }, () => {
  test('registers a private collection when a target opts in', ({ config }) => {
    const registry = config.collections.filter(({ slug }) => slug === 'payload-references')
    expect(registry).toHaveLength(1)
    expect(registry[0]).toMatchObject({
      admin: { hidden: true },
      graphQL: false,
      lockDocuments: false,
    })
  })

  test('tracks persisted collection and global fields, including updates that select only the ID', async ({
    payload,
  }) => {
    const {
      docs: [asset],
    } = await payload.find({ collection: 'media', limit: 1 })
    const idOnly: SelectType = { id: true }
    const article = await payload.create({
      publishAllLocales: true,
      overrideAccess: true,
      collection: 'articles',
      data: {
        _status: 'published',
        title: 'Registry article',
        hero: asset!.id,
        gallery: [{ image: asset!.id }],
      },
      select: idOnly,
    })
    const rows = async () =>
      (
        await payload.db.find<{ schemaPath: string; sourceID: number | string }>({
          collection: 'payload-references',
          where: { sourceSlug: { equals: 'articles' } },
          limit: 100,
        })
      ).docs.filter(({ sourceID }) => sourceID === article.id)
    expect((await rows()).map(({ schemaPath }) => schemaPath).sort()).toEqual([
      'gallery.image',
      'hero',
    ])

    await payload.update({
      overrideAccess: true,
      collection: 'articles',
      id: String(article.id),
      data: { hero: null },
      select: idOnly,
    })
    expect((await rows()).map(({ schemaPath }) => schemaPath)).toEqual(['gallery.image'])
    await payload.updateGlobal({
      overrideAccess: true,
      slug: 'settings',
      data: { logo: asset!.id },
    })
    expect(
      (
        await payload.db.find({
          collection: 'payload-references',
          where: { sourceSlug: { equals: 'settings' } },
        })
      ).docs,
    ).toEqual([
      expect.objectContaining({ sourceType: 'global', schemaPath: 'logo', targetID: asset!.id }),
    ])
    await payload.delete({ overrideAccess: true, collection: 'articles', id: String(article.id) })
    expect(await rows()).toEqual([])
  })

  test('replaces only the latest draft and removes superseded draft and published occurrences', async ({
    payload,
  }) => {
    const {
      docs: [first, second],
    } = await payload.find({ collection: 'media', limit: 2 })
    const source = await payload.create({
      overrideAccess: true,
      collection: 'articles',
      data: { _status: 'published', title: 'Draft registry', hero: first!.id },
    })
    const usages = async () =>
      (
        await payload.db.find<{
          sourceID: number | string
          sourceStatus: string
          targetID: number | string
        }>({
          collection: 'payload-references',
          where: { sourceSlug: { equals: 'articles' } },
          limit: 100,
        })
      ).docs
        .filter(({ sourceID }) => sourceID === source.id)
        .map(({ sourceStatus, targetID }) => [sourceStatus, targetID])
        .sort()

    await payload.update({
      overrideAccess: true,
      collection: 'articles',
      id: source.id,
      data: { _status: 'draft', hero: second!.id },
      draft: true,
    })
    expect(await usages()).toEqual([
      ['draft', second!.id],
      ['published', first!.id],
    ])
    await payload.update({
      overrideAccess: true,
      collection: 'articles',
      id: source.id,
      data: { _status: 'published', hero: second!.id },
      publishAllLocales: true,
    })
    expect(await usages()).toEqual([['published', second!.id]])
  })

  test('extracts the target and location of a Lexical upload node', async ({ payload }) => {
    const {
      docs: [asset],
    } = await payload.find({ collection: 'media', limit: 1 })
    const source = await payload.create({
      publishAllLocales: true,
      overrideAccess: true,
      collection: 'articles',
      data: {
        _status: 'published',
        title: 'Lexical registry',
        body: {
          root: {
            type: 'root',
            version: 1,
            direction: null,
            format: '',
            indent: 0,
            children: [
              {
                type: 'upload',
                id: '670000000000000000000011',
                version: 3,
                format: '',
                fields: {},
                relationTo: 'media',
                value: asset!.id,
              },
            ],
          },
        },
      },
    })
    const rows = await payload.db.find<{
      locator: { path: (number | string)[] }
      schemaPath: string
      sourceID: number | string
      targetID: number | string
    }>({
      collection: 'payload-references',
      where: { sourceSlug: { equals: 'articles' } },
      limit: 100,
    })
    expect(rows.docs.filter(({ sourceID }) => sourceID === source.id)).toEqual([
      expect.objectContaining({
        schemaPath: 'body',
        targetID: asset!.id,
        locator: expect.objectContaining({ path: ['body', 'root', 'children', 0, 'value'] }),
      }),
    ])
  })

  test('writes changed occurrences in a batch and skips them when the same source is saved again', async ({
    payload,
  }) => {
    expect(typeof payload.db.writeReferenceRows).toBe('function')
    const writes = vi.spyOn(payload.db, 'writeReferenceRows')
    try {
      const {
        docs: [asset],
      } = await payload.find({ collection: 'media', limit: 1 })
      const source = await payload.create({
        publishAllLocales: true,
        overrideAccess: true,
        collection: 'articles',
        data: {
          _status: 'published',
          title: 'Batch registry',
          gallery: Array.from({ length: 40 }, () => ({ image: asset!.id })),
        },
      })
      const occurrenceWrites = () =>
        writes.mock.calls.flatMap(([batch]) => batch.rows).filter((row) => 'targetKey' in row)
      expect(occurrenceWrites()).toHaveLength(40)
      expect(writes.mock.calls.some(([batch]) => batch.rows.length === 40)).toBe(true)
      writes.mockClear()
      await payload.update({
        overrideAccess: true,
        collection: 'articles',
        id: source.id,
        data: { title: 'Same uses' },
      })
      expect(occurrenceWrites()).toHaveLength(0)
    } finally {
      writes.mockRestore()
    }
  })

  test('skips registry writes for a collection with no fields that can refer to a tracked target', async ({
    payload,
  }) => {
    const writes = vi.spyOn(payload.db, 'writeReferenceRows')
    try {
      await payload.create({
        collection: 'media',
        data: { title: 'No outbound media fields' },
        overrideAccess: true,
      })
      expect(writes).not.toHaveBeenCalled()
    } finally {
      writes.mockRestore()
    }
  })

  test('reads a large source index in bounded pages and returns its typed source address', async ({
    payload,
  }) => {
    const {
      docs: [asset],
    } = await payload.find({ collection: 'media', limit: 1 })
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: {
        _status: 'published',
        title: 'Many gallery rows',
        gallery: Array.from({ length: 260 }, () => ({ image: asset!.id })),
      },
    })
    const reads = vi.spyOn(payload.db, 'find')
    try {
      await payload.update({
        collection: 'articles',
        id: article.id,
        overrideAccess: true,
        data: { gallery: [] },
      })
      const registryPages = reads.mock.calls
        .map(([args]) => args)
        .filter((args) => args.collection === 'payload-references')
      expect(registryPages.length).toBeGreaterThan(1)
      expect(registryPages.every((page) => page.limit && page.limit <= 250)).toBe(true)
      const { docs: metadata } = await payload.db.find<{
        sourceAddress?: { sourceID?: number | string; sourceSlug: string; sourceType: string }
      }>({ collection: 'payload-references', where: { revision: { exists: true } }, limit: 100 })
      expect(metadata).toContainEqual(
        expect.objectContaining({
          sourceAddress: { sourceType: 'collection', sourceSlug: 'articles', sourceID: article.id },
        }),
      )
    } finally {
      reads.mockRestore()
    }
  })

  test.options(
    'rolls back source and registry changes in a reference transaction on SQLite',
    { db: (db) => db === 'sqlite' },
    async ({ payload }) => {
      const {
        docs: [asset],
      } = await payload.find({ collection: 'media', limit: 1 })
      const source = await payload.create({
        overrideAccess: true,
        collection: 'articles',
        data: { _status: 'published', title: 'Rollback registry', hero: asset!.id },
      })
      expect(typeof payload.db.beginReferenceTransaction).toBe('function')
      const transactionID = await payload.db.beginReferenceTransaction!()
      expect(transactionID).toBeTruthy()
      try {
        await payload.update({
          overrideAccess: true,
          collection: 'articles',
          id: source.id,
          data: { hero: null },
          req: { transactionID: transactionID! },
        })
      } finally {
        await payload.db.rollbackTransaction(transactionID!)
      }
      const rows = await payload.db.find<{ sourceID: number | string; targetID: number | string }>({
        collection: 'payload-references',
        where: { sourceSlug: { equals: 'articles' } },
        limit: 100,
      })
      expect(rows.docs.find((row) => row.sourceID === source.id)?.targetID).toBe(asset!.id)
      expect(
        await payload.findByID({
          collection: 'articles',
          id: source.id,
          depth: 0,
          overrideAccess: true,
        }),
      ).toMatchObject({ hero: asset!.id })
    },
  )

  test('prunes removed source collections, globals and old completion markers only on a full reindex', async ({
    payload,
  }) => {
    const keys = ['removed-collection-edge', 'removed-global-edge', 'complete-previous-schema']
    await payload.db.create({
      collection: 'payload-references',
      data: {
        edgeKey: keys[0],
        sourceSlug: 'removed-pages',
        sourceType: 'collection',
        sourceKey: 'removed-page',
        targetKey: 'old-target',
      },
    })
    await payload.db.create({
      collection: 'payload-references',
      data: {
        edgeKey: keys[1],
        sourceSlug: 'removed-footer',
        sourceType: 'global',
        sourceKey: 'removed-footer',
        targetKey: 'old-target',
      },
    })
    await payload.db.create({ collection: 'payload-references', data: { edgeKey: keys[2] } })
    const countOld = async () =>
      (
        await payload.db.count({
          collection: 'payload-references',
          where: { edgeKey: { in: keys } },
        })
      ).totalDocs
    await payload.reindexReferences({ collections: ['articles'], batchSize: 1 })
    expect(await countOld()).toBe(3)
    await payload.reindexReferences({ batchSize: 1 })
    expect(await countOld()).toBe(0)
  })

  test('requires another full backfill when an existing nested reference field becomes localized', async ({
    payload,
  }) => {
    const {
      docs: [asset],
    } = await payload.find({ collection: 'media', limit: 1 })
    const opts = { collection: 'media' as const, id: asset!.id, overrideAccess: true }
    await payload.reindexReferences({})
    expect((await payload.findReferences(opts)).indexComplete).toBe(true)
    const before = payload.config
    try {
      payload.config = {
        ...before,
        collections: before.collections.map((collection) =>
          collection.slug !== 'articles'
            ? collection
            : {
                ...collection,
                flattenedFields: collection.flattenedFields.map((field) =>
                  field.name === 'gallery' && field.type === 'array'
                    ? {
                        ...field,
                        flattenedFields: field.flattenedFields.map((child) =>
                          child.type === 'upload' ? { ...child, localized: true } : child,
                        ),
                      }
                    : field,
                ),
              },
        ),
      }
      expect((await payload.findReferences(opts)).indexComplete).toBe(false)
    } finally {
      payload.config = before
    }
  })

  test('revalidates orphaned occurrences when a source was deleted outside its normal write lifecycle', async ({
    payload,
  }) => {
    const {
      docs: [asset],
    } = await payload.find({ collection: 'media', limit: 1 })
    const source = await payload.create({
      overrideAccess: true,
      collection: 'articles',
      data: { _status: 'published', title: 'Interrupted cleanup', hero: asset!.id },
    })
    await payload.db.deleteOne({ collection: 'articles', where: { id: { equals: source.id } } })
    await payload.reindexReferences({ batchSize: 1 })
    const rows = await payload.db.find<{ sourceID: number | string }>({
      collection: 'payload-references',
      where: { sourceSlug: { equals: 'articles' } },
      limit: 100,
    })
    expect(rows.docs.some((row) => row.sourceID === source.id)).toBe(false)
  })

  test.options(
    'rechecks cleared SQL relationships after a target is permanently deleted',
    { db: 'drizzle' },
    async ({ payload }) => {
      const asset = await payload.create({
        collection: 'media',
        data: { title: 'Removed cover' },
        overrideAccess: true,
      })
      const source = await payload.create({
        overrideAccess: true,
        collection: 'articles',
        data: { _status: 'published', title: 'Source after delete', hero: asset.id },
      })
      await payload.delete({
        collection: 'media',
        id: asset.id,
        confirmReferences: true,
        overrideAccess: true,
      })
      const doc = await payload.db.findOne({
        collection: 'articles',
        where: { id: { equals: source.id } },
      })
      expect(doc).toMatchObject({ hero: null })
      const usages = await payload.db.find<{ sourceID: number | string }>({
        collection: 'payload-references',
        where: { sourceSlug: { equals: 'articles' } },
        limit: 100,
      })
      expect(usages.docs.some((row) => row.sourceID === source.id)).toBe(false)
    },
  )

  test('rebuilds old content from storage and repeats without changing occurrence rows', async ({
    payload,
  }) => {
    const {
      docs: [asset],
    } = await payload.find({ collection: 'media', limit: 1 })
    const source = await payload.db.create({
      collection: 'articles',
      data: {
        _status: { en: 'published', fr: 'published' },
        title: 'Before tracking',
        hero: asset!.id,
      },
    })
    const result = await payload.reindexReferences({ collections: ['articles'], batchSize: 1 })
    expect(result.failed).toBe(0)
    expect(result.changed).toBeGreaterThan(0)
    const rows = await payload.db.find({
      collection: 'payload-references',
      where: { sourceSlug: { equals: 'articles' } },
    })
    expect(rows.docs).toContainEqual(
      expect.objectContaining({ sourceID: source.id, targetID: asset!.id, schemaPath: 'hero' }),
    )
    expect(await payload.reindexReferences({ collections: ['articles'] })).toMatchObject({
      changed: 0,
      failed: 0,
    })
  })
})
