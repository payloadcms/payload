import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from '../branching/createBranchEditor.js'
import { branchesSlug, categoriesSlug, postsSlug } from '../branching/shared.js'

test.suite('Branching: collection translations', { config: './config.ts' }, () => {
  for (const { description, content, expectedLocales } of [
    {
      description: 'keep all locales when a dynamic editor exposes a translation',
      content: { translations: { fr: 'Actualités' } },
      expectedLocales: ['en', 'fr', 'de'],
    },
    {
      description: 'write only the translated summary locale when the editor has shared text',
      content: { text: 'Shared' },
      expectedLocales: ['fr'],
    },
  ]) {
    test(`should ${description}`, async ({ payload }) => {
      const user = await createBranchEditor({ payload })
      const post = await payload.create({
        collection: postsSlug,
        data: { content, summary: 'Résumé', title: 'Original' },
        locale: 'fr',
        user,
      })
      const { name: branch } = await payload.create({
        collection: branchesSlug,
        data: { name: 'Editor changes' },
        user,
      })
      await payload.update({
        id: post.id,
        branch,
        collection: postsSlug,
        data: { title: 'Updated' },
        locale: 'fr',
        user,
      })

      const writtenLocales: string[] = []
      const req = await createPayloadRequest({ context: { writtenLocales }, payload, user })
      const result = await payload.branches.merge({ branch, req })

      expect(result.merged).toHaveLength(1)
      expect(writtenLocales).toEqual(expectedLocales)
    })
  }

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

  for (const { description, mainTitles, branchTitles, expectedTitles } of [
    {
      description: 'merge English and French edits while German stays untranslated',
      mainTitles: [
        ['en', 'News'],
        ['fr', 'Actualités'],
      ],
      branchTitles: [
        ['en', 'Latest news'],
        ['fr', 'Dernières actualités'],
      ],
      expectedTitles: { en: 'Latest news', fr: 'Dernières actualités', de: null },
    },
    {
      description: 'preserve a French-only title when the branch adds English and German',
      mainTitles: [['fr', 'Actualités']],
      branchTitles: [
        ['en', 'Latest news'],
        ['de', 'Nachrichten'],
      ],
      expectedTitles: { en: 'Latest news', fr: 'Actualités', de: 'Nachrichten' },
    },
  ] as const) {
    test(`should ${description}`, async ({ payload }) => {
      const user = await createBranchEditor({ payload })
      const [[firstLocale, firstTitle], ...otherTitles] = mainTitles
      const category = await payload.create({
        collection: categoriesSlug,
        data: { slug: 'news', title: firstTitle },
        locale: firstLocale,
        user,
      })
      const categoryArgs = { id: category.id, collection: categoriesSlug, user } as const

      for (const [locale, title] of otherTitles) {
        await payload.update({ ...categoryArgs, data: { title }, locale })
      }

      const { name: branch } = await payload.create({
        collection: branchesSlug,
        data: { name: 'Category translations' },
        user,
      })

      for (const [locale, title] of branchTitles) {
        await payload.update({ ...categoryArgs, branch, data: { title }, locale })
      }

      const readMainTitles = async () => {
        const { title } = await payload.findByID({
          ...categoryArgs,
          fallbackLocale: false,
          locale: 'all',
        })

        return { en: title.en ?? null, fr: title.fr ?? null, de: title.de ?? null }
      }
      const preview = await payload.branches.merge({ branch, dryRun: true, user })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)
      expect(await readMainTitles()).toEqual({
        en: null,
        fr: null,
        de: null,
        ...Object.fromEntries(mainTitles),
      })

      const result = await payload.branches.merge({ branch, user })

      expect(result.merged).toHaveLength(1)
      expect(await readMainTitles()).toEqual(expectedTitles)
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
