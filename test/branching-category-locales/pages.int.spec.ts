import type { Payload } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from '../branching/createBranchEditor.js'
import { branchesSlug, pagesSlug } from '../branching/shared.js'

const layout = [{ blockType: 'content', columns: [{ size: 'full' }] }]
const titles = { en: 'English branch', fr: 'Titre français conservé' }

async function editPage({ payload }: { payload: Payload }) {
  const user = await createBranchEditor({ payload })
  const page = await payload.create({
    collection: pagesSlug,
    data: { _status: 'published', hero: { type: 'none' }, layout, title: 'English main' },
    locale: 'en',
    user,
  })
  const { name: branch } = await payload.create({
    collection: branchesSlug,
    data: { name: 'Page translations' },
    user,
  })
  const pageArgs = { id: page.id, collection: pagesSlug, user } as const

  await payload.update({ ...pageArgs, branch, data: { title: titles.en }, locale: 'en' })

  return { branch, pageArgs, user }
}

test.suite('Branching: page translations', { config: './config.ts' }, () => {
  test('should merge a French title when the layout is only in English', async ({ payload }) => {
    const { branch, pageArgs, user } = await editPage({ payload })

    await payload.update({ ...pageArgs, branch, data: { title: titles.fr }, locale: 'fr' })

    const onBranch = await payload.findByID({ ...pageArgs, branch, locale: 'all' })

    expect(onBranch.title).toMatchObject(titles)
    expect(onBranch._status).toMatchObject({ en: 'published', fr: 'draft' })

    const preview = await payload.branches.merge({ branch, dryRun: true, user })

    expect(preview.validationErrors).toEqual([])
    expect(preview.canMerge).toBe(true)

    const result = await payload.branches.merge({ branch, closeBranch: true, user })

    expect(result.merged).toHaveLength(1)

    const onMain = await payload.findByID({ ...pageArgs, fallbackLocale: false, locale: 'all' })
    const french = await payload.findByID({ ...pageArgs, fallbackLocale: false, locale: 'fr' })

    expect(onMain.title).toMatchObject(titles)
    expect(onMain.title.de ?? null).toBeNull()
    expect(onMain.layout.en).toMatchObject(layout)
    expect(onMain.layout.fr ?? null).toBeNull()
    expect(onMain._status).toEqual(onBranch._status)
    expect(french.title).toBe(titles.fr)
  })

  test('should keep the French title when a later locale is already published', async ({
    payload,
  }) => {
    const { branch, pageArgs, user } = await editPage({ payload })

    await payload.update({
      ...pageArgs,
      branch,
      data: { _status: 'published', hero: { type: 'none' }, layout, title: 'Deutsch' },
      locale: 'de',
    })
    await payload.update({ ...pageArgs, branch, data: { title: titles.fr }, locale: 'fr' })

    const onBranch = await payload.findByID({ ...pageArgs, branch, locale: 'all' })

    expect(onBranch.title).toMatchObject({ ...titles, de: 'Deutsch' })

    const result = await payload.branches.merge({ branch, user })

    expect(result.merged).toHaveLength(1)

    const onMain = await payload.findByID({ ...pageArgs, fallbackLocale: false, locale: 'all' })

    expect(onMain.title).toEqual(onBranch.title)
    expect(onMain._status).toEqual(onBranch._status)
  })

  test('should use a saved French title instead of an earlier publication', async ({ payload }) => {
    const { branch, pageArgs, user } = await editPage({ payload })
    const french = { ...pageArgs, locale: 'fr', fallbackLocale: false } as const

    await payload.update({
      ...french,
      branch,
      data: { _status: 'published', hero: { type: 'none' }, layout, title: 'Earlier publication' },
    })
    await payload.update({ ...french, branch, data: { _status: 'draft', title: titles.fr } })

    const onBranch = await payload.findByID({ ...french, branch })

    expect(onBranch).toMatchObject({ _status: 'draft', title: titles.fr })

    const result = await payload.branches.merge({ branch, user })

    expect(result.merged).toHaveLength(1)
    expect(await payload.findByID(french)).toMatchObject({ _status: 'draft', title: titles.fr })
  })

  test('should keep a French title saved only as a draft out of normal reads', async ({
    payload,
  }) => {
    const { branch, pageArgs, user } = await editPage({ payload })
    const french = { ...pageArgs, fallbackLocale: false, locale: 'fr' } as const

    await payload.update({ ...french, branch, data: { title: titles.fr }, draft: true })

    const result = await payload.branches.merge({ branch, user })

    expect(result.merged).toHaveLength(1)

    const onMain = await payload.findByID(french)
    const draft = await payload.findByID({ ...french, draft: true })

    expect(onMain.title ?? null).toBeNull()
    expect(draft).toMatchObject({ _status: 'draft', title: titles.fr })
  })
})
