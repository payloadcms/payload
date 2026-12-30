import type { Payload } from 'payload'

import { expect, vi } from 'vitest'

import type { Article, Media } from './payload-types.js'

import { test } from '../__helpers/int/vitest.js'
import { regularUser } from '../credentials.js'

const supportsReplacement = process.env.PAYLOAD_DATABASE !== 'd1'

async function createAsset(payload: Payload, title: string) {
  return payload.create({ collection: 'media', data: { title }, overrideAccess: true })
}

function richTextUploads(ids: Media['id'][]): NonNullable<Article['body']> {
  return {
    root: {
      type: 'root',
      direction: null,
      format: '' as const,
      indent: 0,
      version: 1,
      // Older Lexical uploads can lack an ID. These fixtures exercise that persisted shape.
      // @ts-expect-error The current editor requires an ID on new upload nodes.
      children: ids.map((value) => ({
        type: 'upload',
        fields: {},
        format: '',
        relationTo: 'media',
        value,
        version: 2,
      })),
    },
  }
}

test.suite('Reference operations', { config: './config.ts' }, () => {
  test('pages visible sources and counts distinct uses in each source', async ({
    payload,
    restClient,
  }) => {
    const target = await createAsset(payload, 'Read target')
    const article = await payload.create({
      collection: 'articles',
      data: {
        _status: 'published',
        title: 'Page',
        hero: target.id,
        gallery: [{ image: target.id }],
      },
      overrideAccess: true,
    })
    await payload.updateGlobal({
      slug: 'settings',
      data: { logo: target.id },
      overrideAccess: true,
    })
    const options = { collection: 'media' as const, id: target.id, limit: 1, overrideAccess: true }
    const result = await payload.findReferences(options)
    expect(result).toMatchObject({
      indexComplete: true,
      totalDocs: 2,
      totalOccurrences: 3,
      hasNextPage: true,
    })
    const secondPage = await payload.findReferences({ ...options, page: 2 })
    expect([...result.docs, ...secondPage.docs]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ displayValue: 'Page', occurrenceCount: 2 }),
        expect.objectContaining({
          source: { type: 'global', global: 'settings' },
          occurrenceCount: 1,
        }),
      ]),
    )
    const source = { type: 'collection' as const, collection: 'articles' as const, id: article.id }
    const uses = await payload.findReferenceOccurrences({ ...options, source, limit: 1 })
    expect(uses).toMatchObject({ totalDocs: 2, hasNextPage: true })
    expect(uses.docs).toHaveLength(1)
    await restClient.login({ slug: 'users' })
    const response = await restClient.GET(`/media/${target.id}/references?limit=1`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(result)
  })

  test('keeps published-only fields and reordered draft rows in the same editor field order', async ({
    payload,
  }) => {
    const target = await createAsset(payload, 'Ordered states')
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: {
        title: 'Ordered gallery',
        _status: 'published',
        hero: target.id,
        gallery: [{ image: target.id }, { image: target.id }],
      },
    })
    const reversedGallery = [...article.gallery!].reverse()
    await payload.update({
      collection: 'articles',
      id: article.id,
      draft: true,
      overrideAccess: true,
      data: { hero: null, localizedImage: target.id, gallery: reversedGallery },
    })
    const result = await payload.findReferenceOccurrences({
      collection: 'media',
      id: target.id,
      locale: 'en',
      overrideAccess: true,
      source: { type: 'collection', collection: 'articles', id: article.id },
    })
    expect(result.docs.map(({ schemaPath, statuses }) => [schemaPath, statuses])).toEqual([
      ['hero', ['published']],
      ['localizedImage', ['draft']],
      ['gallery.image', ['draft', 'published']],
      ['gallery.image', ['draft', 'published']],
    ])
    expect(result.docs.slice(2).map((row) => row.locator.anchors[0]?.id)).toEqual(
      reversedGallery.map((row) => row.id),
    )
  })

  test('browses a source without loading all its occurrence rows', async ({ payload }) => {
    const target = await createAsset(payload, 'Many uses')
    await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: {
        _status: 'published',
        title: 'Photo gallery',
        gallery: Array.from({ length: 24 }, () => ({ image: target.id })),
      },
    })
    const reads = vi.spyOn(payload.db, 'find')
    try {
      const result = await payload.findReferences({
        collection: 'media',
        id: target.id,
        limit: 1,
        overrideAccess: true,
      })
      expect(result).toMatchObject({ totalDocs: 1, totalOccurrences: 24 })
      const registryReads = reads.mock.results.filter(
        (_result, index) => reads.mock.calls[index]?.[0].collection === 'payload-references',
      )
      for (const read of registryReads) {
        expect((await read.value).docs.length).toBeLessThan(24)
      }
    } finally {
      reads.mockRestore()
    }
  })

  test('excludes private documents and private fields from visible groups and totals', async ({
    payload,
  }) => {
    const target = await createAsset(payload, 'Read permissions')
    for (const data of [
      { title: 'Private article', privateArticle: true, hero: target.id },
      { title: 'Private field', privateImage: target.id },
      { title: 'Visible article', hero: target.id, privateImage: target.id },
    ]) {
      await payload.create({
        collection: 'articles',
        data: { ...data, _status: 'published' },
        overrideAccess: true,
      })
    }
    const result = await payload.findReferences({
      collection: 'media',
      id: target.id,
      limit: 1,
      overrideAccess: false,
    })
    expect(result).toMatchObject({
      totalDocs: 1,
      totalOccurrences: 1,
      docs: [{ displayValue: 'Visible article', occurrenceCount: 1 }],
    })
  })

  test('previews then replaces only the selected occurrence in the saved source', async ({
    payload,
  }) => {
    const target = await createAsset(payload, 'Original')
    const replacement = await createAsset(payload, 'Replacement')
    const article = await payload.create({
      collection: 'articles',
      data: {
        _status: 'published',
        title: 'Selected references',
        hero: target.id,
        gallery: [{ image: target.id }],
      },
      overrideAccess: true,
    })
    const from = { collection: 'media' as const, id: target.id }
    const source = { type: 'collection' as const, collection: 'articles' as const, id: article.id }
    const occurrences = await payload.findReferenceOccurrences({
      ...from,
      source,
      overrideAccess: true,
    })
    const location = occurrences.docs.find(({ schemaPath }) => schemaPath === 'gallery.image')
    expect(location).toBeDefined()
    const options = {
      from,
      to: { collection: 'media' as const, id: replacement.id },
      overrideAccess: true,
      selections: [
        { source, status: 'published' as const, occurrenceKeys: [location!.occurrenceKey] },
      ],
    }
    const read = () =>
      payload.findByID({ collection: 'articles', id: article.id, depth: 0, overrideAccess: true })
    expect(await payload.replaceReferences(options)).toMatchObject({
      results: [{ status: 'preview', count: 1 }],
    })
    expect(await read()).toMatchObject({ hero: target.id, gallery: [{ image: target.id }] })
    const result = await payload.replaceReferences({ ...options, dryRun: false })
    const unsupported = {
      status: 'conflict',
      count: 0,
      message: expect.stringContaining('transactions'),
    }
    expect(result.results).toMatchObject([
      supportsReplacement ? { status: 'updated', count: 1 } : unsupported,
    ])
    expect(await read()).toMatchObject({
      title: 'Selected references',
      hero: target.id,
      gallery: [{ image: supportsReplacement ? replacement.id : target.id }],
    })
    expect(await payload.replaceReferences({ ...options, dryRun: false })).toMatchObject({
      results: [supportsReplacement ? { status: 'unchanged', count: 0 } : unsupported],
    })
  })

  test('keeps an independent draft and batches all selected locations in its source', async ({
    payload,
  }) => {
    const target = await createAsset(payload, 'Draft original')
    const replacement = await createAsset(payload, 'Draft replacement')
    const from = { collection: 'media' as const, id: target.id }
    const to = { collection: 'media' as const, id: replacement.id }
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: { _status: 'published', title: 'Published article', hero: target.id },
    })
    const source = { type: 'collection' as const, collection: 'articles' as const, id: article.id }
    await payload.update({
      collection: 'articles',
      id: article.id,
      draft: true,
      overrideAccess: true,
      data: { title: 'Draft article', gallery: [{ image: target.id }] },
    })
    const options = { dryRun: false, from, to, overrideAccess: true }
    expect(
      await payload.replaceReferences({
        ...options,
        selections: [{ source, status: 'published' }],
      }),
    ).toMatchObject({ results: [{ status: 'conflict', count: 0 }] })
    const draftResult = await payload.replaceReferences({
      ...options,
      selections: [{ source, status: 'draft' }],
    })
    expect(draftResult).toMatchObject({
      results: [
        supportsReplacement ? { status: 'updated', count: 2 } : { status: 'conflict', count: 0 },
      ],
    })
    const read = { collection: 'articles' as const, depth: 0, id: article.id, overrideAccess: true }
    expect(await payload.findByID(read)).toMatchObject({
      title: 'Published article',
      hero: target.id,
    })
    expect(await payload.findByID({ ...read, draft: true })).toMatchObject({
      title: 'Draft article',
      hero: supportsReplacement ? replacement.id : target.id,
      gallery: [{ image: supportsReplacement ? replacement.id : target.id }],
    })
  })

  test('keeps a removed location unchanged and applies a separate selected global', async ({
    payload,
    restClient,
  }) => {
    const target = await createAsset(payload, 'Stale original')
    const replacement = await createAsset(payload, 'Stale replacement')
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: { _status: 'published', title: 'Removed location', hero: target.id },
    })
    const from = { collection: 'media' as const, id: target.id }
    const source = { type: 'collection' as const, collection: 'articles' as const, id: article.id }
    const { docs } = await payload.findReferenceOccurrences({
      ...from,
      source,
      overrideAccess: true,
    })
    await payload.update({
      collection: 'articles',
      id: article.id,
      data: { hero: null },
      overrideAccess: true,
    })
    await payload.updateGlobal({
      slug: 'settings',
      data: { logo: target.id },
      overrideAccess: true,
    })
    await restClient.login({ slug: 'users' })
    const response = await restClient.POST(`/media/${target.id}/references/replace`, {
      body: JSON.stringify({
        dryRun: false,
        selections: [
          { source, status: 'published', occurrenceKeys: [docs[0]!.occurrenceKey] },
          { source: { type: 'global', global: 'settings' }, status: 'published' },
        ],
        to: { collection: 'media', id: replacement.id },
      }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      results: [
        { status: 'conflict', count: 0 },
        supportsReplacement ? { status: 'updated', count: 1 } : { status: 'conflict', count: 0 },
      ],
    })
    expect(
      await payload.findGlobal({ slug: 'settings', depth: 0, overrideAccess: true }),
    ).toMatchObject({ logo: supportsReplacement ? replacement.id : target.id })
  })

  test('reports another editor’s lock in preview and apply and preserves the locked source', async ({
    payload,
  }) => {
    const {
      docs: [editor],
    } = await payload.find({ collection: 'users', limit: 1, overrideAccess: true })
    const target = await createAsset(payload, 'Locked original')
    const replacement = await createAsset(payload, 'Locked replacement')
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: { _status: 'published', title: 'Locked article', hero: target.id },
    })
    const lock = await payload.create({
      collection: 'payload-locked-documents',
      overrideAccess: true,
      data: {
        document: { relationTo: 'articles', value: article.id },
        user: { relationTo: 'users', value: editor!.id },
      },
    })
    const options = {
      from: { collection: 'media' as const, id: target.id },
      to: { collection: 'media' as const, id: replacement.id },
      overrideAccess: true,
      selections: [
        {
          source: { collection: 'articles' as const, id: article.id, type: 'collection' as const },
          status: 'published' as const,
        },
      ],
    }
    for (const dryRun of [true, false]) {
      expect(await payload.replaceReferences({ ...options, dryRun })).toMatchObject({
        results: [{ status: 'locked', count: 0 }],
      })
    }
    expect(
      await payload.findByID({
        id: lock.id,
        collection: 'payload-locked-documents',
        overrideAccess: true,
      }),
    ).toMatchObject({ id: lock.id })
    expect(
      await payload.findByID({
        id: article.id,
        collection: 'articles',
        depth: 0,
        overrideAccess: true,
      }),
    ).toMatchObject({ hero: target.id })
  })

  test('requires update access to every selected field even when its value is readable', async ({
    payload,
    restClient,
  }) => {
    const original = await createAsset(payload, 'Read-only original')
    const replacement = await createAsset(payload, 'Read-only replacement')
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: {
        title: 'Shared source',
        hero: original.id,
        readOnlyImage: original.id,
        _status: 'published',
      },
    })
    await restClient.login({ slug: 'users', credentials: regularUser })
    const source = { collection: 'articles', id: article.id, type: 'collection' }
    const locations = await restClient.GET(
      `/media/${original.id}/references/occurrences?sourceCollection=articles&sourceID=${article.id}&sourceType=collection`,
    )
    expect((await locations.json()).docs).toEqual(
      expect.arrayContaining([expect.objectContaining({ schemaPath: 'readOnlyImage' })]),
    )
    for (const dryRun of [true, false]) {
      const response = await restClient.POST(`/media/${original.id}/references/replace`, {
        body: JSON.stringify({
          dryRun,
          selections: [{ source, status: 'published' }],
          to: { collection: 'media', id: replacement.id },
        }),
      })
      expect(await response.json()).toMatchObject({ results: [{ status: 'denied', count: 0 }] })
    }
    expect(
      await payload.findByID({
        id: article.id,
        collection: 'articles',
        depth: 0,
        overrideAccess: true,
      }),
    ).toMatchObject({ hero: original.id, readOnlyImage: original.id })
  })

  test('leaves a source unchanged when the original and replacement targets are identical', async ({
    payload,
  }) => {
    const original = await createAsset(payload, 'Identical target')
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: { title: 'Published source', hero: original.id, _status: 'published' },
    })
    await payload.update({
      collection: 'articles',
      id: article.id,
      draft: true,
      overrideAccess: true,
      data: { title: 'Independent draft' },
    })
    const target = { collection: 'media' as const, id: original.id }
    const result = await payload.replaceReferences({
      from: target,
      to: target,
      dryRun: false,
      overrideAccess: true,
      selections: [
        {
          source: { type: 'collection', collection: 'articles', id: article.id },
          status: 'published',
        },
      ],
    })
    expect(result.results).toMatchObject([{ status: 'unchanged', count: 0 }])
  })

  test('rejects a stale unanchored upload key when an identical sibling moves into its position', async ({
    payload,
  }) => {
    const asset = await createAsset(payload, 'Duplicate original')
    const replacement = await createAsset(payload, 'Duplicate replacement')
    const from = { collection: 'media' as const, id: asset.id }
    const article = await payload.create({
      collection: 'articles',
      overrideAccess: true,
      data: {
        title: 'Duplicates',
        _status: 'published',
        body: richTextUploads([asset.id, asset.id]),
      },
    })
    const source = { type: 'collection' as const, collection: 'articles' as const, id: article.id }
    const { docs } = await payload.findReferenceOccurrences({
      ...from,
      source,
      overrideAccess: true,
    })
    expect(docs).toHaveLength(2)
    const first = docs.find(({ locator }) => locator.path.includes(0))!
    await payload.update({
      collection: 'articles',
      id: article.id,
      overrideAccess: true,
      data: { _status: 'published', body: richTextUploads([asset.id]) },
    })
    const options = {
      from,
      to: { collection: 'media' as const, id: replacement.id },
      overrideAccess: true,
      selections: [{ source, status: 'published' as const, occurrenceKeys: [first.occurrenceKey] }],
    }
    expect((await payload.replaceReferences(options)).results).toMatchObject([
      { status: 'conflict', count: 0 },
    ])
    expect(
      (
        await payload.findByID({
          collection: 'articles',
          id: article.id,
          depth: 0,
          overrideAccess: true,
        })
      ).body,
    ).toMatchObject({ root: { children: [{ value: asset.id }] } })
    const fresh = await payload.findReferenceOccurrences({ ...from, source, overrideAccess: true })
    const current = {
      ...options,
      selections: [
        { source, status: 'published' as const, occurrenceKeys: [fresh.docs[0]!.occurrenceKey] },
      ],
    }
    expect((await payload.replaceReferences(current)).results).toMatchObject([
      { status: 'preview', count: 1 },
    ])
    expect((await payload.replaceReferences({ ...current, dryRun: false })).results).toMatchObject([
      supportsReplacement ? { status: 'updated', count: 1 } : { status: 'conflict', count: 0 },
    ])
    expect((await payload.replaceReferences({ ...current, dryRun: false })).results).toMatchObject([
      { status: supportsReplacement ? 'unchanged' : 'conflict', count: 0 },
    ])
  })

  test.options(
    'rechecks the original target before writing each selected source',
    { db: (db) => db !== 'd1' },
    async ({ payload }) => {
      const original = await createAsset(payload, 'Removed between sources')
      const replacement = await createAsset(payload, 'Remaining replacement')
      const articles: Article[] = []
      for (const title of ['First embedded use', 'Second embedded use']) {
        articles.push(
          await payload.create({
            collection: 'articles',
            overrideAccess: true,
            data: { title, _status: 'published', body: richTextUploads([original.id]) },
          }),
        )
      }
      const hooks = payload.collections.articles.config.hooks.afterChange
      const previous = [...hooks]
      hooks.push(async ({ doc, req }) => {
        if (doc.id === articles[0]!.id) {
          await payload.delete({
            collection: 'media',
            id: original.id,
            confirmReferences: true,
            overrideAccess: true,
            req,
          })
        }
      })
      try {
        const result = await payload.replaceReferences({
          from: { collection: 'media', id: original.id },
          to: { collection: 'media', id: replacement.id },
          overrideAccess: true,
          dryRun: false,
          selections: articles.map(({ id }) => ({
            source: { collection: 'articles', id, type: 'collection' },
            status: 'published',
          })),
        })
        expect(result.results).toMatchObject([
          { status: 'updated', count: 1 },
          { status: 'denied', count: 0 },
        ])
        const stored = await payload.db.findOne({
          collection: 'articles',
          where: { id: { equals: articles[1]!.id } },
        })
        expect(stored).toMatchObject({ body: { root: { children: [{ value: original.id }] } } })
      } finally {
        hooks.splice(0, hooks.length, ...previous)
      }
    },
  )

  test('requires both targets to be readable before replacing a source', async ({ payload }) => {
    const replacement = await createAsset(payload, 'Replacement')
    const target = await createAsset(payload, 'Removed')
    await payload.delete({
      collection: 'media',
      id: target.id,
      confirmReferences: true,
      overrideAccess: true,
    })
    await expect(
      payload.replaceReferences({
        from: { collection: 'media', id: target.id },
        to: { collection: 'media', id: replacement.id },
        overrideAccess: true,
        dryRun: false,
        selections: [{ source: { type: 'global', global: 'settings' }, status: 'published' }],
      }),
    ).rejects.toMatchObject({ status: 404 })
  })
})
