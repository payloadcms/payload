import type { BrowserContext, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { formatAdminURL } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config, LocalizedPost } from './payload-types.js'

import { sortColumn } from '../__helpers/e2e/columns/sortColumn.js'
import { addArrayRow } from '../__helpers/e2e/fields/array/index.js'
import { addBlock } from '../__helpers/e2e/fields/blocks/addBlock.js'
import {
  changeLocale,
  closeAllToasts,
  closeLocaleSelector,
  findTableRow,
  openLocaleSelector,
  saveDocAndAssert,
  selectTableRow,
  throttleTest,
  waitForFormReady,
} from '../__helpers/e2e/helpers.js'
import { isFormStateRequest } from '../__helpers/e2e/isFormStateRequest.js'
import { navigateToDoc } from '../__helpers/e2e/navigateToDoc.js'
import { openDocControls } from '../__helpers/e2e/openDocControls.js'
import { currentFramework } from '../__helpers/e2e/playwright.js'
import { upsertPreferences } from '../__helpers/e2e/preferences.js'
import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { getSelectMenu } from '../__helpers/e2e/selectInput.js'
import { openDocDrawer } from '../__helpers/e2e/toggleDocDrawer.js'
import { waitForAutoSaveToRunAndComplete } from '../__helpers/e2e/waitForAutoSaveToRunAndComplete.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { devUser } from '../credentials.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { arrayCollectionSlug } from './collections/Array/index.js'
import { blocksCollectionSlug } from './collections/Blocks/index.js'
import { nestedToArrayAndBlockCollectionSlug } from './collections/NestedToArrayAndBlock/index.js'
import { noLocalizedFieldsCollectionSlug } from './collections/NoLocalizedFields/index.js'
import { richTextSlug } from './collections/RichText/index.js'
import {
  allFieldsLocalizedSlug,
  arrayWithFallbackCollectionSlug,
  defaultLocale,
  englishTitle,
  globalWithDraftsSlug,
  hungarianLocale,
  localeRestrictedSlug,
  localizedDraftsSlug,
  localizedPostsSlug,
  relationshipLocalizedSlug,
  spanishLocale,
  withRequiredLocalizedFields,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/**
 * TODO: Localization
 *
 * Fieldtypes to test: (collections for each field type)
 *  - localized and non-localized: array, block, group, relationship, text
 *
 * Repeat above for Globals
 */

const { beforeAll, beforeEach, describe } = test
let url: AdminUrlUtil
let urlWithRequiredLocalizedFields: AdminUrlUtil
let urlRelationshipLocalized: AdminUrlUtil
let urlCannotCreateDefaultLocale: AdminUrlUtil
let urlPostsWithDrafts: AdminUrlUtil
let urlArray: AdminUrlUtil
let arrayWithFallbackURL: AdminUrlUtil
let noLocalizedFieldsURL: AdminUrlUtil
let urlBlocks: AdminUrlUtil
let urlAllFieldsLocalized: AdminUrlUtil

const title = 'english title'
const spanishTitle = 'spanish title'
const arabicTitle = 'arabic title'
const description = 'description'

let page: Page
let payload: PayloadTestSDK<Config>
let serverURL: string
let richTextURL: AdminUrlUtil
let urlLocaleRestricted: AdminUrlUtil
let context: BrowserContext

describe('Localization', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))

    url = new AdminUrlUtil(serverURL, localizedPostsSlug)
    urlRelationshipLocalized = new AdminUrlUtil(serverURL, relationshipLocalizedSlug)
    richTextURL = new AdminUrlUtil(serverURL, richTextSlug)
    urlWithRequiredLocalizedFields = new AdminUrlUtil(serverURL, withRequiredLocalizedFields)
    urlCannotCreateDefaultLocale = new AdminUrlUtil(serverURL, 'cannot-create-default-locale')
    urlPostsWithDrafts = new AdminUrlUtil(serverURL, localizedDraftsSlug)
    urlArray = new AdminUrlUtil(serverURL, arrayCollectionSlug)
    arrayWithFallbackURL = new AdminUrlUtil(serverURL, arrayWithFallbackCollectionSlug)
    noLocalizedFieldsURL = new AdminUrlUtil(serverURL, noLocalizedFieldsCollectionSlug)
    urlBlocks = new AdminUrlUtil(serverURL, blocksCollectionSlug)
    urlAllFieldsLocalized = new AdminUrlUtil(serverURL, allFieldsLocalizedSlug)
    urlLocaleRestricted = new AdminUrlUtil(serverURL, localeRestrictedSlug)

    context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  beforeEach(async () => {
    // await throttleTest({
    //   page,
    //   context,
    //   delay: 'Fast 4G',
    // })
    await page.goto(url.admin)
    await changeLocale(page, 'en')
  })

  describe('cached list locale', () => {
    const createdIDs: string[] = []

    test.afterEach(async () => {
      await Promise.all(
        createdIDs.map((id) => payload.delete({ id, collection: localizedPostsSlug })),
      )
      createdIDs.length = 0
    })

    test(
      'should bulk edit the rendered list locale after browser back navigation',
      { tag: '@also-without-cache-components' },
      async () => {
        const english = 'Cached list English title'
        const spanish = 'Cached list Spanish title'
        const edited = 'Bulk edited title'
        const { id } = await payload.create({
          collection: localizedPostsSlug,
          data: { title: english },
          locale: defaultLocale,
        })

        createdIDs.push(id)
        await payload.update({
          id,
          collection: localizedPostsSlug,
          data: { title: spanish },
          locale: spanishLocale,
        })
        await page.goto(url.list)
        await expect(page.locator('.cell-title', { hasText: english })).toBeVisible()
        await changeLocale(page, spanishLocale)
        await expect(page.locator('.cell-title', { hasText: spanish })).toBeVisible()
        await page.goBack()
        await expect(page).not.toHaveURL(/locale=/)

        // The router may restore a cached page or fetch a fresh one using the updated preference.
        // Bulk actions must always match the locale of the list that actually rendered.
        const localeLabel = page.locator('.app-header__localizer .localizer__button-content')

        await expect(localeLabel).toHaveText(/^(English|Spanish)$/)

        const renderedLocale =
          (await localeLabel.textContent()) === 'English' ? defaultLocale : spanishLocale
        const titles = { [defaultLocale]: english, [spanishLocale]: spanish }

        const otherLocale = renderedLocale === defaultLocale ? spanishLocale : defaultLocale

        await expect(page.locator('.cell-title', { hasText: titles[renderedLocale] })).toBeVisible()
        await selectTableRow(page, titles[renderedLocale])
        await page.locator('.edit-many__toggle').click()

        const drawer = page.getByRole('dialog').last()

        await drawer.getByRole('combobox', { name: 'Select fields to edit' }).click()
        await getSelectMenu({ page })
          .getByRole('option', { name: 'Full title', exact: true })
          .click()
        await drawer.locator('#field-title').fill(edited)

        const response = page.waitForResponse(
          (res) =>
            res.request().method() === 'PATCH' &&
            new URL(res.url()).pathname.endsWith(`/${localizedPostsSlug}`),
        )

        await drawer.locator('.edit-many__save').click()
        expect(new URL((await response).url()).searchParams.get('locale')).toBe(renderedLocale)
        await expect(drawer).toBeHidden()

        const {
          docs: [savedPost],
        } = await payload.find({
          collection: localizedPostsSlug,
          locale: 'all',
          where: { id: { equals: id } },
        })

        expect(savedPost?.title).toEqual({
          [otherLocale]: titles[otherLocale],
          [renderedLocale]: edited,
        })
      },
    )
  })

  describe('localizer', () => {
    test('should show localizer controls', async () => {
      await page.goto(url.create)
      await expect(page.locator('.localizer.app-header__localizer')).toBeVisible()
      await page.locator('.localizer >> button').first().click()
      await expect(page.locator('.popup__content')).toBeVisible()
    })

    test('should filter locale with filterAvailableLocales', async () => {
      await page.goto(url.create)
      await expect(page.locator('.localizer.app-header__localizer')).toBeVisible()
      await page.locator('.localizer >> button').first().click()
      await expect(page.locator('.popup__content')).toBeVisible()
      await expect(page.locator('.popup__content')).not.toContainText('FILTERED')
    })

    test('should filter version locale selector with filterAvailableLocales', async () => {
      await page.goto(urlPostsWithDrafts.create)
      await page.locator('#field-title').fill('title')
      await saveDocAndAssert(page)

      await page.locator('text=Versions').click()
      const firstVersion = await findTableRow(page, 'Currently Published')
      await firstVersion.locator('a').click()

      await expect(page.locator('.view-version__toggle-locales')).toBeVisible()
      await page.locator('.view-version__toggle-locales').click()

      await expect(page.locator('.popup__content')).toBeVisible()
      await expect(page.locator('.popup__content')).not.toContainText('FILTERED')
    })

    test('should identify the active locale as selected', async () => {
      await page.goto(url.create)

      await openLocaleSelector(page)

      await expect(page.locator('.popup__content')).toBeVisible()

      const activeOption = page.getByRole('menuitemradio', { checked: true })

      await expect(activeOption).toBeVisible()
      await expect(activeOption).not.toHaveAttribute('href')
    })
  })

  describe('access control', () => {
    test('should have req.locale within access control', async () => {
      await changeLocale(page, defaultLocale)
      await page.goto(urlCannotCreateDefaultLocale.list)

      const createNewButtonLocator =
        '.collection-list a[href="/admin/collections/cannot-create-default-locale/create"]'

      await expect(page.locator(createNewButtonLocator)).toBeHidden()
      await changeLocale(page, spanishLocale)
      await expect(page.locator(createNewButtonLocator).first()).toBeVisible()
      await page.goto(urlCannotCreateDefaultLocale.create)
      await expect(page.locator('#field-name')).toBeVisible()
      await changeLocale(page, defaultLocale)

      await expect(
        page.locator('h1', {
          hasText: 'Unauthorized',
        }),
      ).toBeVisible()
    })
  })

  describe('localized text', () => {
    test('create english post, switch to spanish', async () => {
      await changeLocale(page, defaultLocale)
      await page.goto(url.create)
      await fillValues({ description, title })
      await saveDocAndAssert(page)

      await changeLocale(page, 'es')

      // Localized field should not be populated
      await expect
        .poll(() => page.locator('#field-title').inputValue(), {
          timeout: 45000,
        })
        .not.toBe(title)

      await expect(page.locator('#field-description')).toHaveValue(description)
      await fillValues({ description, title: spanishTitle })
      await saveDocAndAssert(page)

      await changeLocale(page, defaultLocale)
      await expect(page.locator('#field-title')).toHaveValue(title)
      await expect(page.locator('#field-description')).toHaveValue(description)
    })

    test('create spanish post, add english', async () => {
      await page.goto(url.create)

      const newLocale = 'es'

      // Change to Spanish
      await changeLocale(page, newLocale)

      await fillValues({ description, title: spanishTitle })
      await saveDocAndAssert(page)

      // Change back to English
      await changeLocale(page, defaultLocale)

      // Localized field should not be populated
      await expect(page.locator('#field-title')).toBeEmpty()
      await expect(page.locator('#field-description')).toHaveValue(description)

      // Add English

      await fillValues({ description, title })
      await saveDocAndAssert(page)

      await expect(page.locator('#field-title')).toHaveValue(title)
      await expect(page.locator('#field-description')).toHaveValue(description)
    })

    test('create arabic post, add english', async () => {
      await page.goto(url.create)
      const newLocale = 'ar'
      await changeLocale(page, newLocale)
      await fillValues({ description, title: arabicTitle })
      await saveDocAndAssert(page)
      await changeLocale(page, defaultLocale)
      await expect(page.locator('#field-title')).toBeEmpty()
      await expect(page.locator('#field-description')).toHaveValue(description)
      await fillValues({ description, title })
      await saveDocAndAssert(page)
      await expect(page.locator('#field-title')).toHaveValue(title)
      await expect(page.locator('#field-description')).toHaveValue(description)
    })
  })

  describe('localized duplicate', () => {
    test('should duplicate data for all locales', async () => {
      const localizedPost = await payload.create({
        collection: localizedPostsSlug,
        data: {
          localizedCheckbox: true,
          title: englishTitle,
        },
        locale: defaultLocale,
        overrideAccess: true,
      })

      const id = localizedPost.id.toString()

      await payload.update({
        id,
        collection: localizedPostsSlug,
        data: {
          localizedCheckbox: false,
          title: spanishTitle,
        },
        locale: spanishLocale,
        overrideAccess: true,
      })

      await page.goto(url.edit(id))
      await openDocControls(page)
      await page.locator('#action-duplicate').click()
      await expect(page.locator('.payload-toast-container')).toContainText('successfully')
      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).not.toContain(id)
      await expect(page.locator('#field-title')).toHaveValue(englishTitle)
      await changeLocale(page, spanishLocale)
      await expect(page.locator('#field-title')).toBeEnabled()
      await expect(page.locator('#field-title')).toHaveValue(spanishTitle)
      await expect(page.locator('#field-localizedCheckbox')).toBeEnabled()
      await page.reload() // TODO: remove this line, the checkbox _is not_ checked, but Playwright is unable to detect it without a reload for some reason
      await expect(page.locator('#field-localizedCheckbox')).not.toBeChecked()
    })

    test('should duplicate localized checkbox correctly', async () => {
      await page.goto(url.create)
      await changeLocale(page, defaultLocale)
      await fillValues({ description, title: englishTitle })
      await page.locator('#field-localizedCheckbox').click()
      await saveDocAndAssert(page)

      const collectionUrl = page.url()
      await changeLocale(page, spanishLocale)
      await expect(page.locator('#field-localizedCheckbox')).toBeEnabled()
      await page.reload() // TODO: remove this line, the checkbox _is not_ checked, but Playwright is unable to detect it without a reload for some reason
      await expect(page.locator('#field-localizedCheckbox')).not.toBeChecked()
      await changeLocale(page, defaultLocale)
      await openDocControls(page)
      await page.locator('#action-duplicate').click()
      await expect
        .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
        .not.toContain(collectionUrl)
      await changeLocale(page, spanishLocale)
      await expect(page.locator('#field-localizedCheckbox')).toBeEnabled()
      await page.reload() // TODO: remove this line, the checkbox _is not_ checked, but Playwright is unable to detect it without a reload for some reason
      await expect(page.locator('#field-localizedCheckbox')).not.toBeChecked()
    })

    test('should duplicate even if missing some localized data', async () => {
      await page.goto(urlWithRequiredLocalizedFields.create)
      await waitForFormReady(page)
      await changeLocale(page, defaultLocale)
      await page.locator('#field-title').fill(englishTitle)
      await page.locator('button.tabs-field__tab-button', { hasText: 'Main Nav' }).click()
      await addBlock({ blockToSelect: 'Text', fieldName: 'nav__layout', page })
      await page.locator('#field-nav__layout__0__text').waitFor({ state: 'visible' })
      await page.locator('#field-nav__layout__0__text').fill('test')
      await expect(page.locator('#field-nav__layout__0__text')).toHaveValue('test')
      await saveDocAndAssert(page)
      const originalID = await page.locator('.id-label').innerText()
      await openDocControls(page)
      await page.locator('#action-duplicate').click()

      await expect(page.locator('.payload-toast-container')).toContainText(
        'successfully duplicated',
      )

      await expect(page.locator('.id-label')).not.toContainText(originalID)
      await expect(page.locator('#field-title')).toHaveValue(englishTitle)
      await expect(page.locator('.id-label')).not.toContainText(originalID)
    })
  })

  describe('locale preference', () => {
    const createdDocIDs: string[] = []

    test.afterEach(async () => {
      await Promise.all(
        createdDocIDs.map((id) => payload.delete({ id, collection: localizedPostsSlug })),
      )
      createdDocIDs.length = 0
    })

    test('should set preference on locale change and use preference no locale param is present', async () => {
      await page.goto(url.create)
      await changeLocale(page, spanishLocale)
      await expect(page.locator('#field-title')).toBeEmpty()
      await fillValues({ title: spanishTitle })
      await saveDocAndAssert(page)
      await page.goto(url.list)
      await expect(page.locator('.row-1 .cell-title')).toContainText(spanishTitle)
    })

    test(
      'should save to the rendered locale after navigating back to a URL without a locale param',
      { tag: '@also-without-cache-components' },
      async () => {
        // TanStack revalidates history entries; Next restores the cached English render.
        const restoredLocale = currentFramework === 'tanstack-start' ? spanishLocale : defaultLocale
        const restoredTitle = restoredLocale === defaultLocale ? englishTitle : spanishTitle
        const restoredLabel = restoredLocale === defaultLocale ? 'English' : 'Spanish'

        const { id } = await payload.create({
          collection: localizedPostsSlug,
          data: { title: englishTitle },
          locale: defaultLocale,
        })

        createdDocIDs.push(id)
        await payload.update({
          id,
          collection: localizedPostsSlug,
          data: { title: spanishTitle },
          locale: spanishLocale,
        })

        await page.goto(url.edit(id))
        await expect(page.locator('#field-title')).toHaveValue(englishTitle)

        // Updates the locale preference to Spanish
        await changeLocale(page, spanishLocale)
        await expect(page.locator('#field-title')).toHaveValue(spanishTitle)

        // Each router must keep the rendered content, selection, and save locale aligned.
        await page.goBack()
        await expect(page).not.toHaveURL(/locale=/)
        await expect(page.locator('#field-title')).toHaveValue(restoredTitle)
        await expect(
          page.locator('.localizer.app-header__localizer .localizer__button-content'),
        ).toHaveText(restoredLabel)

        await expect
          .poll(async () => {
            const preference = await page.request.get(`${serverURL}/api/payload-preferences/locale`)
            return (await preference.json()).value
          })
          .toBe(restoredLocale)

        await page.goForward()
        await expect(page).toHaveURL(/locale=es/)
        await expect(page.locator('#field-title')).toHaveValue(spanishTitle)
        await expect(page.locator('.app-header__localizer .localizer__button-content')).toHaveText(
          'Spanish',
        )
        await expect
          .poll(async () => {
            const preference = await page.request.get(`${serverURL}/api/payload-preferences/locale`)
            return (await preference.json()).value
          })
          .toBe(spanishLocale)

        await page.goBack()
        await expect(page).not.toHaveURL(/locale=/)
        await expect(page.locator('#field-title')).toHaveValue(restoredTitle)
        await expect(page.locator('.app-header__localizer .localizer__button-content')).toHaveText(
          restoredLabel,
        )
        await expect
          .poll(async () => {
            const preference = await page.request.get(`${serverURL}/api/payload-preferences/locale`)
            return (await preference.json()).value
          })
          .toBe(restoredLocale)

        const editedTitle = `${restoredTitle} edited`

        await waitForFormReady(page)
        await page.locator('#field-title').fill('')
        await page.locator('#field-title').pressSequentially(editedTitle)
        await expect(page.locator('#field-title')).toHaveValue(editedTitle)
        await saveDocAndAssert(page)

        const {
          docs: [savedPost],
        } = await payload.find({
          collection: localizedPostsSlug,
          locale: 'all',
          where: { id: { equals: id } },
        })

        expect(savedPost?.title).toEqual({
          [defaultLocale]: restoredLocale === defaultLocale ? editedTitle : englishTitle,
          [spanishLocale]: restoredLocale === spanishLocale ? editedTitle : spanishTitle,
        })

        await page.getByRole('link', { name: 'Localized Posts', exact: true }).last().click()
        await expect(page.locator('.app-header__localizer .localizer__button-content')).toHaveText(
          restoredLabel,
        )
        await expect(page.locator('.cell-title', { hasText: editedTitle })).toBeVisible()
      },
    )

    test('should not render default locale in locale selector when prefs are not default', async () => {
      const { user } = await payload.login({
        collection: 'users',
        data: { email: devUser.email, password: devUser.password },
        overrideAccess: true,
      })

      await upsertPreferences({
        key: 'locale',
        payload,
        user,
        value: 'es',
      })

      await page.goto(url.list)

      // The localizer renders the translated locale label in .localizer__button-content
      const localeLabel = page.locator(
        '.localizer.app-header__localizer .localizer__button-content',
      )

      await expect(localeLabel).toHaveText('Spanish')
    })
  })

  describe('cached document drawer locale', () => {
    const otherTabs: Page[] = []
    const parentIDs: string[] = []
    const relatedIDs: string[] = []

    test.afterEach(async () => {
      await Promise.all(otherTabs.map((tab) => tab.close()))
      otherTabs.length = 0

      await Promise.all(
        parentIDs.map((id) => payload.delete({ id, collection: relationshipLocalizedSlug })),
      )
      await Promise.all(
        relatedIDs.map((id) => payload.delete({ id, collection: localizedPostsSlug })),
      )
      parentIDs.length = 0
      relatedIDs.length = 0
    })

    test(
      'should keep document edits in their rendered locale when another tab changes preferences',
      { tag: '@also-without-cache-components' },
      async () => {
        const english = 'English document in first tab'
        const spanish = 'Spanish document in second tab'
        const edited = 'English document edited in first tab'
        const { id } = await payload.create({
          collection: localizedPostsSlug,
          data: { title: english },
          locale: defaultLocale,
        })

        relatedIDs.push(id)
        await payload.update({
          id,
          collection: localizedPostsSlug,
          data: { title: spanish },
          locale: spanishLocale,
        })
        await page.goto(url.edit(id))
        await expect(page.locator('#field-title')).toHaveValue(english)

        const { page: otherTab } = await initPage({ context, serverURL })

        otherTabs.push(otherTab)
        await otherTab.goto(url.edit(id))
        await changeLocale(otherTab, spanishLocale)
        await expect(otherTab.locator('#field-title')).toHaveValue(spanish)
        await page.locator('#field-title').fill(edited)
        await saveDocAndAssert(page)
        await expect(page.locator('.app-header__localizer .localizer__button-content')).toHaveText(
          'English',
        )
        await expect(otherTab.locator('#field-title')).toHaveValue(spanish)

        const {
          docs: [savedPost],
        } = await payload.find({
          collection: localizedPostsSlug,
          locale: 'all',
          where: { id: { equals: id } },
        })
        const preference = await page.request.get(`${serverURL}/api/payload-preferences/locale`)

        expect(savedPost?.title).toEqual({ [defaultLocale]: edited, [spanishLocale]: spanish })
        expect(await preference.json()).toMatchObject({ value: spanishLocale })
      },
    )

    test(
      'should edit relationship drawers in the restored document locale after browser back',
      { tag: '@also-without-cache-components' },
      async () => {
        const restoredLocale = currentFramework === 'tanstack-start' ? spanishLocale : defaultLocale
        const otherLocale = restoredLocale === defaultLocale ? spanishLocale : defaultLocale
        const restoredLabel = restoredLocale === defaultLocale ? 'English' : 'Spanish'

        const english = 'Drawer English title'
        const spanish = 'Drawer Spanish title'
        const edited = 'Drawer title edited'
        const related = await payload.create({
          collection: localizedPostsSlug,
          data: { title: english },
          locale: defaultLocale,
        })

        relatedIDs.push(related.id)
        await payload.update({
          id: related.id,
          collection: localizedPostsSlug,
          data: { title: spanish },
          locale: spanishLocale,
        })

        const data = {
          relationMultiRelationTo: { relationTo: localizedPostsSlug, value: related.id },
        }
        const parent = await payload.create({
          collection: relationshipLocalizedSlug,
          data,
          locale: defaultLocale,
        })

        parentIDs.push(parent.id)
        await payload.update({
          id: parent.id,
          collection: relationshipLocalizedSlug,
          data,
          locale: spanishLocale,
        })
        await page.goto(urlRelationshipLocalized.edit(parent.id))
        await changeLocale(page, spanishLocale)
        await page.goBack()
        await expect(page).not.toHaveURL(/locale=/)
        await expect(page.locator('.app-header__localizer .localizer__button-content')).toHaveText(
          restoredLabel,
        )
        await expect
          .poll(async () => {
            const preference = await page.request.get(`${serverURL}/api/payload-preferences/locale`)
            return (await preference.json()).value
          })
          .toBe(restoredLocale)
        // Simulate another tab changing the shared preference after this page was restored.
        await page.request.post(`${serverURL}/api/payload-preferences/locale`, {
          data: { value: otherLocale },
        })
        await openDocDrawer({
          page,
          selector: '#field-relationMultiRelationTo .relationship--single-value__drawer-toggler',
        })

        const drawer = page.getByRole('dialog', { name: 'Editing Localized Post', exact: true })

        await expect(
          drawer.getByRole('textbox', { name: `Full title — ${restoredLocale}`, exact: true }),
        ).toHaveValue(restoredLocale === defaultLocale ? english : spanish)
        await drawer
          .getByRole('textbox', { name: `Full title — ${restoredLocale}`, exact: true })
          .fill(edited)
        await drawer.getByRole('button', { name: 'Save', exact: true }).click()
        await expect(page.locator('.payload-toast-container')).toContainText('successfully')
        await drawer.getByRole('button', { name: 'Close', exact: true }).click()
        const preference = await page.request.get(`${serverURL}/api/payload-preferences/locale`)

        expect(await preference.json()).toMatchObject({ value: otherLocale })
        await expect(page.locator('.app-header__localizer .localizer__button-content')).toHaveText(
          restoredLabel,
        )

        const {
          docs: [savedPost],
        } = await payload.find({
          collection: localizedPostsSlug,
          locale: 'all',
          where: { id: { equals: related.id } },
        })

        expect(savedPost?.title).toEqual({
          [defaultLocale]: restoredLocale === defaultLocale ? edited : english,
          [spanishLocale]: restoredLocale === spanishLocale ? edited : spanish,
        })
      },
    )
  })

  describe('localized relationships', () => {
    test('ensure relationship field fetches are localized as well', async () => {
      await changeLocale(page, spanishLocale)
      await navigateToDoc(page, url)
      await page.locator('#field-children .rs__control').click()
      await expect(getSelectMenu({ page })).toContainText('spanish-relation2')
    })

    test('ensure relationship edit drawers are opened in currently selected locale', async () => {
      await changeLocale(page, spanishLocale)
      await navigateToDoc(page, urlRelationshipLocalized)
      const drawerToggler =
        '#field-relationMultiRelationTo .relationship--single-value__drawer-toggler'
      await expect(page.locator(drawerToggler)).toBeEnabled()
      await openDocDrawer({ page, selector: drawerToggler })
      await expect(page.locator('.doc-drawer__title')).toContainText('spanish-relation2')
      await page.locator('.doc-drawer__header-close').click()
    })
  })

  describe('copy localized data', () => {
    test('should show Copy To Locale button and drawer', async () => {
      await changeLocale(page, defaultLocale)
      await navigateToDoc(page, url)
      await openCopyToLocaleDrawer(page)
      await expect(page.locator('.copy-locale-data__content')).toBeVisible()
      await page.locator('#close-drawer__copy-locale').click()
    })

    test('should copy data to correct locale', async () => {
      await createAndSaveDoc(page, url, { title })
      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'Spanish')
      await runCopy({ page, toLocale: spanishLocale })
      await expect(page.locator('#field-title')).toHaveValue(title)
      await changeLocale(page, defaultLocale)
    })

    test('should copy nested array to locale', async () => {
      const sampleText = 'Copy this text'
      const nestedArrayURL = new AdminUrlUtil(serverURL, nestedToArrayAndBlockCollectionSlug)
      await page.goto(nestedArrayURL.create)
      await changeLocale(page, 'ar')
      await addArrayRow(page, { fieldName: 'topLevelArray' })

      const arrayField = page.locator('#field-topLevelArray__0__localizedText')
      await expect(arrayField).toBeVisible()
      await arrayField.fill(sampleText)
      await saveDocAndAssert(page)

      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'English')
      await runCopy({ page, toLocale: defaultLocale })

      await expect(arrayField).toHaveValue(sampleText)
    })

    test('should default source locale to current locale', async () => {
      await changeLocale(page, spanishLocale)
      await createAndSaveDoc(page, url, { title })
      await openCopyToLocaleDrawer(page)
      const fromLocaleField = page.locator('#field-fromLocale')
      await expect(fromLocaleField).toContainText('Spanish')
      await page.locator('#close-drawer__copy-locale').click()
    })

    test('should not overwrite existing data when overwrite is unchecked', async () => {
      await changeLocale(page, defaultLocale)
      await createAndSaveDoc(page, url, { description, title: englishTitle })

      await changeLocale(page, spanishLocale)
      await fillValues({ description: 'Spanish description', title: spanishTitle })
      await saveDocAndAssert(page)

      await changeLocale(page, defaultLocale)
      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'Spanish')
      const overwriteCheckbox = page.locator('#field-overwriteExisting')
      await expect(overwriteCheckbox).not.toBeChecked()
      await runCopy({ page, toLocale: spanishLocale })

      await expect(page.locator('#field-title')).toHaveValue(spanishTitle)
      await expect(page.locator('#field-description')).toHaveValue('Spanish description')
    })

    test('should overwrite existing data when overwrite is checked', async () => {
      await changeLocale(page, defaultLocale)
      await createAndSaveDoc(page, url, { description, title: englishTitle })
      await changeLocale(page, spanishLocale)
      await fillValues({ title: spanishTitle })
      await saveDocAndAssert(page)
      await changeLocale(page, defaultLocale)
      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'Spanish')
      const overwriteCheckbox = page.locator('#field-overwriteExisting')
      await overwriteCheckbox.click()
      await runCopy({ page, toLocale: spanishLocale })
      await page.locator('#field-title').waitFor({ state: 'visible' })
      await expect(page.locator('#field-title')).toHaveValue(englishTitle)
    })

    test('should not include current locale in toLocale options', async () => {
      await changeLocale(page, defaultLocale)
      await createAndSaveDoc(page, url, { title })
      await openCopyToLocaleDrawer(page)
      const toLocaleDropdown = page.locator('#field-toLocale')
      await toLocaleDropdown.click()

      const options = await page
        .locator('.rs__option')
        .evaluateAll((els) => els.map((el) => el.textContent))

      await expect.poll(() => options).not.toContain('English')
      await page.locator('#close-drawer__copy-locale').click()
    })

    test('should handle back to back copies', async () => {
      await changeLocale(page, defaultLocale)
      await createAndSaveDoc(page, url, { title })

      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'Spanish')
      await runCopy({ page, toLocale: spanishLocale })
      await expect(page.locator('#field-title')).toHaveValue(title)

      const regexPattern = /locale=es/
      await expect(page).toHaveURL(regexPattern)

      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'Hungarian')
      await runCopy({ page, toLocale: hungarianLocale })
      await expect(page.locator('#field-title')).toHaveValue(title)
    })

    test('should throw error if unsaved data', async () => {
      await createAndSaveDoc(page, url, { title })
      await fillValues({ title: 'updated' })
      const docControls = page.locator('.doc-controls__popup')
      await docControls.click()

      const copyButton = page.locator('#copy-locale-data__button')
      await expect(copyButton).toBeVisible()
      await copyButton.click()

      await expect(page.locator('.payload-toast-container')).toContainText('unsaved')
    })

    test('should show error when copying to locale without update access', async () => {
      await changeLocale(page, spanishLocale)
      await page.goto(urlLocaleRestricted.create)
      await page.locator('#field-title').fill('Spanish title')
      await saveDocAndAssert(page)

      // Try to copy to English (no access)
      await openCopyToLocaleDrawer(page)

      const toLocaleDropdown = page.locator('#field-toLocale')
      await toLocaleDropdown.click()
      await page.locator('.rs__option').filter({ hasText: 'English' }).click()
      const copyButton = page
        .locator('.copy-locale-data__sub-header button')
        .filter({ hasText: 'Copy' })
      await copyButton.click()

      // Should show error
      await expect(page.locator('.payload-toast-container .toast-error')).toBeVisible()
    })

    test('should not lose source locale data when copying with autosave enabled', async () => {
      // This tests that copy-to-locale doesn't cause data loss
      // when operating on a collection with autosave enabled (blocks-fields)

      // Create a document with blocks content in en locale
      await changeLocale(page, defaultLocale)
      await page.goto(urlBlocks.create)

      // Fill in the title
      const titleField = page.locator('#field-title')
      await titleField.fill('English Block Title')

      // Add a block with content
      await addBlock({ blockToSelect: 'Block Inside Block', fieldName: 'content', page })
      const blockTextField = page.locator('#field-content__0__text')
      await blockTextField.fill('English block text content')

      // Wait for autosave to complete
      await waitForAutoSaveToRunAndComplete(page)

      // Verify autosave worked
      await expect(titleField).toHaveValue('English Block Title')
      await expect(blockTextField).toHaveValue('English block text content')

      // Copy to Spanish locale
      await openCopyToLocaleDrawer(page)
      await setToLocale(page, 'Spanish')
      await runCopy({ page, toLocale: spanishLocale })

      // Wait for the form to be ready after copy/navigation
      await waitForFormReady(page)

      // Verify Spanish locale has the copied data
      await expect(page.locator('#field-title')).toHaveValue('English Block Title')

      // CRITICAL: Switch back to English and verify data is NOT lost
      await changeLocale(page, defaultLocale)

      await expect(page.locator('#field-title')).toHaveValue('English Block Title')
      await expect(page.locator('#field-content__0__text')).toHaveValue(
        'English block text content',
      )
    })

    test('should show copy to locale in dot menu for globals without drafts', async () => {
      const globalURL = new AdminUrlUtil(serverURL, 'global-text')
      await page.goto(globalURL.global('global-text'))

      await openDocControls(page)

      await expect(page.locator('#copy-locale-data__button')).toBeVisible()
      await expect(page.locator('#action-create')).not.toBeAttached()
      await expect(page.locator('#action-delete')).not.toBeAttached()
      await expect(page.locator('#action-duplicate')).not.toBeAttached()
      await expect(page.locator('#action-unpublish')).not.toBeAttached()
    })
  })

  describe('locale change', () => {
    test('should disable fields during locale change', async () => {
      await page.goto(url.create)
      await changeLocale(page, defaultLocale)
      await expect(page.locator('#field-title')).toBeEnabled()

      await openLocaleSelector(page)

      const localeToSelect = page
        .locator('.popup__content .popup-button-list__button')
        .locator('.localizer__locale-code', {
          hasText: `${spanishLocale}`,
        })

      // only throttle test after initial load to avoid timeouts
      const stopThrottling = await throttleTest({
        context,
        delay: 'Fast 4G',
        page,
      })

      await localeToSelect.click()
      await expect(page.locator('#field-title')).toBeDisabled()

      const regexPattern = new RegExp(`locale=${spanishLocale}`)
      await expect(page).toHaveURL(regexPattern)
      await expect(page.locator('#field-title')).toBeEnabled()
      await closeLocaleSelector(page)

      await stopThrottling()
    })

    test('should not show fallback data after saving data', async () => {
      await page.goto(url.create)
      await changeLocale(page, defaultLocale)
      await page.locator('#field-title').fill(title)

      await saveDocAndAssert(page)
      await changeLocale(page, spanishLocale)

      // POST data
      await page.locator('#field-description').fill('non-localized description')
      await saveDocAndAssert(page)

      // POST updated data
      await page.locator('#field-description').fill('non-localized description 2')
      await saveDocAndAssert(page)

      // The title should not have posted with a value
      await expect
        .poll(() => page.locator('#field-title').inputValue(), {
          timeout: POLL_TOPASS_TIMEOUT,
        })
        .not.toBe(title)
    })

    test('should warn before discarding unsaved changes on locale change', async () => {
      const unsavedTitle = 'unsaved title'

      await page.goto(url.create)
      await page.locator('#field-title').fill(title)
      await saveDocAndAssert(page)
      await page.locator('#field-title').fill(unsavedTitle)

      await openLocaleSelector(page)
      await page
        .locator('.popup__content .popup-button-list__button')
        .filter({ has: page.locator(`[data-locale="${spanishLocale}"]`) })
        .click()

      await expect(page.locator('#leave-without-saving')).toBeVisible()
      await expect(page).not.toHaveURL(new RegExp(`locale=${spanishLocale}`))

      await page.locator('#leave-without-saving [data-dialog-action="cancel"]').click()

      await expect(page.locator('#leave-without-saving')).toBeHidden()
      await expect(page.locator('#field-title')).toHaveValue(unsavedTitle)
    })

    test('should change locale after confirming leave without saving', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill(title)
      await saveDocAndAssert(page)
      await page.locator('#field-title').fill('unsaved title')

      await openLocaleSelector(page)
      await page
        .locator('.popup__content .popup-button-list__button')
        .filter({ has: page.locator(`[data-locale="${spanishLocale}"]`) })
        .click()

      await page.locator('#leave-without-saving [data-dialog-action="confirm"]').click()

      await expect(page).toHaveURL(new RegExp(`locale=${spanishLocale}`))
      await waitForFormReady(page)
      await expect(page.locator('#field-title')).not.toHaveValue('unsaved title')
    })

    test('should keep list view query params on locale change', async () => {
      await page.goto(url.list)
      await sortColumn(page, { fieldPath: 'title', targetState: 'desc' })

      await changeLocale(page, spanishLocale)

      await expect(page).toHaveURL(/sort=-title/)
    })
  })

  describe('fallback checkbox', () => {
    test('should show fallback checkbox for non-default locale', async () => {
      await createLocalizedArrayItem(page, arrayWithFallbackURL)

      const fallbackCheckbox = page.locator('#field-items', {
        hasText: 'Fallback to default locale',
      })
      await expect(fallbackCheckbox).toBeVisible()
    })

    test('should save document successfully when fallback checkbox is checked', async () => {
      await createLocalizedArrayItem(page, arrayWithFallbackURL)

      const checkbox = page.locator('#field-items input[type="checkbox"]')
      // have to uncheck and check again to allow save
      await checkbox.click()
      await expect(checkbox).not.toBeChecked()
      await checkbox.click()
      await expect(checkbox).toBeChecked()
      await saveDocAndAssert(page)
    })

    test('should save correct data when fallback checkbox is checked', async () => {
      await createLocalizedArrayItem(page, arrayWithFallbackURL)

      const checkbox = page.locator('#field-items input[type="checkbox"]')
      // have to uncheck and check again to allow save
      await checkbox.click()
      await expect(checkbox).not.toBeChecked()
      await checkbox.click()
      await expect(checkbox).toBeChecked()
      await saveDocAndAssert(page)

      const id = page.url().split('/').pop()
      const apiURL = formatAdminURL({
        apiRoute: '/api',
        path: `/${arrayWithFallbackCollectionSlug}/${id}`,
        serverURL,
      })
      await page.goto(apiURL)
      const data = await page.evaluate(() => {
        return JSON.parse(document.querySelector('body')?.innerText || '{}')
      })

      // should see fallback data when querying the locale individually
      await expect.poll(() => data.items[0].text).toBe('test')

      const apiURLAll = apiURL.replace('es', 'all')
      await page.goto(apiURLAll)
      const dataAll = await page.evaluate(() => {
        return JSON.parse(document.querySelector('body')?.innerText || '{}')
      })
      // should not see fallback data when querying all locales
      // - sql it will be undefined
      // - mongodb it will be null
      await expect
        .poll(() => {
          return !dataAll.items?.es
        })
        .toBeTruthy()
    })

    test('blocks - should show fallback checkbox for non-default locale', async () => {
      // Navigate to page first (previous test may have left page on API endpoint)
      await page.goto(urlBlocks.create)
      await changeLocale(page, 'en')
      const titleLocator = page.locator('#field-title')
      await titleLocator.fill('Block Test')
      await addBlock({ blockToSelect: 'Block Inside Block', fieldName: 'content', page })
      const rowTextInput = page.locator(`#field-content__0__text`)
      await rowTextInput.fill('text')
      await saveDocAndAssert(page)

      await changeLocale(page, spanishLocale)
      await titleLocator.fill('PT Block Test')
      await waitForAutoSaveToRunAndComplete(page)
      const fallbackCheckbox = page.locator('#field-content', {
        hasText: 'Fallback to default locale',
      })

      await expect(fallbackCheckbox).toBeVisible()
    })

    test.fixme('blocks - should successfully save with the fallback', async () => {
      // TODO: Fix this test. It never succeeded.
      // The only reason it passed after a retry was because after it fails, it will set the locale to pt. When it then retries, it will incorrectly start with pt instead of en.
      await page.goto(urlBlocks.create)

      await addBlock({ blockToSelect: 'Block Inside Block', fieldName: 'content', page })
      const rowTextInput = page.locator(`#field-content__0__text`)
      await rowTextInput.fill('text')
      await saveDocAndAssert(page)
      await changeLocale(page, 'pt')
      await rowTextInput.fill('changed')
      await waitForAutoSaveToRunAndComplete(page)
      await saveDocAndAssert(page)
      const docID = page.url().split('/').pop()?.split('?').shift()

      const doc = await payload.find({
        collection: 'blocks-fields',
        locale: 'all',
        where: { id: { equals: docID } },
        overrideAccess: true,
      })

      expect(doc.docs).toHaveLength(1)
    })
  })

  test('should use label in search filter when string or object', async () => {
    await page.goto(url.list)
    const searchInput = page.locator('#search-filter-input')
    await expect(searchInput).toBeVisible()
    await expect(searchInput).toHaveAttribute('placeholder', 'Search')
  })

  describe('publish specific locale', () => {
    test('should create post in correct locale when publishing a specific locale', async () => {
      await page.goto(urlPostsWithDrafts.create)
      await changeLocale(page, 'es')
      await fillValues({ title: 'Created In Spanish' })
      await saveDocAndAssert(page)

      await expect(page.locator('#field-title')).toHaveValue('Created In Spanish')
      await changeLocale(page, defaultLocale)
      await expect(page.locator('#field-title')).toBeEmpty()
    })

    test('blocks - ensure publish locale popup is visible on smaller screen sizes', async () => {
      // This verifies that the Popup component is not hidden behind overflow: hidden of the parent element,
      // which is set for smaller screen sizes.
      // This was an issue until createPortal was introduced in the Popup component.
      await page.setViewportSize({ height: 720, width: 480 })
      await page.goto(urlBlocks.create)
      await page.locator('.form-submit .popup-button').click()

      const popup = page.locator('.popup__content')
      await expect(popup).toBeVisible()

      // Verify popup is actually visible (not clipped by overflow: hidden)
      // by checking if elementFromPoint at popup's center returns the popup or its child
      const box = await popup.boundingBox()
      expect(box).not.toBeNull()

      const centerX = box!.x + box!.width / 2
      const centerY = box!.y + box!.height / 2

      const isActuallyVisible = await page.evaluate(
        ({ selector, x, y }) => {
          const popup = document.querySelector(selector)
          const elementAtPoint = document.elementFromPoint(x, y)
          return popup?.contains(elementAtPoint) ?? false
        },
        { selector: '.popup__content', x: centerX, y: centerY },
      )

      expect(isActuallyVisible).toBe(true)
    })

    describe('unpublish button', () => {
      test('should show unpublish in specific locale when localized fields exist', async () => {
        await page.goto(urlAllFieldsLocalized.create)
        await page.locator('#field-text').fill('EN Published')
        await saveDocAndAssert(page)
        await openDocControls(page)

        await expect(page.locator('#action-unpublish')).toBeVisible()
        await expect(page.locator('#action-unpublish-locale')).toBeVisible()
      })

      test('should not show unpublish in specific locale when no localized fields exist', async () => {
        await page.goto(noLocalizedFieldsURL.create)
        await page.locator('#field-text').fill('EN Published')
        await saveDocAndAssert(page)
        await openDocControls(page)

        await expect(page.locator('#action-unpublish')).toBeVisible()
        await expect(page.locator('#action-unpublish-locale')).toHaveCount(0)
      })
    })
  })

  test('should not show publish all locales option when no localized fields exist', async () => {
    await page.goto(urlPostsWithDrafts.create)
    await expect(page.locator('#publish-all-locales')).toHaveCount(1)
    await page.goto(noLocalizedFieldsURL.create)
    await expect(page.locator('#publish-all-locales')).toHaveCount(0)
  })

  describe('duplicate selected locales', () => {
    test('should duplicate document with data from selected locales', async () => {
      test.slow()

      await page.goto(urlPostsWithDrafts.create)
      await changeLocale(page, defaultLocale)
      await fillValues({ title: 'English Title' })
      await saveDocAndAssert(page)
      const id = await page.locator('.id-label').getAttribute('title')

      await changeLocale(page, spanishLocale)
      await fillValues({ title: 'Spanish Title' })
      await saveDocAndAssert(page)

      await changeLocale(page, 'pt')
      await fillValues({ title: 'Portuguese Title' })
      await saveDocAndAssert(page)

      await openDocControls(page)
      await page.locator('#action-duplicate-locales').click()

      await expect(page.locator('.select-locales-drawer__content')).toBeVisible()
      await page
        .locator('.select-locales-drawer__item', { hasText: 'English' })
        .locator('input')
        .click()
      await page
        .locator('.select-locales-drawer__item', { hasText: 'Portuguese' })
        .locator('input')
        .click()
      const confirmButton = page.locator('#\\#action-duplicate-confirm')
      await expect(confirmButton).toBeEnabled()
      await confirmButton.click()
      await expect(page.locator('.payload-toast-container')).toContainText(
        'successfully duplicated',
      )
      // Close all toasts to prevent them from interfering with subsequent tests. E.g. the following could happen
      await closeAllToasts(page)

      await page.waitForURL((url) => !url.toString().includes(id))

      // Wait for page to be ready after duplicate redirect
      await expect(page.locator('.localizer .popup__trigger-wrap > button')).toBeVisible()
      await waitForFormReady(page)
      await changeLocale(page, defaultLocale)
      await expect(page.locator('#field-title')).toHaveValue('English Title')
      await changeLocale(page, spanishLocale)
      await expect(page.locator('#field-title')).toBeEmpty()
      await changeLocale(page, 'pt')
      await expect(page.locator('#field-title')).toHaveValue('Portuguese Title')
    })
  })

  describe('localize status', () => {
    test('should not show stale data modal when editing a localized global draft', async () => {
      const globalEndpoint = `${serverURL}/api/globals/${globalWithDraftsSlug}`
      const englishResponse = await page.request.post(`${globalEndpoint}?locale=en`, {
        data: { _status: 'published', text: 'EN Published' },
      })
      const spanishResponse = await page.request.post(`${globalEndpoint}?locale=es`, {
        data: { _status: 'published', text: 'ES Published' },
      })
      const draftResponse = await page.request.post(`${globalEndpoint}?locale=es&draft=true`, {
        data: { _status: 'draft', text: 'ES Draft' },
      })

      expect(englishResponse.ok()).toBe(true)
      expect(spanishResponse.ok()).toBe(true)
      expect(draftResponse.ok()).toBe(true)

      await page.goto(`${url.global(globalWithDraftsSlug)}?locale=es`)
      await waitForFormReady(page)
      await expect(page.locator('#field-text')).toHaveValue('ES Draft')

      const pageURL = page.url()
      const formStateResponse = page.waitForResponse((response) => {
        const request = response.request()

        return isFormStateRequest({ pageURL, request }) && response.status() === 200
      })

      await page.locator('#field-text').fill('Updated ES Draft')
      await formStateResponse

      await expect(page.locator('#document-stale-data')).toBeHidden()

      await saveDocAndAssert(page, '#action-save-draft')
      await page.reload()
      await waitForFormReady(page)
      await expect(page.locator('#field-text')).toHaveValue('Updated ES Draft')
    })

    describe('versions list', () => {
      test('should show currently published doc in version list', async () => {
        await changeLocale(page, defaultLocale)
        await page.goto(urlAllFieldsLocalized.create)

        // draft en
        await page.locator('#field-text').fill('EN Draft')
        await saveDocAndAssert(page, '#action-save-draft')

        const docID = (await page.locator('.render-title').getAttribute('data-doc-id')) as string

        // publish en
        await page.locator('#field-text').fill('EN Published')
        await saveDocAndAssert(page)

        await page.goto(urlAllFieldsLocalized.versions(docID))

        const firstRow = page.locator('tbody tr').first()
        await expect(firstRow.locator('.status-cell span')).toHaveText('Currently Published')
      })

      test('should only show published status when viewing the published locale', async () => {
        await changeLocale(page, defaultLocale)
        await page.goto(urlAllFieldsLocalized.create)

        // publish en
        await page.locator('#field-text').fill('EN Published')
        await saveDocAndAssert(page)

        const docID = (await page.locator('.render-title').getAttribute('data-doc-id')) as string

        // draft en
        await page.locator('#field-text').fill('EN Draft')
        await saveDocAndAssert(page, '#action-save-draft')

        await changeLocale(page, spanishLocale)

        // publish es
        await page.locator('#field-text').fill('ES Published')
        await saveDocAndAssert(page)

        await page.goto(urlAllFieldsLocalized.versions(docID))
        await changeLocale(page, defaultLocale)

        const firstRow = page.locator('tbody tr').first()
        await expect(firstRow.locator('.status-cell span')).toHaveText('Current Draft')
      })
    })
  })

  describe('RTL Lexical richtext', () => {
    test('should render the Lexical editor with RTL direction when Arabic locale is active', async () => {
      await page.goto(richTextURL.create)
      await changeLocale(page, 'ar')

      const editorContainer = page.locator('.rich-text-lexical .editor-container')
      await expect(editorContainer).toBeVisible()

      // editor-container should have dir="rtl" from locale detection
      await expect(editorContainer).toHaveAttribute('dir', 'rtl')

      // The paragraph element should have direction: rtl (from CSS rule targeting [dir="auto"] inside RTL container)
      const paragraph = page.locator('.rich-text-lexical .ContentEditable__root p').first()
      await expect(paragraph).toHaveCSS('direction', 'rtl')
    })

    test('should not render the Lexical editor with RTL direction when English locale is active', async () => {
      await page.goto(richTextURL.create)

      const editorContainer = page.locator('.rich-text-lexical .editor-container')
      await expect(editorContainer).toBeVisible()

      await expect(editorContainer).not.toHaveAttribute('dir', 'rtl')

      const paragraph = page.locator('.rich-text-lexical .ContentEditable__root p').first()
      await expect(paragraph).not.toHaveCSS('direction', 'rtl')
    })

    test('should have RTL direction in the Lexical editor before typing', async () => {
      await page.goto(richTextURL.create)
      await changeLocale(page, 'ar')

      // Even before typing, the empty paragraph should be RTL due to our CSS fix.
      // Without the fix, dir="auto" on an empty paragraph defaults to LTR.
      const paragraph = page.locator('.rich-text-lexical .ContentEditable__root p').first()
      await expect(paragraph).toHaveCSS('direction', 'rtl')
    })
  })

  describe('unique localized field validation errors', () => {
    test('should show correct field name in toast and highlight seoTitle inside tabs on duplicate unique value', async () => {
      await page.goto(urlWithRequiredLocalizedFields.create)
      await waitForFormReady(page)
      await changeLocale(page, defaultLocale)

      const uniqueSeoTitle = `seo-e2e-unique-${Date.now()}`

      await payload.create({
        collection: withRequiredLocalizedFields,
        data: {
          nav: {
            layout: [
              {
                blockType: 'text',
                text: 'existing block',
              },
            ],
          },
          seoTitle: uniqueSeoTitle,
          title: 'Existing doc title',
        },
        locale: defaultLocale,
        overrideAccess: true,
      })

      // seoTitle is in the SEO tab (active by default) — fill it first
      await page.locator('#field-seoTitle').fill(uniqueSeoTitle)
      await page.locator('#field-title').fill('Second doc title')

      await page.locator('button.tabs-field__tab-button', { hasText: 'Main Nav' }).click()
      await addBlock({ blockToSelect: 'Text', fieldName: 'nav__layout', page })
      await page.locator('#field-nav__layout__0__text').waitFor({ state: 'visible' })
      await page.locator('#field-nav__layout__0__text').fill('test block')

      // Switch back to SEO tab so the field error tooltip is visible after save
      await page.locator('button.tabs-field__tab-button', { hasText: 'SEO' }).click()

      await saveDocAndAssert(page, '#action-save', 'error', { disableDismissAllToasts: true })

      // 1. Toast error message should reference 'seoTitle', not 'seoTitle.en'
      const errorToast = page.locator('.payload-toast-container .toast-error')
      await expect(errorToast).toBeVisible()
      await expect(errorToast.locator('[data-testid="field-error"]')).toHaveText('seoTitle')

      await closeAllToasts(page)

      // 2. SEO tab button should be highlighted with an error pill
      const seoTabButton = page.locator('button.tabs-field__tab-button', { hasText: 'SEO' })
      await expect(seoTabButton).toHaveClass(/tabs-field__tab-button--has-error/)
      await expect(seoTabButton.locator('.error-pill')).toBeVisible()

      // 3. The seoTitle field itself should be in error state
      await expect(page.locator('.field-type.text:has(#field-seoTitle)')).toHaveClass(/\berror\b/)
    })
  })

  describe.skip('A11y', () => {
    test.fixme('Locale picker should have no accessibility violations', async ({}, testInfo) => {
      await page.goto(url.list)

      const scanResults = await runAxeScan({
        exclude: ['main'],
        include: ['.localizer'],
        page,
        testInfo,
      })

      expect(scanResults.violations.length).toBe(0)
    })
  })
})

async function createLocalizedArrayItem(page: Page, url: AdminUrlUtil) {
  await changeLocale(page, defaultLocale)
  await page.goto(url.create)
  await addArrayRow(page, { fieldName: 'items' })
  const textField = page.locator('#field-items__0__text')
  await textField.fill('test')
  await saveDocAndAssert(page)
  await changeLocale(page, spanishLocale)
}

async function fillValues(data: Partial<LocalizedPost>) {
  const { description: descVal, title: titleVal } = data

  if (titleVal) {
    await page.locator('#field-title').fill(titleVal)
  }
  if (descVal) {
    await page.locator('#field-description').fill(descVal)
  }
}

async function runCopy({ page, toLocale }: { page: Page; toLocale: string }) {
  await page.locator('.copy-locale-data__sub-header button').click()

  const regexPattern = new RegExp(`locale=${toLocale}`)
  await expect(page).toHaveURL(regexPattern)
}

async function createAndSaveDoc(page: Page, url: AdminUrlUtil, values: Partial<LocalizedPost>) {
  await page.goto(url.create)
  await fillValues(values)
  await saveDocAndAssert(page)
}

async function openCopyToLocaleDrawer(page: Page) {
  await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
  await page.locator('#copy-locale-data__button').click()
  await expect(page.locator('#copy-locale')).toBeVisible()
  await expect(page.locator('.copy-locale-data__content')).toBeVisible()
}

async function setToLocale(page: Page, locale: string) {
  const toField = page.locator('#field-toLocale')
  await toField.click({ delay: 100 })
  const options = page.locator('.rs__option')
  await options.locator(`text=${locale}`).click()
}
