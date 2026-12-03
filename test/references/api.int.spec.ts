import { BasePayload, buildConfig } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { getCurrentDatabaseAdapter } from '../dbAdapters.js'

const canApply = getCurrentDatabaseAdapter() !== 'd1'
const expectedApply = canApply
  ? { count: 1, status: 'updated' }
  : { count: 0, message: expect.stringMatching(/transaction/i), status: 'conflict' }

test.suite('Reference API surfaces', { config: './config.ts' }, () => {
  test('keeps the registry and reference endpoints out of a site that has not opted in', async ({
    config,
  }) => {
    const regular = await buildConfig({
      secret: config.secret,
      db: config.db,
      collections: [
        { slug: 'media', fields: [] },
        {
          slug: 'articles',
          fields: [{ name: 'cover', type: 'relationship', relationTo: 'media' }],
        },
      ],
    })
    expect(regular.collections.map(({ slug }) => slug)).not.toContain('payload-references')
    const images = regular.collections.find(({ slug }) => slug === 'media')
    const endpoints = Array.isArray(images?.endpoints) ? images.endpoints : []
    expect(endpoints.some(({ path }) => path.includes('/references'))).toBe(false)
  })

  test('reports an unsupported adapter when a collection enables references', async ({
    config,
  }) => {
    const app = new BasePayload()
    const unsupportedConfig = {
      ...config,
      db: {
        ...config.db,
        init: (args: Parameters<typeof config.db.init>[0]) => {
          const db = config.db.init(args)
          delete db.writeReferenceRows
          return db
        },
      },
      typescript: { ...config.typescript, autoGenerate: false },
    }
    await expect(
      app
        .init({ config: unsupportedConfig, disableDBConnect: true, disableOnInit: true })
        .then(() => undefined),
    ).rejects.toThrow(/writeReferenceRows/)
  })

  test('queries visible source groups and exact occurrences through GraphQL', async ({
    payload,
    restClient,
  }) => {
    const {
      docs: [cover],
    } = await payload.find({
      collection: 'media',
      where: { title: { equals: 'Field notes cover' } },
    })
    const {
      docs: [article],
    } = await payload.find({
      collection: 'articles',
      where: { title: { equals: 'Field notes' } },
    })
    const response = await restClient.GRAPHQL_POST({
      body: JSON.stringify({
        query: `query Uses($id: JSON!, $source: ReferenceSourceInput!) {
          references(collection: "media", id: $id, includeLocaleSummary: true) {
            totalDocs totalOccurrences docs { displayValue occurrenceCount locales { code count localizedCount } source { type } tenants { label } }
          }
          referenceOccurrences(collection: "media", id: $id, source: $source) {
            totalOccurrences docs { fieldLabels schemaPath occurrenceKey }
          }
        }`,
        variables: {
          id: cover!.id,
          source: { collection: 'articles', id: article!.id, type: 'collection' },
        },
      }),
    })
    const result = await response.json()
    expect(result.errors).toBeUndefined()
    expect(result.data.references).toMatchObject({ totalDocs: 4, totalOccurrences: 8 })
    expect(result.data.references.docs).toContainEqual(
      expect.objectContaining({
        displayValue: 'Coastal field guide',
        locales: expect.arrayContaining([{ code: 'en', count: 1, localizedCount: 0 }]),
        tenants: [{ label: 'South Studio' }],
      }),
    )
    expect(result.data.referenceOccurrences.totalOccurrences).toBe(3)
    expect(result.data.referenceOccurrences.docs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ schemaPath: 'hero', occurrenceKey: expect.any(String) }),
        expect.objectContaining({ fieldLabels: ['Gallery', 'Image'], schemaPath: 'gallery.image' }),
      ]),
    )
  })

  test('previews a replacement through GraphQL without saving the change', async ({
    payload,
    restClient,
  }) => {
    const { docs } = await payload.find({ collection: 'media', sort: 'title' })
    const [replacement, original] = docs
    await restClient.login({ slug: 'users', credentials: devUser })
    const response = await restClient.GRAPHQL_POST({
      body: JSON.stringify({
        query: `mutation Preview($from: ReferenceTargetInput!, $to: ReferenceTargetInput!) {
          replaceReferences(from: $from, to: $to, selections: [
            { source: { type: global, global: "settings" }, status: published }
          ]) { count dryRun results { sourceStatus status count } }
        }`,
        variables: {
          from: { collection: 'media', id: original!.id },
          to: { collection: 'media', id: replacement!.id },
        },
      }),
    })
    const result = await response.json()
    expect(result.errors).toBeUndefined()
    expect(result.data.replaceReferences).toEqual({
      count: 1,
      dryRun: true,
      results: [{ count: 1, sourceStatus: 'published', status: 'preview' }],
    })
    const settings = await payload.findGlobal({ slug: 'settings', depth: 0 })
    expect(settings.logo).toBe(original!.id)
  })

  test('applies a selected global replacement through the REST endpoint', async ({
    payload,
    restClient,
  }) => {
    const {
      docs: [replacement, original],
    } = await payload.find({ collection: 'media', sort: 'title' })
    await restClient.login({ slug: 'users', credentials: devUser })
    const response = await restClient.POST(`/media/${original!.id}/references/replace`, {
      body: JSON.stringify({
        to: { collection: 'media', id: replacement!.id },
        selections: [{ source: { type: 'global', global: 'settings' }, status: 'published' }],
        dryRun: false,
      }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      count: expectedApply.count,
      dryRun: false,
      results: [expectedApply],
    })
    expect(await payload.findGlobal({ slug: 'settings', depth: 0 })).toMatchObject({
      logo: canApply ? replacement!.id : original!.id,
    })
  })

  test('reindexes existing content through the CLI and reports the result', async ({ cli }) => {
    const output = await cli('references:reindex --batch-size 1 --json')
    expect(JSON.parse(output.stdout)).toMatchObject({
      command: 'references:reindex',
      result: { failed: 0, processed: expect.any(Number) },
      success: true,
    })
  }, 60000)

  test('counts only explicitly stored locales and replaces the selected locale', async ({
    payload,
  }) => {
    const {
      docs: [replacement, original],
    } = await payload.find({ collection: 'media', sort: 'title' })
    const article = await payload.create({
      collection: 'articles',
      locale: 'en',
      overrideAccess: true,
      data: { title: 'Translated photo', localizedImage: original!.id, _status: 'published' },
    })
    const source = { collection: 'articles' as const, id: article.id, type: 'collection' as const }
    const from = { collection: 'media' as const, id: original!.id }
    const readUses = (locale: 'en' | 'fr') =>
      payload.findReferenceOccurrences({ ...from, locale, source, overrideAccess: true })
    expect(
      await payload.db.findOne({
        collection: 'articles',
        locale: 'all',
        where: { id: { equals: article.id } },
      }),
    ).toMatchObject({ localizedImage: { en: original!.id } })
    const entries = await payload.db.find({
      collection: 'payload-references',
      where: {
        and: [{ sourceID: { equals: article.id } }, { schemaPath: { equals: 'localizedImage' } }],
      },
    })
    expect(entries.docs).toMatchObject([{ locale: 'en', targetID: original!.id }])
    expect((await readUses('en')).docs).toMatchObject([
      { schemaPath: 'localizedImage', locale: 'en' },
    ])
    expect((await readUses('fr')).totalDocs).toBe(0)
    await payload.update({
      collection: 'articles',
      id: article.id,
      locale: 'fr',
      overrideAccess: true,
      publishAllLocales: false,
      data: { localizedImage: original!.id, _status: 'published' },
    })
    const frenchUses = await readUses('fr')
    expect(frenchUses.docs).toMatchObject([
      { schemaPath: 'localizedImage', locale: 'fr', statuses: ['published'] },
    ])
    const result = await payload.replaceReferences({
      from,
      to: { collection: 'media', id: replacement!.id },
      selections: [
        {
          source,
          locale: 'fr',
          occurrenceKeys: [frenchUses.docs[0]!.occurrenceKey],
          status: 'published',
        },
      ],
      dryRun: false,
      overrideAccess: true,
    })
    expect(result.results).toMatchObject([expectedApply])
    const stored = await payload.findByID({
      collection: 'articles',
      id: article.id,
      locale: 'all',
      depth: 0,
      overrideAccess: true,
    })
    expect(stored.localizedImage).toEqual({
      en: original!.id,
      fr: canApply ? replacement!.id : original!.id,
    })
  })

  test('replaces only the selected image inside a Lexical block and preserves its surrounding content', async ({
    payload,
  }) => {
    const {
      docs: [replacement, original],
    } = await payload.find({ collection: 'media', sort: 'title' })
    const article = await payload.create({
      collection: 'articles',
      data: {
        title: 'Photo essay',
        _status: 'published',
        hero: original!.id,
        body: {
          root: {
            type: 'root',
            version: 1,
            direction: null,
            format: '',
            indent: 0,
            children: [
              {
                type: 'block',
                version: 2,
                format: '',
                fields: {
                  id: '670000000000000000000010',
                  blockType: 'photo',
                  blockName: 'Opening photo',
                  image: original!.id,
                },
              },
            ],
          },
        },
      },
      overrideAccess: true,
    })
    const from = { collection: 'media' as const, id: original!.id }
    const source = { type: 'collection' as const, collection: 'articles' as const, id: article.id }
    const uses = await payload.findReferenceOccurrences({ ...from, source, overrideAccess: true })
    const embedded = uses.docs.find(({ locator }) => locator.path.includes('body'))
    expect(embedded?.locator.path).toEqual(['body', 'root', 'children', 0, 'fields', 'image'])
    expect(
      await payload.replaceReferences({
        from,
        to: { collection: 'media', id: replacement!.id },
        selections: [{ source, status: 'published', occurrenceKeys: [embedded!.occurrenceKey] }],
        dryRun: false,
        overrideAccess: true,
      }),
    ).toMatchObject({ results: [expectedApply] })
    expect(
      await payload.findByID({ collection: 'articles', id: article.id, depth: 0 }),
    ).toMatchObject({
      hero: original!.id,
      body: {
        root: {
          children: [
            {
              fields: {
                image: canApply ? replacement!.id : original!.id,
                blockName: 'Opening photo',
              },
            },
          ],
        },
      },
    })
  })
})
