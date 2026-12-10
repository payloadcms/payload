import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from '../branching/createBranchEditor.js'
import { branchesSlug, categoriesSlug } from '../branching/shared.js'

test.suite('Branching: category title translations', { config: './config.ts' }, () => {
  for (const { locale, hasTranslations, description } of [
    { locale: 'en', hasTranslations: false, description: 'an English-only' },
    { locale: 'fr', hasTranslations: false, description: 'a French-only' },
    { locale: 'en', hasTranslations: true, description: 'a fully translated' },
  ] as const) {
    test(`should merge a title edit on ${description} category`, async ({ payload }) => {
      const user = await createBranchEditor({ payload })
      const category = await payload.create({
        collection: categoriesSlug,
        data: { slug: 'news', title: 'News' },
        locale,
        user,
      })
      const translations = { de: 'Nachrichten', en: 'News', fr: 'Actualités' } as const

      if (hasTranslations) {
        for (const locale of ['fr', 'de'] as const) {
          await payload.update({
            id: category.id,
            collection: categoriesSlug,
            data: { title: translations[locale] },
            locale,
            user,
          })
        }
      }

      const { name: branch } = await payload.create({
        collection: branchesSlug,
        data: { name: 'Category changes' },
        user,
      })
      await payload.update({
        id: category.id,
        branch,
        collection: categoriesSlug,
        data: { title: 'Latest news' },
        locale,
        user,
      })

      const preview = await payload.branches.merge({ branch, dryRun: true, user })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)

      const result = await payload.branches.merge({ branch, user })
      const onMain = await payload.findByID({
        id: category.id,
        collection: categoriesSlug,
        fallbackLocale: false,
        locale: 'all',
        user,
      })

      expect(result.merged).toHaveLength(1)
      const expectedTitles = { ...(hasTranslations && translations), [locale]: 'Latest news' }
      for (const code of ['en', 'fr', 'de'] as const) {
        expect(onMain.title[code] ?? null).toBe(expectedTitles[code] ?? null)
      }
    })
  }

  test('should merge the first French translation while German is untranslated', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const category = await payload.create({
      collection: categoriesSlug,
      data: { slug: 'news', title: 'News' },
      locale: 'en',
      user,
    })
    const { name: branch } = await payload.create({
      collection: branchesSlug,
      data: { name: 'French translation' },
      user,
    })
    await payload.update({
      id: category.id,
      branch,
      collection: categoriesSlug,
      data: { title: 'Actualités' },
      locale: 'fr',
      user,
    })

    const preview = await payload.branches.merge({ branch, dryRun: true, user })
    expect(preview.validationErrors).toEqual([])

    const result = await payload.branches.merge({ branch, user })
    const onMain = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
      fallbackLocale: false,
      locale: 'all',
      user,
    })

    expect(result.merged).toHaveLength(1)
    expect(onMain.title).toMatchObject({ en: 'News', fr: 'Actualités' })
    expect(onMain.title.de ?? null).toBeNull()
  })

  test('should preserve a French title added on main after the branch edit', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const category = await payload.create({
      collection: categoriesSlug,
      data: { slug: 'news', title: 'News' },
      locale: 'en',
      user,
    })
    const { name: branch } = await payload.create({
      collection: branchesSlug,
      data: { name: 'Category changes' },
      user,
    })
    await payload.update({
      id: category.id,
      branch,
      collection: categoriesSlug,
      data: { title: 'Latest news' },
      locale: 'en',
      user,
    })
    await payload.update({
      id: category.id,
      collection: categoriesSlug,
      data: { title: 'Actualités' },
      locale: 'fr',
      user,
    })

    const preview = await payload.branches.merge({ branch, dryRun: true, user })

    expect(preview.validationErrors).toEqual([])
    const result = await payload.branches.merge({ branch, user })
    const onMain = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
      fallbackLocale: false,
      locale: 'fr',
      user,
    })

    expect(result.merged).toHaveLength(1)
    expect(onMain.title).toBe('Actualités')
  })
})
