import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'
import type { Config } from '../../payload-types.js'

import { checkFocusIndicators } from '../../../__helpers/e2e/checkFocusIndicators.js'
import { saveDocAndAssert, switchTab } from '../../../__helpers/e2e/helpers.js'
import { navigateToDoc } from '../../../__helpers/e2e/navigateToDoc.js'
import { runAxeScan } from '../../../__helpers/e2e/runAxeScan.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { reInitializeDB } from '../../../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../../../__setup/e2e/initPage.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../../../playwright.config.js'
import { tabsFieldsSlug } from '../../slugs.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

const { beforeAll, beforeEach, describe } = test

let payload: PayloadTestSDK<Config>
let page: Page
let serverURL: string
// If we want to make this run in parallel: test.describe.configure({ mode: 'parallel' })
let url: AdminUrlUtil

describe('Tabs', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({
      dirname,
      // prebuild,
    }))
    url = new AdminUrlUtil(serverURL, tabsFieldsSlug)

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })
  beforeEach(async () => {
    await reInitializeDB({
      serverURL,
    })

    await ensureCompilationIsDone({ page, serverURL })
  })

  test('should fill and retain a new value within a tab while switching tabs', async () => {
    const textInRowValue = 'hello'
    const numberInRowValue = '23'
    const jsonValue = '{ "foo": "bar"}'

    await page.goto(url.create)

    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Row")')
    await page.locator('#field-textInRow').fill(textInRowValue)
    await page.locator('#field-numberInRow').fill(numberInRowValue)

    await page.locator('.json-field .code-editor').first().click()
    await page.keyboard.type(jsonValue)

    await wait(300)

    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Array")')
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Row")')

    await expect(page.locator('#field-textInRow')).toHaveValue(textInRowValue)
    await expect(page.locator('#field-numberInRow')).toHaveValue(numberInRowValue)
    await expect(page.locator('.json-field .lines-content')).toContainText(jsonValue)
  })

  test('should retain updated values within tabs while switching between tabs', async () => {
    const textInRowValue = 'new value'
    const jsonValue = '{ "new": "value"}'
    await navigateToDoc(page, url)

    // Go to Row tab, update the value
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Row")')

    await page.locator('#field-textInRow').fill(textInRowValue)
    await page.locator('.json-field .code-editor').first().click()
    await page.keyboard.type(jsonValue)

    await wait(500)

    // Go to Array tab, then back to Row. Make sure new value is still there
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Array")')
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Row")')

    await expect(page.locator('#field-textInRow')).toHaveValue(textInRowValue)
    await expect(page.locator('.json-field .lines-content')).toContainText(jsonValue)

    // Go to array tab, save the doc
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Array")')
    await saveDocAndAssert(page)

    // Go back to row tab, make sure the new value is still present
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Row")')
    await expect(page.locator('#field-textInRow')).toHaveValue(textInRowValue)
  })

  test('should render array data within unnamed tabs', async () => {
    await navigateToDoc(page, url)
    await switchTab(page, '.tabs-field__tab-button:has-text("Tab with Array")')
    await expect(page.locator('#field-array__0__text')).toHaveValue("Hello, I'm the first row")
  })

  test('should render array data within named tabs', async () => {
    await navigateToDoc(page, url)
    await switchTab(page, '.tabs-field__tab-button:text-is("Tab with Name")')
    await expect(page.locator('#field-tab__array__0__text')).toHaveValue(
      "Hello, I'm the first row, in a named tab",
    )
  })

  test('should render conditional tab when checkbox is toggled', async () => {
    await navigateToDoc(page, url)
    await wait(200)

    const conditionalTabSelector = '.tabs-field__tab-button:text-is("Conditional Tab")'
    await expect(page.locator(conditionalTabSelector)).toHaveClass(/--hidden/)

    const checkboxSelector = `input#field-conditionalTabVisible`
    await page.locator(checkboxSelector).check()
    await expect(page.locator(checkboxSelector)).toBeChecked()

    await expect(
      async () => await expect(page.locator(conditionalTabSelector)).not.toHaveClass(/--hidden/),
    ).toPass({
      timeout: POLL_TOPASS_TIMEOUT,
    })

    await switchTab(page, conditionalTabSelector)

    await expect(
      page.locator('label[for="field-conditionalTab__conditionalTabField"]'),
    ).toHaveCount(1)
  })

  test('should hide nested conditional tab when checkbox is toggled', async () => {
    await navigateToDoc(page, url)

    // Show the conditional tab
    const conditionalTabSelector = '.tabs-field__tab-button:text-is("Conditional Tab")'
    const checkboxSelector = `input#field-conditionalTabVisible`
    await page.locator(checkboxSelector).check()
    await wait(200)
    await switchTab(page, conditionalTabSelector)

    // Now assert on the nested conditional tab
    const nestedConditionalTabSelector = '.tabs-field__tab-button:text-is("Nested Conditional Tab")'

    await expect(
      async () =>
        await expect(page.locator(nestedConditionalTabSelector)).not.toHaveClass(/--hidden/),
    ).toPass({
      timeout: POLL_TOPASS_TIMEOUT,
    })

    const nestedCheckboxSelector = `input#field-conditionalTab__nestedConditionalTabVisible`
    await page.locator(nestedCheckboxSelector).uncheck()

    await expect(
      async () => await expect(page.locator(nestedConditionalTabSelector)).toHaveClass(/--hidden/),
    ).toPass({
      timeout: POLL_TOPASS_TIMEOUT,
    })
  })

  test('should save preferences for tab order', async () => {
    await page.goto(url.list)

    // Wait for hydration
    await wait(1000)

    const firstItem = page.locator('.cell-id a').nth(0)
    const href = await firstItem.getAttribute('href')
    await firstItem.click()

    const regex = new RegExp(href!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

    await page.waitForURL(regex)

    await page.locator('.tabs-field__tabs button:nth-child(2)').nth(0).click()

    await page.reload()

    const tab2 = page.locator('.tabs-field__tabs button:nth-child(2)').nth(0)

    await expect(async () => await expect(tab2).toHaveClass(/--active/)).toPass({
      timeout: POLL_TOPASS_TIMEOUT,
    })
  })

  test('should switch and save tabs with useTabsField', async () => {
    await navigateToDoc(page, url)
    const namedTab = page.getByRole('tab', { exact: true, name: 'Tab with Name' })

    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/payload-preferences/collection-${tabsFieldsSlug}-`) &&
          res.request().method() === 'POST',
      ),
      page.locator('#open-named-tab').click(),
    ])
    await expect(namedTab).toHaveAttribute('aria-selected', 'true')

    await page.reload()
    await expect(namedTab).toHaveAttribute('aria-selected', 'true')
  })

  test('should keep the saved tab when the user switches back in the same batch', async ({
    page: tabsPage,
  }) => {
    await tabsPage.clock.install()
    await navigateToDoc(tabsPage, url)
    const savedTab = tabsPage.getByRole('tab', { exact: true, name: 'Tab with Group' })
    const otherTab = tabsPage.getByRole('tab', { exact: true, name: 'Tab with Name' })
    const saved = tabsPage.waitForResponse(
      (response) =>
        response.url().includes(`/payload-preferences/collection-${tabsFieldsSlug}-`) &&
        response.request().method() === 'POST' &&
        response.ok(),
    )

    await savedTab.click()
    const preferenceURL = (await saved).url()
    const writes: string[] = []

    tabsPage.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === preferenceURL) {
        writes.push(request.url())
      }
    })

    await tabsPage.clock.pauseAt((await tabsPage.evaluate(() => Date.now())) + 1000)
    await otherTab.press('Enter')
    await expect(otherTab).toHaveAttribute('aria-selected', 'true')
    await savedTab.press('Enter')
    await expect(savedTab).toHaveAttribute('aria-selected', 'true')
    await tabsPage.clock.runFor(10)
    await expect.poll(() => writes).toHaveLength(0)
    await tabsPage.clock.resume()

    await tabsPage.reload()
    await expect(savedTab).toHaveAttribute('aria-selected', 'true')
  })

  test('should keep the saved tab when a requested tab is hidden', async () => {
    await navigateToDoc(page, url)
    const savedTab = page.getByRole('tab', { exact: true, name: 'Tab with Group' })
    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/payload-preferences/collection-${tabsFieldsSlug}-`) &&
          res.request().method() === 'POST',
      ),
      savedTab.click(),
    ])

    await page.getByRole('button', { name: 'Open conditional tab' }).click()
    await expect(page.getByRole('tab', { exact: true, name: 'Tab with Array' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await page.reload()
    await expect(savedTab).toHaveAttribute('aria-selected', 'true')
  })

  test('should not render a saved tab that is hidden on load', async () => {
    await navigateToDoc(page, url)
    const conditionalTab = page.locator('.tabs-field__tab-button:text-is("Conditional Tab")')
    await page.locator('input#field-conditionalTabVisible').check()
    await expect(conditionalTab).not.toHaveClass(/--hidden/)
    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes(`/payload-preferences/collection-${tabsFieldsSlug}-`) &&
          res.request().method() === 'POST',
      ),
      conditionalTab.click(),
    ])

    // The checkbox isn't saved, so the document now loads with the saved tab hidden
    await expect
      .poll(async () => (await page.request.get(page.url())).text())
      .not.toContain('field-conditionalTab__conditionalTabField')
  })

  describe.skip('A11y', () => {
    test.fixme('Edit view should have no accessibility violations', async ({}, testInfo) => {
      await page.goto(url.create)
      await page.locator('.tabs-field__tabs').first().waitFor()

      const scanResults = await runAxeScan({
        exclude: ['.field-description'], // known issue - reported elsewhere @todo: remove this once fixed - see report https://github.com/payloadcms/payload/discussions/14489
        include: ['.collection-edit__main'],
        page,
        testInfo,
      })

      expect(scanResults.violations.length).toBe(0)
    })

    test('Tab fields have focus indicators', async ({}, testInfo) => {
      await page.goto(url.create)
      await page.locator('.tabs-field__tabs').first().waitFor()

      const scanResults = await checkFocusIndicators({
        page,
        selector: '.collection-edit__main',
        testInfo,
      })

      expect(scanResults.totalFocusableElements).toBeGreaterThan(0)
      expect(scanResults.elementsWithoutIndicators).toBe(0)
    })
  })
})
