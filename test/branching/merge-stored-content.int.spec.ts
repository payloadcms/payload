import type { User } from 'payload'

import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import { branchesSlug, headerGlobalSlug, nestedSlug, postsSlug } from './shared.js'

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

  for (const { name, content, expectedLocales } of [
    { name: 'once for shared text', content: { text: 'Shared' }, expectedLocales: ['en'] },
    {
      name: 'for each locale with translated text',
      content: { translations: { es: 'Noticias' } },
      expectedLocales: ['en', 'es'],
    },
  ]) {
    test(`should write an existing document ${name}`, async ({ payload }) => {
      const initial = { title: 'Original', content, _branch: 'main' }
      const post = await payload.create({ collection: postsSlug, data: initial, user })
      await payload.update({
        id: post.id,
        branch,
        collection: postsSlug,
        data: { title: 'Updated' },
        user,
      })

      const locales: (string | undefined)[] = []
      const req = await createPayloadRequest({
        payload,
        user,
        context: { writtenLocales: locales },
      })
      const result = await payload.branches.merge({ branch, req })
      expect(result.merged).toHaveLength(1)
      expect(locales).toEqual(expectedLocales)
      expect(await payload.findByID({ collection: postsSlug, id: post.id, user })).toMatchObject({
        title: 'Updated',
        content,
      })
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
