import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from '../branching/createBranchEditor.js'
import { branchesSlug, categoriesSlug } from '../branching/shared.js'

test.suite('Branching: category title translations', { config: './config.ts' }, () => {
  for (const hasTranslations of [false, true]) {
    test(`should merge an English title edit on ${hasTranslations ? 'a fully translated' : 'an English-only'} category`, async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })
      const category = await payload.create({
        collection: categoriesSlug,
        data: { slug: 'news', title: 'News' },
        locale: 'en',
        user,
      })
      const translations = { de: 'Nachrichten', fr: 'Actualités' } as const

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
        locale: 'en',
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
      expect(onMain.title.en).toBe('Latest news')
      for (const locale of ['fr', 'de'] as const) {
        expect(onMain.title[locale] ?? null).toBe(hasTranslations ? translations[locale] : null)
      }
    })
  }
})
