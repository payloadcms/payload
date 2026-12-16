import type { User } from 'payload'

import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import {
  branchesSlug,
  headerGlobalSlug,
  localizedSlug,
  nestedSlug,
  pagesSlug,
  postsSlug,
} from './shared.js'

test.suite('Merging stored content', { config: './merge-stored-content.config.ts' }, () => {
  const branch = 'Stored content'
  let user: User

  test.beforeEach(async ({ payload }) => {
    user = await createBranchEditor({ payload })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  })

  test('should promote a stored translation that contains a retired block type', async ({
    payload,
  }) => {
    const owner = await payload.create({
      branch,
      collection: nestedSlug,
      data: { _branch: branch },
      user,
    })
    await payload.update({
      id: owner.id,
      branch,
      collection: nestedSlug,
      data: { layout: [{ blockType: 'hero', heading: 'Noticias' }] },
      locale: 'es',
      user,
    })

    const layout = payload.collections[nestedSlug].config.fields.find(
      (field) => field.type === 'blocks' && field.name === 'layout',
    )
    if (layout?.type !== 'blocks') {
      throw new Error('Missing layout field')
    }
    const originalBlocks = layout.blocks
    layout.blocks = []
    try {
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      expect(preview.validationErrors).toEqual([])
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
    } finally {
      layout.blocks = originalBlocks
    }

    const main = await payload.findByID({
      collection: nestedSlug,
      id: owner.id,
      fallbackLocale: false,
      locale: 'es',
      user,
    })
    expect(main.layout).toMatchObject([{ blockType: 'hero', heading: 'Noticias' }])
  })

  for (const { name, collection, content, expectedLocales } of [
    {
      name: 'once for shared text',
      collection: postsSlug,
      content: { text: 'Shared' },
      expectedLocales: ['en'],
    },
    {
      name: 'for each locale with translated text',
      collection: postsSlug,
      content: { translations: { es: 'Noticias' } },
      expectedLocales: ['en', 'es'],
    },
    {
      name: 'for every locale when a localized title and dynamic editor only have English values',
      collection: localizedSlug,
      content: { translations: { en: 'News' } },
      expectedLocales: ['en', 'es'],
    },
    {
      name: 'only in English when a published page has an English title and shared editor text',
      collection: pagesSlug,
      content: { text: 'Shared' },
      expectedLocales: ['en'],
    },
    {
      name: 'for every locale when a dynamic editor precedes a localized title on a published page',
      collection: pagesSlug,
      content: { translations: { en: 'News' } },
      expectedLocales: ['en', 'es'],
    },
  ] as const) {
    test(`should write an existing document ${name}`, async ({ payload }) => {
      const initial = {
        title: 'Original',
        content,
        _branch: 'main',
        ...(collection === pagesSlug && { _status: 'published' as const }),
      }
      const post = await payload.create({ collection, data: initial, user })

      await payload.update({
        id: post.id,
        branch,
        collection,
        data: { title: 'Updated' },
        user,
      })

      const locales: (string | undefined)[] = []
      const req = await createPayloadRequest({
        payload,
        user,
        context: { writtenLocales: locales },
      })
      const preview = await payload.branches.merge({ branch, dryRun: true, req })

      expect(preview.canMerge).toBe(true)
      expect(locales).toEqual([])

      const result = await payload.branches.merge({ branch, req })

      expect(result.merged).toHaveLength(1)
      expect(locales).toEqual(expectedLocales)
      expect(await payload.findByID({ collection, id: post.id, user })).toMatchObject({
        title: 'Updated',
        content,
      })
    })
  }

  for (const { description, content } of [
    { description: 'translated', content: { translations: { en: 'News' } } },
    { description: 'shared', content: { text: 'Shared' } },
  ]) {
    test(`should keep a main-only draft private when the dynamic editor has ${description} text`, async ({
      payload,
    }) => {
      const page = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', content, title: 'Original' },
        user,
      })
      const args = { id: page.id, collection: pagesSlug, user } as const
      const spanish = { ...args, fallbackLocale: false, locale: 'es' } as const

      await payload.update({ ...args, branch, data: { title: 'Updated' } })
      await payload.update({ ...spanish, data: { title: 'Borrador' }, draft: true })

      const result = await payload.branches.merge({ branch, user })

      expect(result.merged).toHaveLength(1)
      expect((await payload.findByID(spanish)).title ?? null).toBeNull()
      expect((await payload.findByID({ ...spanish, draft: true })).title).toBe('Borrador')
    })
  }

  test('should write a shared editor once when merging a global', async ({ payload }) => {
    const initial = { navLabel: 'Original', content: { text: 'Shared' } }
    await payload.updateGlobal({ slug: headerGlobalSlug, data: initial, user })
    await payload.updateGlobal({
      slug: headerGlobalSlug,
      branch,
      data: { navLabel: 'Updated' },
      user,
    })

    const locales: (string | undefined)[] = []
    const req = await createPayloadRequest({ payload, user, context: { writtenLocales: locales } })
    const result = await payload.branches.merge({ branch, req })
    expect(result.merged).toHaveLength(1)
    expect(locales).toEqual(['en'])
    expect(await payload.findGlobal({ slug: headerGlobalSlug, user })).toMatchObject({
      navLabel: 'Updated',
      content: { text: 'Shared' },
    })
  })
})
