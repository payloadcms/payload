import type { Page, Request, Route } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'
import type { Config } from '../../payload-types.js'

import { checkFocusIndicators } from '../../../__helpers/e2e/checkFocusIndicators.js'
import { addArrayRow, removeArrayRow } from '../../../__helpers/e2e/fields/array/index.js'
import { addBlock } from '../../../__helpers/e2e/fields/blocks/index.js'
import { changeLocale, saveDocAndAssert } from '../../../__helpers/e2e/helpers.js'
import { runAxeScan } from '../../../__helpers/e2e/runAxeScan.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { reInitializeDB } from '../../../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../../../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../../../playwright.config.js'
import { slugFieldsSlug } from '../../slugs.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

const { beforeAll, beforeEach, describe } = test

let payload: PayloadTestSDK<Config>
let page: Page
let serverURL: string
// If we want to make this run in parallel: test.describe.configure({ mode: 'parallel' })
let url: AdminUrlUtil

const unlockSlug = async (fieldName: string = 'slug') => {
  const fieldID = `#field-${fieldName}`
  const unlockButton = page.locator(`#field-${fieldName}-lock`)
  await unlockButton.click()
  const slugField = page.locator(fieldID)
  await expect(slugField).toBeEnabled()
}

const regenerateSlug = async (fieldName: string = 'slug') => {
  await unlockSlug(fieldName)
  const generateButton = page.locator(`#field-${fieldName}-generate`)
  await generateButton.click()
}

describe('SlugField', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({
      dirname,
      // prebuild,
    }))
    url = new AdminUrlUtil(serverURL, slugFieldsSlug)

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  beforeEach(async () => {
    await reInitializeDB({
      serverURL,
    })

    await ensureCompilationIsDone({ page, serverURL })
  })

  test('should generate slug for title field on save', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Test title')

    await saveDocAndAssert(page)

    await expect(page.locator('#field-slug')).toHaveValue('test-title')
  })

  test('should generate slug on demand from client side', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Test title client side')

    await saveDocAndAssert(page)

    await page.locator('#field-title').fill('This should have regenerated')
    await regenerateSlug('slug')

    await expect(page.locator('#field-slug')).toHaveValue('this-should-have-regenerated')
  })

  test('should regenerate to the fallback when there is no source', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Regen fallback')

    await saveDocAndAssert(page)
    await expect(page.locator('#field-slug')).toHaveValue('regen-fallback')

    // Clear the source; regenerating with nothing to derive from sets the `<singular>-N` fallback.
    await page.locator('#field-title').fill('')
    await regenerateSlug('slug')

    await expect(page.locator('#field-slug')).toHaveValue('slug-field-1')
  })

  test('custom values should be kept', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Test title with custom slug')

    await saveDocAndAssert(page)

    const slugField = page.locator('#field-slug')
    await expect(slugField).toHaveValue('test-title-with-custom-slug')
    await expect(slugField).toBeDisabled()

    await unlockSlug('slug')

    await slugField.fill('custom-slug-value')

    await saveDocAndAssert(page)

    await expect(slugField).toHaveValue('custom-slug-value')
  })

  test('custom slugify functions are supported', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Test Custom Slugify')

    await saveDocAndAssert(page)

    await expect(page.locator('#field-customSlugify')).toHaveValue('TEST CUSTOM SLUGIFY')

    // Ensure it can be regenerated from the client-side
    const titleField = page.locator('#field-title')
    await titleField.fill('Another Custom Slugify')

    await regenerateSlug('customSlugify')

    await expect(page.locator('#field-customSlugify')).toHaveValue('ANOTHER CUSTOM SLUGIFY')
  })

  describe('localized slugs', () => {
    test('should preserve a seeded slug until it is regenerated in the active locale', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('Test normal title in default locale')
      await page.locator('#field-localizedTitle').fill('Test title in english')

      await saveDocAndAssert(page)

      await expect(page.locator('#field-slug')).toHaveValue('test-normal-title-in-default-locale')
      await expect(page.locator('#field-localizedSlug')).toHaveValue('test-title-in-english')

      await changeLocale(page, 'es')

      await expect(page.locator('#field-localizedTitle')).toBeEmpty()
      const localizedSlug = page.locator('#field-localizedSlug')
      await expect(localizedSlug).toHaveValue(/^slug-field-\d+$/)
      const seededSlug = await localizedSlug.inputValue()

      await page.locator('#field-localizedTitle').fill('Title in spanish')

      await saveDocAndAssert(page)

      await expect(localizedSlug).toHaveValue(seededSlug)
      await regenerateSlug('localizedSlug')
      await expect(localizedSlug).toHaveValue('title-in-spanish')
    })
  })

  test('should regenerate nested slugs from unsaved root and dotted sources', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Document')
    await page.locator('#field-localizedTitle').fill('Root Source')
    await page.locator('#field-group__title').fill('Group Title')
    await addArrayRow(page, { fieldName: 'items' })

    // The row has its own empty `title`, so the root `title` must not be used.
    await regenerateSlug('items__0__slug')

    await regenerateSlug('group__rootSlug')
    await expect(page.locator('#field-group__rootSlug')).toHaveValue('root-source')

    await regenerateSlug('items__0__groupSlug')
    await expect(page.locator('#field-items__0__groupSlug')).toHaveValue('group-title')
    await expect(page.locator('#field-items__0__slug')).toHaveValue('')

    await page.locator('#field-items__0__title').fill('Row Title')
    await saveDocAndAssert(page)
    await expect(page.locator('#field-items__0__slug')).toHaveValue('row-title')
    await expect(page.locator('#field-slug')).toHaveValue('document')
  })

  test('should regenerate only the selected row using its sibling values and custom slugify', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Document')
    await addArrayRow(page, { fieldName: 'items' })
    await page.locator('#field-items__0__title').fill('First Item')
    await addArrayRow(page, { fieldName: 'items' })
    await page.locator('#field-items__1__title').fill('Second Item')
    await page.locator('#field-items__1__uppercase').check()

    await saveDocAndAssert(page)
    await expect(page.locator('#field-items__1__slug')).toHaveValue('SECOND ITEM')

    await page.locator('#field-items__1__title').fill('Updated Title')
    await unlockSlug('items__1__slug')
    await expect(page.locator('label[for="field-items__1__slug"]')).toBeVisible()
    const generate = page.locator('#field-items__1__slug-generate')
    await generate.press('Enter')
    await expect(generate).toBeFocused()

    await expect(page.locator('#field-items__1__slug')).toHaveValue('UPDATED TITLE')
    await expect(page.locator('#field-items__0__slug')).toHaveValue('first-item')
    await expect(page.locator('#field-slug')).toHaveValue('document')
  })

  test('should not write a generated slug to another row when rows move meanwhile', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Document')
    for (const [index, title] of ['First', 'Second', 'Third'].entries()) {
      await addArrayRow(page, { fieldName: 'items' })
      await page.locator(`#field-items__${index}__title`).fill(title)
    }

    const release = Promise.withResolvers<void>()
    const isSlugifyRequest = (request: Request) =>
      Boolean(request.postData()?.includes('"slugify"'))
    const holdSlugify = async (route: Route) => {
      if (isSlugifyRequest(route.request())) {
        await release.promise
      }
      await route.continue()
    }

    await page.route('**/*', holdSlugify)

    try {
      const pendingRequest = page.waitForRequest(isSlugifyRequest)
      await regenerateSlug('items__1__slug')
      const request = await pendingRequest

      await removeArrayRow(page, { fieldName: 'items', rowIndex: 0 })
      await expect(page.locator('#field-items__1__title')).toHaveValue('Third')

      release.resolve()
      await (await request.response())?.finished()
    } finally {
      release.resolve()
      await page.unroute('**/*', holdSlugify)
    }

    await saveDocAndAssert(page)
    await expect(page.locator('#field-items__0__slug')).toHaveValue('second')
    await expect(page.locator('#field-items__1__slug')).toHaveValue('third')
  })

  test('should use the custom slugify function when regenerating a block slug', async () => {
    await page.goto(url.create)
    await page.locator('#field-title').fill('Document')
    await addBlock({ blockToSelect: 'Section', fieldName: 'content', page })
    const title = page.locator('#field-content__0__title')
    await title.fill('Initial Title')
    await saveDocAndAssert(page)
    await expect(page.locator('#field-content__0__slug')).toHaveValue('INITIAL TITLE')

    await title.fill('Block Title')
    await regenerateSlug('content__0__slug')

    await expect(page.locator('#field-content__0__slug')).toHaveValue('BLOCK TITLE')
  })

  describe('read-only slug field', () => {
    test('should hide lock and generate buttons when slug field is read-only', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').waitFor()

      const readOnlySlugField = page
        .locator('.slug-field-component')
        .filter({ has: page.locator('#field-readOnlySlug') })

      await expect(readOnlySlugField.locator('#field-readOnlySlug-lock')).toHaveCount(0)
    })

    test('should show lock button for non-read-only slug fields', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').waitFor()

      const regularSlugField = page
        .locator('.slug-field-component')
        .filter({ has: page.locator('#field-slug') })

      await expect(regularSlugField.locator('#field-slug-lock')).toBeVisible()
    })
  })

  describe.skip('A11y', () => {
    test('Edit view should have no accessibility violations', async ({}, testInfo) => {
      await page.goto(url.create)
      await page.locator('#field-title').waitFor()

      const scanResults = await runAxeScan({
        exclude: ['.field-description'], // known issue - reported elsewhere @todo: remove this once fixed - see report https://github.com/payloadcms/payload/discussions/14489
        include: ['.collection-edit__main'],
        page,
        testInfo,
      })

      expect(scanResults.violations.length).toBe(0)
    })

    test('Slug inputs have focus indicators', async ({}, testInfo) => {
      await page.goto(url.create)
      await page.locator('#field-title').waitFor()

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
