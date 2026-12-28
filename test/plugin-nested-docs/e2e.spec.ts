import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { Config, Page as PayloadPage } from './payload-types.js'

import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { regularUser } from '../credentials.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'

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
    const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname })
    url = new AdminUrlUtil(serverURL, 'pages')
    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))

    async function createPage({
      slug,
      _status = 'published',
      parent,
      title = 'Title page',
    }: Partial<PayloadPage>): Promise<PayloadPage> {
      return payload.create({
        collection: 'pages',
        data: {
          slug,
          _status,
          parent,
          title,
        },
        overrideAccess: true,
      })
    }

    const parentPage = await createPage({ slug: 'parent-slug' })
    parentID = parentPage.id

    const childPage = await createPage({
      slug: 'child-slug',
      parent: parentID,
      title: 'Child page',
    })
    childID = childPage.id

    const draftParentPage = await createPage({ slug: 'parent-slug-draft', _status: 'draft' })
    draftParentID = draftParentPage.id

    const draftChildPage = await createPage({
      slug: 'child-slug-draft',
      _status: 'draft',
      parent: draftParentID,
      title: 'Child page',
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
      const apiTabButton = page.getByRole('link', { name: 'API', exact: true })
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
      const apiTabButton = page.getByRole('link', { name: 'API', exact: true })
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

describe('Category breadcrumbs', () => {
  let sdk: Awaited<ReturnType<typeof initPayloadE2ENoConfig<Config>>>['payload']
  let categoryURL: AdminUrlUtil
  let sectionID: string
  let articleID: string

  beforeAll(async () => {
    const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname })
    sdk = payload
    categoryURL = new AdminUrlUtil(serverURL, 'categories')
  })

  const createCategory = (data: { name: string; owner?: string }) =>
    sdk.create({
      collection: 'categories',
      data,
      overrideAccess: true,
    })

  test.beforeEach(async ({ page }) => {
    const archive = await createCategory({ name: 'Archive' })
    const section = await createCategory({ name: 'Guides', owner: archive.id })
    sectionID = section.id
    articleID = (await createCategory({ name: 'Article', owner: section.id })).id
    const { email, password } = regularUser
    await expect(
      await page.request.post(`${categoryURL.serverURL}/api/users/login`, {
        data: { email, password },
      }),
    ).toBeOK()
    await initPage({ page, serverURL: categoryURL.serverURL })
  })

  async function renameCategory({ id, name, page }: { id: string; name: string; page: Page }) {
    await page.goto(categoryURL.edit(id))
    await page.locator('#field-name').fill(name)
    await page.locator('#action-save').click()
    await expect(page.locator('.payload-toast-container')).toContainText('successfully')
  }

  async function readTrail({ id }: { id: string }) {
    const { docs } = await sdk.find({
      collection: 'categories',
      depth: 0,
      overrideAccess: true,
      where: { id: { equals: id } },
    })
    return docs[0]?.categorization?.map(({ doc, label, url }) => ({ doc, label, url }))
  }

  test('should save the readable breadcrumb trail when editing a child', async ({ page }) => {
    await renameCategory({ page, id: articleID, name: 'Introduction' })
    await expect
      .poll(() => readTrail({ id: articleID }))
      .toEqual([
        { doc: sectionID, label: 'Guides', url: '/Guides' },
        { doc: articleID, label: 'Introduction', url: '/Guides/Introduction' },
      ])
  })

  test('should refresh the readable child trail when renaming its parent', async ({ page }) => {
    const chapter = await createCategory({ name: 'Chapter', owner: articleID })
    await renameCategory({ page, id: articleID, name: 'Handbook' })
    await expect
      .poll(() => readTrail({ id: chapter.id }))
      .toEqual([
        { doc: sectionID, label: 'Guides', url: '/Guides' },
        { doc: articleID, label: 'Handbook', url: '/Guides/Handbook' },
        { doc: chapter.id, label: 'Chapter', url: '/Guides/Handbook/Chapter' },
      ])
  })
})
