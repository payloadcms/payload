import type { Payload } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser, regularUser } from '../credentials.js'
import { getCurrentDatabaseAdapter } from '../dbAdapters.js'

async function getSharedPhoto({ payload }: { payload: Payload }) {
  const { docs } = await payload.find({
    overrideAccess: true,
    collection: 'assets',
    where: { title: { equals: 'Field atlas photograph' } },
  })
  expect(docs).toHaveLength(1)
  return docs[0]!
}

test.suite('Tenant and locale reference examples', { config: './config.ts' }, () => {
  test('shows both tenant names to the shared library editor and only authorized sources, counts and occurrences to tenant editors', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    for (const [email, tenantNames] of [
      [devUser.email, ['North Studio', 'South Studio']],
      [regularUser.email, ['North Studio']],
      ['south@payloadcms.com', ['South Studio']],
    ] as const) {
      const {
        docs: [user],
      } = await payload.find({
        overrideAccess: true,
        collection: 'users',
        where: { email: { equals: email } },
      })
      const options = {
        collection: 'assets' as const,
        id: photo.id,
        overrideAccess: false,
        user,
        locale: 'en' as const,
      }
      const groups = await payload.findReferences(options)
      expect(groups.totalDocs).toBe(tenantNames.length + 1)
      const shared = groups.docs.find((group) => group.displayValue === 'Shared survey index')
      expect(shared?.tenants?.map(({ label }) => label).sort()).toEqual(tenantNames)
      expect(
        groups.docs
          .filter((group) => group !== shared)
          .flatMap(({ tenants }) => tenants?.map(({ label }) => label) ?? [])
          .sort(),
      ).toEqual(tenantNames)
      expect(groups.totalOccurrences).toBe(
        groups.docs.reduce((sum, group) => sum + group.occurrenceCount, 0),
      )
      for (const group of groups.docs) {
        const uses = await payload.findReferenceOccurrences({
          ...options,
          source: group.source,
          limit: 100,
        })
        expect(uses.totalDocs).toBe(group.occurrenceCount)
      }
    }
  })

  test('discovers French-only sources from English and counts shared locations once across locales', async ({
    payload,
  }) => {
    const target = await payload.create({
      collection: 'media',
      data: { title: 'Locale coverage' },
      overrideAccess: true,
    })
    const first = await payload.create({
      collection: 'articles',
      locale: 'fr',
      data: { title: 'French only', localizedImage: target.id, _status: 'published' },
      overrideAccess: true,
    })
    const shared = await payload.create({
      collection: 'articles',
      data: { title: 'Shared hero', hero: target.id, _status: 'published' },
      overrideAccess: true,
    })
    await payload.update({
      collection: 'articles',
      id: shared.id,
      locale: 'fr',
      data: { _status: 'published' },
      overrideAccess: true,
    })
    const args = {
      collection: 'media' as const,
      id: target.id,
      locale: 'en' as const,
      overrideAccess: true,
    }
    expect((await payload.findReferences(args)).docs.map((g) => g.source)).not.toContainEqual({
      type: 'collection',
      collection: 'articles',
      id: first.id,
    })
    const groups = await payload.findReferences({ ...args, includeLocaleSummary: true })
    expect(groups.totalOccurrences).toBe(2)
    expect(
      groups.docs.find((g) => g.source.type === 'collection' && g.source.id === first.id),
    ).toMatchObject({ occurrenceCount: 1, locales: [{ code: 'fr', count: 1, localizedCount: 1 }] })
    expect(
      groups.docs.find((g) => g.source.type === 'collection' && g.source.id === shared.id),
    ).toMatchObject({
      occurrenceCount: 1,
      locales: [
        { code: 'en', count: 1, localizedCount: 0 },
        { code: 'fr', count: 1, localizedCount: 0 },
      ],
    })
  })

  test('omits unavailable locales and enforces target access before advertising a locale', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    const args = {
      collection: 'assets' as const,
      id: photo.id,
      locale: 'en' as const,
      includeLocaleSummary: true,
    }
    const {
      docs: [user],
    } = await payload.find({
      collection: 'users',
      overrideAccess: true,
      where: { email: { equals: regularUser.email } },
    })
    const { access } = payload.collections.assets.config
    const read = access.read
    const { localization } = payload.config
    if (!localization) {
      throw new Error('The references fixture requires localization.')
    }
    const filter = localization.filterAvailableLocales
    try {
      access.read = (args) => (args.req.locale === 'fr' ? false : read(args))
      const restricted = await payload.findReferences({ ...args, overrideAccess: false, user })
      expect(restricted.docs.map((row) => row.displayValue).sort()).toEqual([
        'Mountain field guide',
        'Shared survey index',
      ])
      expect(restricted.docs.flatMap((row) => row.locales?.map((locale) => locale.code))).toEqual([
        'en',
        'en',
      ])
      access.read = read
      localization.filterAvailableLocales = ({ locales }) =>
        locales.filter((locale) => locale.code === 'en')
      const filtered = await payload.findReferences({ ...args, overrideAccess: true })
      expect(filtered.docs.flatMap((row) => row.locales?.map((locale) => locale.code))).toEqual([
        'en',
        'en',
        'en',
      ])
    } finally {
      access.read = read
      localization.filterAvailableLocales = filter
    }
  })

  test('resolves configured field labels inside Lexical blocks, tabs and localized fields', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    const groups = await payload.findReferences({
      collection: 'assets',
      id: photo.id,
      overrideAccess: true,
    })
    const mountain = groups.docs.find((group) => group.displayValue === 'Mountain field guide')!
    const { docs } = await payload.findReferenceOccurrences({
      collection: 'assets',
      id: photo.id,
      locale: 'en',
      overrideAccess: true,
      source: mountain.source,
      limit: 100,
    })
    expect(docs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          schemaPath: 'translatedAsset',
          fieldLabels: ['Edition artwork'],
        }),
        expect.objectContaining({
          schemaPath: 'body.image',
          fieldLabels: ['Body', 'Lead photograph'],
        }),
        expect.objectContaining({ schemaPath: 'body.image', fieldLabels: ['Body', 'Cited work'] }),
        expect.objectContaining({ schemaPath: 'details.lead', fieldLabels: ['Details', 'Lead'] }),
      ]),
    )
  })

  test('pages uses in editor field order and reads Lexical children from first to last', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    const options = {
      collection: 'assets' as const,
      id: photo.id,
      locale: 'en' as const,
      overrideAccess: true,
    }
    const groups = await payload.findReferences(options)
    const source = groups.docs.find(
      ({ displayValue }) => displayValue === 'Mountain field guide',
    )!.source
    const first = await payload.findReferenceOccurrences({ ...options, source, limit: 4 })
    const rows = [...first.docs]
    for (let page = 2; page <= first.totalPages; page++) {
      const next = await payload.findReferenceOccurrences({ ...options, source, limit: 4, page })
      rows.push(...next.docs)
    }
    const paths = rows.map((row) => row.schemaPath)
    expect(paths.slice(0, 8)).toEqual([
      'portrait',
      'downloads',
      'related',
      'relatedMany',
      'mixed',
      'mixedMany',
      'mixedUpload',
      'mixedUploads',
    ])
    expect(paths.slice(-10)).toEqual([
      'credits.artwork',
      'details.lead',
      'layout.gallery.slides.image',
      'body.doc',
      'body.image',
      'body',
      'body.credit',
      'body.image',
      'body.slides.image',
      'translatedBody',
    ])
    expect(
      rows.filter((row) => row.schemaPath === 'body.image').map((row) => row.fieldLabels?.at(-1)),
    ).toEqual(['Cited work', 'Lead photograph'])
    expect(new Set(rows.map((row) => row.occurrenceKey)).size).toBe(first.totalDocs)
  })

  test('indexes single, many, polymorphic, nested and localized fields, plus each distinct Lexical use', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    const {
      docs: [edition],
    } = await payload.find({
      overrideAccess: true,
      collection: 'editions',
      where: { title: { equals: 'Mountain field guide' } },
    })
    const source = { type: 'collection' as const, collection: 'editions' as const, id: edition!.id }
    const options = {
      collection: 'assets' as const,
      id: photo.id,
      source,
      overrideAccess: true,
      limit: 100,
    }
    const uses = await payload.findReferenceOccurrences({ ...options, locale: 'en' })
    const schemas = uses.docs.map(({ schemaPath }) => schemaPath)
    expect(schemas).toEqual(
      expect.arrayContaining([
        'portrait',
        'downloads',
        'related',
        'relatedMany',
        'mixed',
        'mixedMany',
        'mixedUpload',
        'mixedUploads',
        'translatedAsset',
        'translatedAssets',
        'translatedRelated',
        'translatedRelatedMany',
        'translatedMixed',
        'translatedMixedMany',
        'translatedMixedUpload',
        'translatedMixedUploads',
        'layout.gallery.slides.image',
        'credits.artwork',
        'details.lead',
        'body',
        'body.doc',
        'body.image',
        'body.credit',
        'body.slides.image',
      ]),
    )
    const lexicalPaths = uses.docs
      .filter(({ schemaPath }) => schemaPath.startsWith('body'))
      .map(({ locator }) => locator.path.join('.'))
    expect(lexicalPaths).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/children\.\d+\.value$/),
        expect.stringMatching(/fields\.doc\.value$/),
        expect.stringMatching(/fields\.credit$/),
        expect.stringMatching(/fields\.slides\.0\.image$/),
      ]),
    )
    const blockImages = uses.docs.filter((row) => row.schemaPath === 'body.image')
    expect(blockImages).toHaveLength(2)
    expect(
      blockImages
        .map((row) => row.locator.path.filter((segment) => segment === 'children').length)
        .sort(),
    ).toEqual([1, 2])
    expect(new Set(lexicalPaths).size).toBe(lexicalPaths.length)
    const french = await payload.findReferenceOccurrences({ ...options, locale: 'fr' })
    expect(
      french.docs
        .filter((row) => row.locale)
        .map((row) => row.schemaPath)
        .sort(),
    ).toEqual([
      'translatedAsset',
      'translatedBody.credit',
      'translatedMixedMany',
      'translatedMixedUploads',
      'translatedRelatedMany',
    ])
    expect(french.docs.every((row) => !row.locale || row.locale === 'fr')).toBe(true)
    expect(uses.docs.every((row) => !row.locale || row.locale === 'en')).toBe(true)
  })

  test('tracks a PDF, an audio upload and a regular document', async ({ payload }) => {
    for (const [title, mimeType, expected] of [
      ['Field guide PDF', 'application/pdf', ['downloads', 'mixedMany', 'body']],
      ['Mountain field recording', 'audio/mpeg', ['downloads', 'body']],
    ] as const) {
      const {
        docs: [asset],
      } = await payload.find({
        overrideAccess: true,
        collection: 'assets',
        where: { title: { equals: title } },
      })
      expect(asset?.mimeType).toBe(mimeType)
      const options = { collection: 'assets' as const, id: asset!.id, overrideAccess: true }
      const groups = await payload.findReferences(options)
      const mountain = groups.docs.find((group) => group.displayValue === 'Mountain field guide')!
      const rows = await payload.findReferenceOccurrences({
        ...options,
        source: mountain.source,
        limit: 100,
      })
      expect(rows.docs.map((row) => row.schemaPath)).toEqual(expect.arrayContaining([...expected]))
    }
    const {
      docs: [topic],
    } = await payload.find({
      overrideAccess: true,
      collection: 'topics',
      where: { title: { equals: 'Field ecology' } },
    })
    const groups = await payload.findReferences({
      collection: 'topics',
      id: topic!.id,
      overrideAccess: true,
    })
    expect(groups.totalDocs).toBe(2)
    const mountain = groups.docs.find((group) => group.displayValue === 'Mountain field guide')!
    const rows = await payload.findReferenceOccurrences({
      collection: 'topics',
      id: topic!.id,
      source: mountain.source,
      overrideAccess: true,
    })
    expect(rows.docs.map((row) => row.schemaPath)).toEqual(
      expect.arrayContaining(['body', 'mixedMany', 'translatedMixedMany']),
    )
  })

  test('protects a private target and direct occurrence requests for a private source', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    const {
      docs: [southern],
    } = await payload.find({
      collection: 'editions',
      overrideAccess: true,
      where: { title: { equals: 'Coastal field guide' } },
    })
    const {
      docs: [recording],
    } = await payload.find({
      collection: 'assets',
      overrideAccess: true,
      where: { title: { equals: 'Mountain field recording' } },
    })
    const {
      docs: [north],
    } = await payload.find({
      collection: 'users',
      overrideAccess: true,
      where: { email: { equals: regularUser.email } },
    })
    const {
      docs: [south],
    } = await payload.find({
      collection: 'users',
      overrideAccess: true,
      where: { email: { equals: 'south@payloadcms.com' } },
    })
    const uses = await payload.findReferenceOccurrences({
      collection: 'assets',
      id: photo.id,
      overrideAccess: false,
      user: north,
      source: { type: 'collection', collection: 'editions', id: southern!.id },
    })
    expect(uses.totalDocs).toBe(0)
    await expect(
      payload.findReferences({
        collection: 'assets',
        id: recording!.id,
        overrideAccess: false,
        user: south,
      }),
    ).rejects.toMatchObject({ status: 404 })
  })

  test('scopes replacement to the selected tenant, localized polymorphic occurrence and language', async ({
    payload,
  }) => {
    const photo = await getSharedPhoto({ payload })
    const {
      docs: [pdf],
    } = await payload.find({
      overrideAccess: true,
      collection: 'assets',
      where: { title: { equals: 'Field guide PDF' } },
    })
    const {
      docs: [user],
    } = await payload.find({
      overrideAccess: true,
      collection: 'users',
      where: { email: { equals: regularUser.email } },
    })
    const options = {
      collection: 'assets' as const,
      id: photo.id,
      locale: 'fr' as const,
      overrideAccess: false,
      user,
    }
    const { docs: groups } = await payload.findReferences(options)
    const mountain = groups.find((group) => group.displayValue === 'Mountain field guide')!.source
    const {
      docs: [coast],
    } = await payload.find({
      collection: 'editions',
      overrideAccess: true,
      where: { title: { equals: 'Coastal field guide' } },
    })
    const { docs: rows } = await payload.findReferenceOccurrences({
      ...options,
      source: mountain,
      limit: 100,
    })
    const selection = rows.find((row) => row.schemaPath === 'translatedMixedMany')!
    const replace = {
      from: { collection: 'assets' as const, id: photo.id },
      to: { collection: 'assets' as const, id: pdf!.id },
      overrideAccess: false,
      user,
      selections: [
        {
          source: mountain,
          status: 'published' as const,
          locale: 'fr' as const,
          occurrenceKeys: [selection.occurrenceKey],
        },
        {
          source: { type: 'collection' as const, collection: 'editions' as const, id: coast!.id },
          status: 'published' as const,
          locale: 'fr' as const,
        },
      ],
    }
    expect(await payload.replaceReferences({ ...replace, dryRun: true })).toMatchObject({
      count: 1,
      results: [{ status: 'preview' }, { count: 0, status: 'denied' }],
    })
    const supportsReplacement = getCurrentDatabaseAdapter() !== 'd1'
    expect(await payload.replaceReferences({ ...replace, dryRun: false })).toMatchObject({
      count: supportsReplacement ? 1 : 0,
      results: [
        { status: supportsReplacement ? 'updated' : 'conflict' },
        { count: 0, status: 'denied' },
      ],
    })
    const english = await payload.findReferenceOccurrences({
      ...options,
      locale: 'en',
      source: mountain,
      limit: 100,
    })
    expect(english.docs.some((row) => row.schemaPath === 'translatedMixedMany')).toBe(true)
    const french = await payload.findReferenceOccurrences({
      ...options,
      source: mountain,
      limit: 100,
    })
    expect(french.docs.some((row) => row.schemaPath === 'translatedMixedMany')).toBe(
      !supportsReplacement,
    )
    expect(
      await payload.findByID({
        collection: 'editions',
        id: coast!.id,
        depth: 0,
        locale: 'fr',
        overrideAccess: true,
      }),
    ).toMatchObject({ translatedAsset: photo.id })
  })
})
