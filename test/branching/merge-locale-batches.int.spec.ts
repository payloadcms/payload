import type { TypedLocale, User } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import { branchesSlug, categoriesSlug, pagesSlug, postsSlug } from './shared.js'

const branch = 'Translated posts'
const frenchLocale = 'fr' as TypedLocale

test.suite('Branch validation by locale', { config: './merge-locale-batches.config.ts' }, () => {
  let user: User

  test.beforeEach(async ({ payload }) => {
    user = await createBranchEditor({ payload })

    await payload.create({
      collection: branchesSlug,
      data: { name: branch },
      user,
    })
  })

  test('should use each prepared post title to validate its translated category', async ({
    payload,
  }) => {
    const posts = []

    for (const title of ['Sports', 'News']) {
      const category = await payload.create({
        collection: categoriesSlug,
        data: { _branch: 'main', name: title },
        user,
      })
      const post = await payload.create({
        branch,
        collection: postsSlug,
        data: { _branch: branch, title: `Draft: ${title}` },
        user,
      })

      await payload.update({
        id: post.id,
        branch,
        collection: postsSlug,
        data: { localizedCategory: category.id },
        locale: 'es',
        user,
      })
      posts.push({ id: post.id, categoryID: category.id, title })
    }

    const preview = await payload.branches.merge({ branch, dryRun: true, user })
    expect(preview.validationErrors).toEqual([])

    const result = await payload.branches.merge({ branch, user })
    expect(result.merged).toHaveLength(posts.length)

    for (const { id, categoryID, title } of posts) {
      const published = await payload.findByID({
        id,
        collection: postsSlug,
        depth: 0,
        fallbackLocale: false,
        locale: 'es',
        user,
      })

      expect(published).toMatchObject({ localizedCategory: categoryID, title })
    }
  })

  test('should preserve a draft translation when the validator checks only published locales', async ({
    payload,
  }) => {
    const page = await payload.create({
      branch,
      collection: pagesSlug,
      data: { _branch: branch, _status: 'published', title: 'News' },
      locale: 'en',
      user,
    })

    await payload.update({
      id: page.id,
      branch,
      collection: pagesSlug,
      data: { _status: 'published', title: 'Actualités' },
      locale: frenchLocale,
      user,
    })
    await payload.update({
      id: page.id,
      branch,
      collection: pagesSlug,
      data: { _status: 'draft', title: 'Noticias en revisión' },
      draft: true,
      locale: 'es',
      user,
    })

    const result = await payload.branches.merge({ branch, user })
    expect(result.merged).toHaveLength(1)

    for (const [locale, title] of [
      ['en', 'News'],
      [frenchLocale, 'Actualités'],
    ] as const) {
      const published = await payload.findByID({
        id: page.id,
        collection: pagesSlug,
        fallbackLocale: false,
        locale,
        user,
      })

      expect(published).toMatchObject({ _status: 'published', title })
    }
    const draft = await payload.findByID({
      id: page.id,
      collection: pagesSlug,
      draft: true,
      fallbackLocale: false,
      locale: 'es',
      user,
    })

    expect(draft).toMatchObject({ _status: 'draft', title: 'Noticias en revisión' })
  })
})
