import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  defaultLocale,
  globalWithDraftsSlug,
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
})
