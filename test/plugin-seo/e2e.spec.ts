import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { getFileByPath } from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config, Page as PayloadPage } from './payload-types.js'

import { checkFocusIndicators } from '../__helpers/e2e/checkFocusIndicators.js'
import { saveDocAndAssert, switchTab, waitForFormReady } from '../__helpers/e2e/helpers.js'
import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { mediaSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const { afterEach, beforeAll, beforeEach, describe } = test

let url: AdminUrlUtil
let page: Page
let payload: PayloadTestSDK<Config>
let id: string
let serverURL: string

describe('SEO Plugin', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
    url = new AdminUrlUtil(serverURL, 'pages')

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))

    const filePath = path.resolve(dirname, './image-1.jpg')
    const file = await getFileByPath(filePath)

    const mediaDoc = await payload.create({
      collection: mediaSlug,
      data: {},
      file,
      overrideAccess: true,
    })

    const createdPage = await payload.create({
      collection: 'pages',
      data: {
        slug: 'test-page',
        meta: {
          description: 'This is a test meta description',
          image: mediaDoc.id,
          ogTitle: 'This is a custom og:title field',
          title: 'This is a test meta title',
        },
        title: 'Test Page',
      },
      overrideAccess: true,
    })
    id = createdPage.id
  })

  beforeEach(async () => {
    await ensureCompilationIsDone({ page, serverURL })
  })

  describe('Core functionality', () => {
    test('Config tab should be merged in correctly', async () => {
      await page.goto(url.edit(id))
      const contentTabsClass = '.tabs-field__tabs .tabs-field__tab-button'

      const firstTab = page.locator(contentTabsClass).nth(0)
      await expect(firstTab).toContainText('General')
    })

    test('Should auto-generate meta title when button is clicked in tabs', async () => {
      await page.goto(url.edit(id))
      await waitForFormReady(page)
      const autoGenerateButtonClass = '.group-field__wrap .render-fields div:nth-of-type(1) button'
      const metaTitleClass = '#field-meta__title'

      await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')

      const metaTitle = page.locator(metaTitleClass)

      await expect(metaTitle).toHaveValue('This is a test meta title')

      const autoGenButton = page.locator(autoGenerateButtonClass).nth(0)
      await expect(autoGenButton).toContainText('Auto-generate')
      await autoGenButton.click()

      await expect(metaTitle).toHaveValue('Website.com — Test Page')
    })

    test('content branching uses the selected page when generating metadata', async () => {
      const branchName = `SEO release ${id}`
      const branch = await payload.create({
        collection: 'payload-branches',
        data: { name: branchName },
        overrideAccess: true,
      })
      try {
        await payload.update({
          id,
          branch: branchName,
          collection: 'pages',
          data: { _status: 'published', title: 'Staged page' },
          overrideAccess: true,
        })
        await page.goto(url.edit(id))
        await waitForFormReady(page)
        for (const name of [branchName, 'main']) {
          const title = name === 'main' ? 'Test Page' : 'Staged page'
          await page.locator('.branch-selector__trigger').click()
          await page
            .locator('.branch-selector__popup .combobox__entry', { hasText: name })
            .first()
            .click()
          await expect(page).toHaveURL(
            (url) => url.searchParams.get('branch') === (name === 'main' ? null : name),
          )
          // The URL can change before the selected branch's document has rendered.
          await expect(
            page.getByRole('heading', { level: 1, name: title, exact: true }),
          ).toBeVisible()
          await waitForFormReady(page)
          await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')
          const buttons = page.getByRole('button', { name: 'Auto-generate', exact: true })
          for (const [index, field] of ['title', 'description', 'image'].entries()) {
            const [response] = await Promise.all([
              page.waitForResponse((response) =>
                new URL(response.url()).pathname.endsWith(`/plugin-seo/generate-${field}`),
              ),
              buttons.nth(index).click(),
            ])
            expect(response.ok()).toBe(true)
            expect(new URL(response.url()).searchParams.get('branch')).toBe(
              name === 'main' ? null : name,
            )
          }
          await expect(page.locator('#field-meta__title')).toHaveValue(`Website.com — ${title}`)
          await page.reload()
          await waitForFormReady(page)
        }
      } finally {
        await payload.delete({
          id: branch.id,
          collection: 'payload-branches',
          overrideAccess: true,
        })
      }
    })

    // todo: Re-enable this test once required attributes are fixed
    test.skip('Title should be required as per custom override', async () => {
      const metaTitleClass = '#field-title'

      const metaTitle = page.locator(metaTitleClass).nth(0)

      await expect(metaTitle).toHaveAttribute('required', '')
    })

    test('Indicator should be orangered and characters counted', async () => {
      await page.goto(url.edit(id))
      await waitForFormReady(page)
      const autoGenerateButtonClass = '.group-field__wrap .render-fields div:nth-of-type(1) button'

      await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')

      const autoGenButton = page.locator(autoGenerateButtonClass).nth(0)
      await autoGenButton.click()

      const indicatorClass =
        '#field-meta > div > div.render-fields > div:nth-child(2) > div:nth-child(3) > div > div:nth-child(3) > div'
      const indicatorLabelClass =
        '#field-meta > div > div.render-fields > div:nth-child(2) > div:nth-child(3) > div > div:nth-child(2)'

      const indicator = page.locator(indicatorClass)
      const indicatorLabel = page.locator(indicatorLabelClass)

      await expect(indicatorLabel).toContainText('23/50-60 chars, 27 to go')
      await expect(indicator).toHaveCSS('background-color', 'rgb(255, 69, 0)')
    })

    test('Should generate a search result preview based on content', async () => {
      await page.goto(url.edit(id))
      await waitForFormReady(page)
      const metaDescriptionClass = '#field-meta__description'
      const previewClass = '#field-meta > div > div.render-fields > div:nth-child(5)'

      await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')

      const metaDescription = page.locator(metaDescriptionClass)
      await metaDescription.fill('My new amazing SEO description')

      const preview = page.locator(previewClass)
      await expect(preview).toContainText('/en/')
      await expect(preview).toContainText('This is a test meta title')
      await expect(preview).toContainText('My new amazing SEO description')
    })

    describe('preview URL', () => {
      const createdPageIDs: string[] = []

      afterEach(async () => {
        for (const createdPageID of createdPageIDs) {
          await payload.delete({ id: createdPageID, collection: 'pages', overrideAccess: true })
        }
        createdPageIDs.length = 0
      })

      test('should update the search result preview URL after saving', async () => {
        const previewPage = await payload.create({
          collection: 'pages',
          data: {
            slug: 'preview-url-page',
            meta: { title: 'Preview URL page' },
            title: 'Preview URL page',
          },
          overrideAccess: true,
        })
        createdPageIDs.push(previewPage.id)

        await page.goto(url.edit(previewPage.id))
        await waitForFormReady(page)
        const preview = page.locator('#field-meta > div > div.render-fields > div:nth-child(5)')

        await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')
        await expect(preview).toContainText(`${serverURL}/en/preview-url-page`)

        await page.locator('#field-slug').fill('updated-slug')
        await saveDocAndAssert(page)

        await expect(preview).toContainText(`${serverURL}/en/updated-slug`)
      })
    })
  })

  describe('i18n', () => {
    test('support for another language', async () => {
      await page.goto(url.edit(id))
      await waitForFormReady(page)
      const autoGenerateButtonClass = '.group-field__wrap .render-fields div:nth-of-type(1) button'
      const seoTabSelector = '.tabs-field__tab-button:has-text("SEO")'

      await switchTab(page, seoTabSelector)

      const autoGenButton = page.locator(autoGenerateButtonClass).nth(0)

      await expect(autoGenButton).toContainText('Auto-generate')

      // Go to account page
      await page.goto(url.account)

      const languageField = page.locator('.payload-settings__language .react-select')
      const options = page.locator('.rs__option')

      // Change language to Spanish
      await languageField.click()
      await wait(200)
      await options.locator('text=Español').click()
      await expect(languageField).toContainText('Español')
      await wait(600)

      // Navigate back to the page
      await page.goto(url.edit(id))
      await waitForFormReady(page)

      await switchTab(page, seoTabSelector)

      await expect(autoGenButton).toContainText('Auto-génerar')
    })
  })

  describe.skip('A11y', () => {
    test.fixme('SEO fields should have no accessibility violations', async ({}, testInfo) => {
      await page.goto(url.edit(id))

      await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')

      const scanResults = await runAxeScan({
        exclude: ['.field-description'], // known issue - reported elsewhere @todo: remove this once fixed - see report https://github.com/payloadcms/payload/discussions/14489
        include: ['#field-meta'],
        page,
        testInfo,
      })

      expect(scanResults.violations.length).toBe(0)
    })

    test.fixme('SEO fields inputs have focus indicators', async ({}, testInfo) => {
      await page.goto(url.edit(id))

      await switchTab(page, '.tabs-field__tab-button:has-text("SEO")')

      const scanResults = await checkFocusIndicators({
        page,
        selector: '#field-meta',
        testInfo,
      })

      expect(scanResults.totalFocusableElements).toBeGreaterThan(0)
      expect(scanResults.elementsWithoutIndicators).toBe(0)
    })
  })
})
