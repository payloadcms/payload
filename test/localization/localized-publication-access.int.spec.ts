import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  allFieldsLocalizedSlug,
  defaultLocale,
  globalWithDraftsSlug,
  localizedStatusSharedGlobalSlug,
  publicationAccessSlug,
  spanishLocale,
} from './shared.js'

test.suite('Localized publication access', { config: './config.ts' }, () => {
  test('should preserve inaccessible collection locales when unpublishing with locale all', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: publicationAccessSlug as any,
      data: { _status: 'published', title: 'filtered published' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    const updated = await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: {},
      locale: 'all',
      overrideAccess: true,
      unpublishAllLocales: true,
    })
    expect(updated._status.xx).toBe('published')

    const unpublished = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(unpublished._status[defaultLocale]).toBe('draft')
    expect(unpublished._status[spanishLocale]).toBe('draft')
    expect(unpublished._status.xx).toBe('published')
  })

  test('should preserve inaccessible global locales when unpublishing with locale all', async ({
    payload,
  }) => {
    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { _status: 'published', text: 'filtered published' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    const updated = await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: {},
      locale: 'all',
      overrideAccess: true,
      unpublishAllLocales: true,
    })
    expect(updated._status.xx).toBe('published')

    const unpublished = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(unpublished._status[defaultLocale]).toBe('draft')
    expect(unpublished._status[spanishLocale]).toBe('draft')
    expect(unpublished._status.xx).toBe('published')
  })

  test('should preserve inaccessible collection locales during an all-locale draft save', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: publicationAccessSlug as any,
      data: { _status: 'published', title: 'filtered published' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: {},
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const updated = await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { _status: 'draft' },
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })

    expect(updated._status[defaultLocale]).toBe('draft')
    expect(updated._status[spanishLocale]).toBe('draft')
    expect(updated._status.xx).toBe('published')
  })

  test('should preserve inaccessible global locales during an all-locale draft save', async ({
    payload,
  }) => {
    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { _status: 'published', text: 'filtered published' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: {},
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const updated = await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { _status: 'draft' },
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })

    expect(updated._status[defaultLocale]).toBe('draft')
    expect(updated._status[spanishLocale]).toBe('draft')
    expect(updated._status.xx).toBe('published')
  })

  test('should preserve live content and status of an inaccessible collection locale with a newer draft when publishing all locales', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: publicationAccessSlug as any,
      data: { _status: 'published', title: 'filtered live' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { title: 'english draft' },
      draft: true,
      locale: defaultLocale,
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { title: 'filtered draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: {},
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('published')
    expect(published._status[spanishLocale]).toBe('published')
    expect(published.title[defaultLocale]).toBe('english draft')
    expect(published._status.xx).toBe('published')
    expect(published.title.xx).toBe('filtered live')

    const latestDraft = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status[defaultLocale]).toBe('published')
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.title.xx).toBe('filtered draft')
  })

  test('should preserve live content and status of an inaccessible collection locale when publishAllLocales is triggered from a single locale', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: publicationAccessSlug as any,
      data: { _status: 'published', title: 'filtered live' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { title: 'filtered draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { title: 'english live' },
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('published')
    expect(published.title[defaultLocale]).toBe('english live')
    expect(published._status.xx).toBe('published')
    expect(published.title.xx).toBe('filtered live')

    const latestDraft = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.title.xx).toBe('filtered draft')
  })

  test('should not leak an unpublished draft of an inaccessible collection locale when publishing all locales', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: publicationAccessSlug as any,
      data: { title: 'filtered unpublished draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { title: { [defaultLocale]: 'english live' } },
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('published')
    expect(published.title[defaultLocale]).toBe('english live')
    expect(published._status.xx).not.toBe('published')
    expect(published.title?.xx).toBeFalsy()

    const latestDraft = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.title.xx).toBe('filtered unpublished draft')
  })

  test('should preserve live content and status of an inaccessible collection locale with a newer draft when unpublishing all locales', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: publicationAccessSlug as any,
      data: { _status: 'published', title: 'filtered live' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { _status: 'published', title: 'english live' },
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: { title: 'filtered draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: publicationAccessSlug as any,
      data: {},
      locale: 'all',
      overrideAccess: true,
      unpublishAllLocales: true,
    })

    const published = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('draft')
    expect(published._status.xx).toBe('published')
    expect(published.title.xx).toBe('filtered live')

    const latestDraft = await payload.findByID({
      id: doc.id,
      collection: publicationAccessSlug as any,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.title.xx).toBe('filtered draft')
  })

  test('should preserve live content and status of an inaccessible global locale with a newer draft when publishing all locales', async ({
    payload,
  }) => {
    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { _status: 'published', text: 'filtered live' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { text: 'english draft' },
      draft: true,
      locale: defaultLocale,
      overrideAccess: true,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { text: 'filtered draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: {},
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('published')
    expect(published._status[spanishLocale]).toBe('published')
    expect(published.text[defaultLocale]).toBe('english draft')
    expect(published._status.xx).toBe('published')
    expect(published.text.xx).toBe('filtered live')

    const latestDraft = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status[defaultLocale]).toBe('published')
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.text.xx).toBe('filtered draft')
  })

  test('should not leak an unpublished draft of an inaccessible global locale when publishing all locales', async ({
    payload,
  }) => {
    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { text: 'filtered unpublished draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { text: { [defaultLocale]: 'english live' } },
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('published')
    expect(published.text[defaultLocale]).toBe('english live')
    expect(published._status.xx).not.toBe('published')
    expect(published.text?.xx).toBeFalsy()

    const latestDraft = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.text.xx).toBe('filtered unpublished draft')
  })

  test('should preserve live content and status of an inaccessible global locale with a newer draft when unpublishing all locales', async ({
    payload,
  }) => {
    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { _status: 'published', text: 'filtered live' },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { _status: 'published', text: 'english live' },
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: { text: 'filtered draft' },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.updateGlobal({
      slug: globalWithDraftsSlug,
      data: {},
      locale: 'all',
      overrideAccess: true,
      unpublishAllLocales: true,
    })

    const published = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })
    expect(published._status[defaultLocale]).toBe('draft')
    expect(published._status.xx).toBe('published')
    expect(published.text.xx).toBe('filtered live')

    const latestDraft = await payload.findGlobal({
      slug: globalWithDraftsSlug,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })
    expect(latestDraft._status.xx).toBe('draft')
    expect(latestDraft.text.xx).toBe('filtered draft')
  })

  test('should preserve excluded locale values per row ID when non-localized collection array rows are reordered before publishing all locales', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: allFieldsLocalizedSlug,
      data: {
        _status: 'published',
        nonLocalizedArray: [
          { localizedItem: 'xx row one live' },
          { localizedItem: 'xx row two live' },
        ],
      },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    const [rowOne, rowTwo] = doc.nonLocalizedArray ?? []
    expect(rowOne?.id).toBeDefined()
    expect(rowTwo?.id).toBeDefined()

    await payload.update({
      id: doc.id,
      collection: allFieldsLocalizedSlug,
      data: {
        _status: 'published',
        nonLocalizedArray: [
          { id: rowOne!.id, localizedItem: 'en row one live' },
          { id: rowTwo!.id, localizedItem: 'en row two live' },
        ],
      },
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.update({
      id: doc.id,
      collection: allFieldsLocalizedSlug,
      data: {
        nonLocalizedArray: [
          { id: rowTwo!.id, localizedItem: 'en row two draft' },
          { id: rowOne!.id, localizedItem: 'en row one draft' },
        ],
      },
      draft: true,
      locale: defaultLocale,
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: allFieldsLocalizedSlug,
      data: {
        nonLocalizedArray: [
          { id: rowTwo!.id, localizedItem: 'xx row two draft' },
          { id: rowOne!.id, localizedItem: 'xx row one draft' },
        ],
      },
      draft: true,
      locale: 'xx',
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      collection: allFieldsLocalizedSlug,
      data: {},
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findByID({
      id: doc.id,
      collection: allFieldsLocalizedSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })

    expect(published.nonLocalizedArray).toHaveLength(2)
    expect(published.nonLocalizedArray?.[0]?.id).toBe(rowTwo!.id)
    expect(published.nonLocalizedArray?.[0]?.localizedItem).toMatchObject({
      [defaultLocale]: 'en row two draft',
      xx: 'xx row two live',
    })
    expect(published.nonLocalizedArray?.[1]?.id).toBe(rowOne!.id)
    expect(published.nonLocalizedArray?.[1]?.localizedItem).toMatchObject({
      [defaultLocale]: 'en row one draft',
      xx: 'xx row one live',
    })
  })

  test('should preserve excluded locale values per row ID when non-localized global array and block rows are reordered before publishing all locales', async ({
    payload,
  }) => {
    const seeded = await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {
        _status: 'published',
        sharedBlocks: [
          {
            blockType: 'sharedTextBlock',
            localizedText: 'xx block one live',
            sharedText: 'block one',
          },
          {
            blockType: 'sharedTextBlock',
            localizedText: 'xx block two live',
            sharedText: 'block two',
          },
        ],
        sharedRows: [
          { localizedText: 'xx row one live', sharedText: 'row one' },
          { localizedText: 'xx row two live', sharedText: 'row two' },
        ],
      },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    const [rowOne, rowTwo] = seeded.sharedRows ?? []
    const [blockOne, blockTwo] = seeded.sharedBlocks ?? []
    expect(rowOne?.id).toBeDefined()
    expect(rowTwo?.id).toBeDefined()
    expect(blockOne?.id).toBeDefined()
    expect(blockTwo?.id).toBeDefined()

    await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {
        _status: 'published',
        sharedBlocks: [
          {
            id: blockOne!.id,
            blockType: 'sharedTextBlock',
            localizedText: 'en block one live',
            sharedText: 'block one',
          },
          {
            id: blockTwo!.id,
            blockType: 'sharedTextBlock',
            localizedText: 'en block two live',
            sharedText: 'block two',
          },
        ],
        sharedRows: [
          { id: rowOne!.id, localizedText: 'en row one live', sharedText: 'row one' },
          { id: rowTwo!.id, localizedText: 'en row two live', sharedText: 'row two' },
        ],
      },
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {
        sharedBlocks: [
          {
            id: blockTwo!.id,
            blockType: 'sharedTextBlock',
            localizedText: {
              [defaultLocale]: 'en block two reordered',
              xx: 'xx block two draft',
            },
            sharedText: 'block two',
          },
          {
            id: blockOne!.id,
            blockType: 'sharedTextBlock',
            localizedText: {
              [defaultLocale]: 'en block one reordered',
              xx: 'xx block one draft',
            },
            sharedText: 'block one',
          },
        ] as any,
        sharedRows: [
          {
            id: rowTwo!.id,
            localizedText: {
              [defaultLocale]: 'en row two reordered',
              xx: 'xx row two draft',
            },
            sharedText: 'row two',
          },
          {
            id: rowOne!.id,
            localizedText: {
              [defaultLocale]: 'en row one reordered',
              xx: 'xx row one draft',
            },
            sharedText: 'row one',
          },
        ] as any,
      },
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })

    await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {},
      locale: 'all',
      overrideAccess: true,
      publishAllLocales: true,
    })

    const published = await payload.findGlobal({
      slug: localizedStatusSharedGlobalSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })

    expect(published.sharedRows).toHaveLength(2)
    expect(published.sharedRows?.[0]?.id).toBe(rowTwo!.id)
    expect(published.sharedRows?.[0]?.localizedText).toMatchObject({
      [defaultLocale]: 'en row two reordered',
      xx: 'xx row two live',
    })
    expect(published.sharedRows?.[1]?.id).toBe(rowOne!.id)
    expect(published.sharedRows?.[1]?.localizedText).toMatchObject({
      [defaultLocale]: 'en row one reordered',
      xx: 'xx row one live',
    })

    expect(published.sharedBlocks).toHaveLength(2)
    expect(published.sharedBlocks?.[0]?.id).toBe(blockTwo!.id)
    expect(published.sharedBlocks?.[0]?.localizedText).toMatchObject({
      [defaultLocale]: 'en block two reordered',
      xx: 'xx block two live',
    })
    expect(published.sharedBlocks?.[1]?.id).toBe(blockOne!.id)
    expect(published.sharedBlocks?.[1]?.localizedText).toMatchObject({
      [defaultLocale]: 'en block one reordered',
      xx: 'xx block one live',
    })
  })

  test('should preserve excluded global locales when update access where matches the latest draft but not the live global', async ({
    payload,
  }) => {
    await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {
        _status: 'published',
        localizedText: 'filtered live',
        sharedText: 'live-only',
      },
      locale: 'xx',
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {
        _status: 'published',
        localizedText: 'english live',
        sharedText: 'live-only',
      },
      locale: defaultLocale,
      overrideAccess: true,
      publishAllLocales: false,
    })

    await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      data: {
        localizedText: {
          [defaultLocale]: 'english draft',
          xx: 'filtered draft',
        } as any,
        sharedText: 'draft-allowed',
      },
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })

    await expect(
      payload.updateGlobal({
        slug: localizedStatusSharedGlobalSlug,
        context: {
          updateAccessWhere: {
            sharedText: { equals: 'never-matches' },
          },
        },
        data: {},
        locale: 'all',
        overrideAccess: false,
        publishAllLocales: true,
      }),
    ).rejects.toThrow()

    const updated = await payload.updateGlobal({
      slug: localizedStatusSharedGlobalSlug,
      context: {
        updateAccessWhere: {
          sharedText: { equals: 'draft-allowed' },
        },
      },
      data: {},
      locale: 'all',
      overrideAccess: false,
      publishAllLocales: true,
    })

    expect((updated.localizedText as any)?.xx).toBe('filtered draft')

    const published = await payload.findGlobal({
      slug: localizedStatusSharedGlobalSlug,
      draft: false,
      locale: 'all',
      overrideAccess: true,
    })

    expect(published.sharedText).toBe('draft-allowed')
    expect((published._status as any)[defaultLocale]).toBe('published')
    expect((published._status as any)[spanishLocale]).toBe('published')
    expect((published.localizedText as any)[defaultLocale]).toBe('english draft')
    expect((published._status as any).xx).toBe('published')
    expect((published.localizedText as any).xx).toBe('filtered live')

    const latestDraft = await payload.findGlobal({
      slug: localizedStatusSharedGlobalSlug,
      draft: true,
      locale: 'all',
      overrideAccess: true,
    })

    expect((latestDraft._status as any)[defaultLocale]).toBe('published')
    expect((latestDraft._status as any).xx).toBe('draft')
    expect((latestDraft.localizedText as any).xx).toBe('filtered draft')
  })
})
