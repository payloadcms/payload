import type { TypedLocale } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { branchesSlug, categoriesSlug, pagesSlug, postsSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Translated posts'
const frenchLocale = 'fr' as TypedLocale

test.suite('Branch validation by locale', { config: './merge-locale-batches.config.ts' }, () => {
  test.beforeEach(async ({ payload }) => {
    await payload.create({
      collection: branchesSlug,
      data: { name: branch },
      overrideAccess: true,
    })
  })

  test('should use each prepared post title to validate its translated category', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const posts = []

    for (const title of ['Sports', 'News']) {
      const category = await trusted.create({
        collection: categoriesSlug,
        data: { _branch: 'main', name: title },
      })
      const post = await trusted.create({
        branch,
        collection: postsSlug,
        data: { _branch: branch, title: `Draft: ${title}` },
      })

      await trusted.update({
        id: post.id,
        branch,
        collection: postsSlug,
        data: { localizedCategory: category.id },
        locale: 'es',
      })
      posts.push({ id: post.id, categoryID: category.id, title })
    }

    const preview = await trusted.branches.merge({ branch, dryRun: true })
    expect(preview.validationErrors).toEqual([])

    const result = await trusted.branches.merge({ branch })
    expect(result.merged).toHaveLength(posts.length)

    for (const { id, categoryID, title } of posts) {
      const published = await trusted.findByID({
        id,
        collection: postsSlug,
        depth: 0,
        fallbackLocale: false,
        locale: 'es',
      })

      expect(published).toMatchObject({ localizedCategory: categoryID, title })
    }
  })

  test('should preserve a draft translation when the validator checks only published locales', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const page = await trusted.create({
      branch,
      collection: pagesSlug,
      data: { _branch: branch, _status: 'published', title: 'News' },
      locale: 'en',
    })

    await trusted.update({
      id: page.id,
      branch,
      collection: pagesSlug,
      data: { _status: 'published', title: 'Actualités' },
      locale: frenchLocale,
    })
    await trusted.update({
      id: page.id,
      branch,
      collection: pagesSlug,
      data: { _status: 'draft', title: 'Noticias en revisión' },
      draft: true,
      locale: 'es',
    })

    const result = await trusted.branches.merge({ branch })
    expect(result.merged).toHaveLength(1)

    for (const [locale, title] of [
      ['en', 'News'],
      [frenchLocale, 'Actualités'],
    ] as const) {
      const published = await trusted.findByID({
        id: page.id,
        collection: pagesSlug,
        fallbackLocale: false,
        locale,
      })

      expect(published).toMatchObject({ _status: 'published', title })
    }
    const draft = await trusted.findByID({
      id: page.id,
      collection: pagesSlug,
      draft: true,
      fallbackLocale: false,
      locale: 'es',
    })

    expect(draft).toMatchObject({ _status: 'draft', title: 'Noticias en revisión' })
  })
})
