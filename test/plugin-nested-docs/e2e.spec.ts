import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { Config, Page as PayloadPage } from './payload-types.js'

import { ensureCompilationIsDone, initPageConsoleErrorCatch } from '../__helpers/e2e/helpers.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { editor, pagesSlug, sectionSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const { beforeAll, describe } = test
let url: AdminUrlUtil
let page: Page
let draftParentID: string
let parentID: string
let draftChildID: string
let childID: string

describe('Nested Docs Plugin', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    const { serverURL, payload } = await initPayloadE2ENoConfig<Config>({ dirname })
    url = new AdminUrlUtil(serverURL, 'pages')
    const context = await browser.newContext()
    page = await context.newPage()

    initPageConsoleErrorCatch(page)
    await ensureCompilationIsDone({ page, serverURL })

    async function createPage({
      slug,
      title = 'Title page',
      parent,
      _status = 'published',
    }: Partial<PayloadPage>): Promise<PayloadPage> {
      return payload.create({
        collection: 'pages',
        data: {
          title,
          slug,
          _status,
          parent,
        },
      }) as unknown as Promise<PayloadPage>
    }

    const parentPage = await createPage({ slug: 'parent-slug' })
    parentID = parentPage.id

    const childPage = await createPage({
      slug: 'child-slug',
      title: 'Child page',
      parent: parentID,
    })
    childID = childPage.id

    const draftParentPage = await createPage({ slug: 'parent-slug-draft', _status: 'draft' })
    draftParentID = draftParentPage.id

    const draftChildPage = await createPage({
      slug: 'child-slug-draft',
      title: 'Child page',
      parent: draftParentID,
      _status: 'draft',
    })
    draftChildID = draftChildPage.id
  })

  describe('Core functionality', () => {
    const slugClass = '#field-slug'
    const publishButtonClass = '#action-save'
    const draftButtonClass = '#action-save-draft'

    test('Parent slug updates breadcrumbs in child', async () => {
      await page.goto(url.edit(childID))
      let slug = page.locator(slugClass).nth(0)
      await expect(slug).toHaveValue('child-slug')

      // TODO: remove when error states are fixed
      const apiTabButton = page.locator('text=API')
      await apiTabButton.click()
      const breadcrumbs = page.locator('text=/parent-slug').first()
      await expect(breadcrumbs).toBeVisible()

      // TODO: add back once error states are fixed
      // const parentSlugInChildClass = '#field-breadcrumbs__0__url'
      // const parentSlugInChild = page.locator(parentSlugInChildClass).nth(0)
      // await expect(parentSlugInChild).toHaveValue('/parent-slug')

      await page.goto(url.edit(parentID))
      slug = page.locator(slugClass).nth(0)
      await slug.fill('updated-parent-slug')
      await expect(slug).toHaveValue('updated-parent-slug')
      await page.locator(publishButtonClass).nth(0).click()
      await expect(page.locator('.payload-toast-container')).toContainText('successfully')
      await page.goto(url.edit(childID))

      // TODO: remove when error states are fixed
      await apiTabButton.click()
      const updatedBreadcrumbs = page.locator('text=/updated-parent-slug').first()
      await expect(updatedBreadcrumbs).toBeVisible()

      // TODO: add back once error states are fixed
      // await expect(parentSlugInChild).toHaveValue('/updated-parent-slug')
    })

    test('Draft parent slug does not update child', async () => {
      await page.goto(url.edit(draftChildID))

      // TODO: remove when error states are fixed
      const apiTabButton = page.locator('text=API')
      await apiTabButton.click()
      const breadcrumbs = page.locator('text=/parent-slug-draft').first()
      await expect(breadcrumbs).toBeVisible()

      // TODO: add back once error states are fixed
      // const parentSlugInChildClass = '#field-breadcrumbs__0__url'
      // const parentSlugInChild = page.locator(parentSlugInChildClass).nth(0)
      // await expect(parentSlugInChild).toHaveValue('/parent-slug-draft')

      await page.goto(url.edit(parentID))
      await page.locator(slugClass).nth(0).fill('parent-updated-draft')
      await page.locator(draftButtonClass).nth(0).click()
      await expect(page.locator('.payload-toast-container')).toContainText('successfully')
      await page.goto(url.edit(draftChildID))

      await apiTabButton.click()
      const updatedBreadcrumbs = page.locator('text=/parent-slug-draft').first()
      await expect(updatedBreadcrumbs).toBeVisible()

      // TODO: add back when error states are fixed
      // await expect(parentSlugInChild).toHaveValue('/parent-slug-draft')
    })

    test('Publishing parent doc should not publish child', async () => {
      await page.goto(url.edit(childID))
      await page.locator(slugClass).nth(0).fill('child-updated-draft')
      await page.locator(draftButtonClass).nth(0).click()

      await page.goto(url.edit(parentID))
      await page.locator(slugClass).nth(0).fill('parent-updated-published')
      await page.locator(publishButtonClass).nth(0).click()

      await page.goto(url.edit(childID))
      await expect(page.locator(slugClass).nth(0)).toHaveValue('child-updated-draft')
    })
  })
})

describe('Editor breadcrumbs', () => {
  let app: Awaited<ReturnType<typeof initPayloadE2ENoConfig<Config>>>
  const pageIDs: string[] = []
  let guide: PayloadPage
  let chapter: PayloadPage

  test.beforeAll(async () => {
    app = await initPayloadE2ENoConfig<Config>({ dirname })
  })

  async function createPage({
    slug,
    parent,
    title,
  }: {
    parent?: string
    slug: string
    title: string
  }) {
    const doc = await app.payload.create({
      collection: pagesSlug,
      data: { slug, _status: 'published', parent, title },
    })
    pageIDs.push(doc.id)
    return doc
  }

  test.beforeEach(async ({ page }) => {
    const section = await createPage({ slug: sectionSlug, title: 'Handbook' })
    guide = await createPage({ slug: 'guide', parent: section.id, title: 'Guide' })
    chapter = await createPage({ slug: 'chapter', parent: guide.id, title: 'Chapter' })

    const login = await page.request.post(app.serverURL + '/api/users/login', { data: editor })
    await expect(login).toBeOK()
  })

  test.afterEach(async () => {
    for (const id of pageIDs.splice(0).reverse()) {
      await app.payload.delete({ id, collection: pagesSlug })
    }
  })

  async function renamePage({ id, page, title }: { id: string; page: Page; title: string }) {
    await page.goto(new AdminUrlUtil(app.serverURL, pagesSlug).edit(id))
    await page.locator('#field-title').fill(title)
    await page.locator('#action-save').click()
    await expect(page.locator('.payload-toast-container')).toContainText('successfully')
  }

  async function readTrail(id: string) {
    const { docs } = await app.payload.find({
      collection: pagesSlug,
      depth: 0,
      where: { id: { equals: id } },
    })
    return docs[0]?.breadcrumbs
  }

  test('should save the readable trail when editing a child', async ({ page }) => {
    const [, guideRow, chapterRow] = (await readTrail(chapter.id))!
    await renamePage({ id: chapter.id, page, title: 'Revised chapter' })
    await expect
      .poll(() => readTrail(chapter.id))
      .toEqual([
        { id: guideRow?.id, doc: guide.id, label: 'Guide', url: '/guide' },
        { id: chapterRow?.id, doc: chapter.id, label: 'Revised chapter', url: '/guide/chapter' },
      ])
  })

  test('should refresh the readable child trail when renaming its parent', async ({ page }) => {
    const topic = await createPage({ slug: 'topic', parent: chapter.id, title: 'Topic' })
    const [, guideRow, chapterRow, topicRow] = (await readTrail(topic.id))!
    await renamePage({ id: chapter.id, page, title: 'Revised chapter' })
    await expect
      .poll(() => readTrail(topic.id))
      .toEqual([
        { id: guideRow?.id, doc: guide.id, label: 'Guide', url: '/guide' },
        { id: chapterRow?.id, doc: chapter.id, label: 'Revised chapter', url: '/guide/chapter' },
        { id: topicRow?.id, doc: topic.id, label: 'Topic', url: '/guide/chapter/topic' },
      ])
  })
})
