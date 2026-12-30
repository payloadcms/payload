import type { Locator, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import { mapAsync } from 'payload'
import * as qs from 'qs-esm'

import type { Config, Geo, Post, Virtual } from '../../payload-types.js'

import { exactText, getRoutes, openColumnControls } from '../../../__helpers/e2e/helpers.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../../../__setup/e2e/initPage.js'
import { BASE_PATH, customAdminRoutes } from '../../shared.js'
import {
  arrayCollectionSlug,
  customFieldsSlug,
  customViews1CollectionSlug,
  formatDocURLCollectionSlug,
  geoCollectionSlug,
  listDrawerSlug,
  placeholderCollectionSlug,
  postsCollectionSlug,
  uploadCollectionSlug,
  uploadTwoCollectionSlug,
  virtualsSlug,
  with300DocumentsSlug,
} from '../../slugs.js'
process.env.NEXT_BASE_PATH = BASE_PATH

const { beforeAll, beforeEach, describe } = test

const title = 'Title'
const description = 'Description'

let payload: PayloadTestSDK<Config>

import { readFile } from 'node:fs/promises'
import path from 'path'
import { formatAdminURL, wait } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'

import {
  clickColumnSelectorItem,
  getColumnSelectorItem,
  openListColumns,
  reorderColumns,
  sortColumn,
  toggleColumn,
  toggleColumns,
  waitForColumnInURL,
} from '../../../__helpers/e2e/columns/index.js'
import { addListFilter, openListFilters } from '../../../__helpers/e2e/filters/index.js'
import { getRowByCellValueAndAssert } from '../../../__helpers/e2e/getRowByCellValueAndAssert.js'
import { goToNextPage, goToPreviousPage } from '../../../__helpers/e2e/goToNextPage.js'
import { goToFirstCell } from '../../../__helpers/e2e/navigateToDoc.js'
import { deletePreferences, upsertPreferences } from '../../../__helpers/e2e/preferences.js'
import { getSelectMenu } from '../../../__helpers/e2e/selectInput.js'
import { expectPerPageLimits, setPerPageLimit } from '../../../__helpers/e2e/setPerPageLimit.js'
import { openDocDrawer } from '../../../__helpers/e2e/toggleDocDrawer.js'
import { closeListDrawer } from '../../../__helpers/e2e/toggleListDrawer.js'
import { openNav } from '../../../__helpers/e2e/toggleNav.js'
import { reInitializeDB } from '../../../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { listViewSelectAPISlug } from '../../../admin/collections/ListViewSelectAPI/index.js'
import { noTimestampsSlug } from '../../../admin/collections/NoTimestamps.js'
import { devUser } from '../../../credentials.js'
import { EXPECT_TIMEOUT, TEST_TIMEOUT_LONG } from '../../../playwright.config.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

describe('List View', () => {
  let page: Page
  let geoUrl: AdminUrlUtil
  let arrayUrl: AdminUrlUtil
  let postsUrl: AdminUrlUtil
  let baseListFiltersUrl: AdminUrlUtil
  let customViewsUrl: AdminUrlUtil
  let with300DocumentsUrl: AdminUrlUtil
  let withListViewUrl: AdminUrlUtil
  let placeholderUrl: AdminUrlUtil
  let disableBulkEditUrl: AdminUrlUtil
  let formatDocURLUrl: AdminUrlUtil
  let user: any
  let virtualsUrl: AdminUrlUtil
  let noTimestampsUrl: AdminUrlUtil
  let customFieldsUrl: AdminUrlUtil

  let serverURL: string
  let adminRoutes: ReturnType<typeof getRoutes>

  beforeAll(async ({ browser }, testInfo) => {
    const prebuild = false // Boolean(process.env.CI)

    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({
      dirname,
      prebuild,
    }))

    geoUrl = new AdminUrlUtil(serverURL, geoCollectionSlug)
    arrayUrl = new AdminUrlUtil(serverURL, arrayCollectionSlug)
    postsUrl = new AdminUrlUtil(serverURL, postsCollectionSlug)
    with300DocumentsUrl = new AdminUrlUtil(serverURL, with300DocumentsSlug)
    baseListFiltersUrl = new AdminUrlUtil(serverURL, 'base-list-filters')
    customViewsUrl = new AdminUrlUtil(serverURL, customViews1CollectionSlug)
    withListViewUrl = new AdminUrlUtil(serverURL, listDrawerSlug)
    placeholderUrl = new AdminUrlUtil(serverURL, placeholderCollectionSlug)
    disableBulkEditUrl = new AdminUrlUtil(serverURL, 'disable-bulk-edit')
    formatDocURLUrl = new AdminUrlUtil(serverURL, formatDocURLCollectionSlug)
    virtualsUrl = new AdminUrlUtil(serverURL, virtualsSlug)
    noTimestampsUrl = new AdminUrlUtil(serverURL, noTimestampsSlug)
    customFieldsUrl = new AdminUrlUtil(serverURL, customFieldsSlug)
    const context = await browser.newContext()
    ;({ page } = await initPage({ context, customAdminRoutes, serverURL }))

    adminRoutes = getRoutes({ customAdminRoutes })

    user = await payload.login({
      collection: 'users',
      data: {
        email: devUser.email,
        password: devUser.password,
      },
      overrideAccess: true,
    })
  })

  beforeEach(async () => {
    await reInitializeDB({
      serverURL,
    })

    await ensureCompilationIsDone({ customAdminRoutes, page, serverURL })

    // delete all posts created by the seed
    await deleteAllPosts()
    await page.goto(postsUrl.list)
    await expect(page.locator(tableRowLocator)).toBeHidden()

    await createPost({ title: 'post1' })
    await createPost({ title: 'post2' })
    await page.reload()
    await expect(page.locator(tableRowLocator)).toHaveCount(2)
  })

  const tableRowLocator = 'table > tbody > tr'

  describe('list view descriptions', () => {
    test('should render static collection descriptions', async () => {
      await page.goto(postsUrl.list)
      await expect(
        page.locator('.custom-view-description', {
          hasText: exactText('This is a custom collection description.'),
        }),
      ).toBeVisible()
    })

    test('should render dynamic collection description components', async () => {
      await page.goto(customViewsUrl.list)
      await expect(
        page.locator('.custom-view-description', {
          hasText: exactText('This is a custom view description component.'),
        }),
      ).toBeVisible()
    })
  })

  describe('list view table', () => {
    const fallbackDocumentIDs: (number | string)[] = []

    test.afterEach(async () => {
      for (const id of fallbackDocumentIDs) {
        await payload.delete({
          id,
          collection: listViewSelectAPISlug,
          overrideAccess: true,
        })
      }
      fallbackDocumentIDs.length = 0
    })

    test('should render row select checkboxes with accessible names', async () => {
      const rowCheckboxes = page.locator(`${tableRowLocator} .select-row__checkbox input`)

      await expect(rowCheckboxes).toHaveCount(2)
      await expect(page.getByRole('checkbox', { name: /^Select post[12], Row 1$/ })).toBeVisible()
      await expect(page.getByRole('checkbox', { name: /^Select post[12], Row 2$/ })).toBeVisible()
    })

    test('should label grid row checkboxes with the document ID and row number when useAsTitle is not configured', async () => {
      const doc = await payload.create({
        collection: listViewSelectAPISlug,
        data: {
          title: 'Fallback test title',
        },
        overrideAccess: true,
      })
      fallbackDocumentIDs.push(doc.id)
      const selectAPIUrl = new AdminUrlUtil(serverURL, listViewSelectAPISlug)

      await page.goto(selectAPIUrl.list)
      await expect(
        page.getByRole('checkbox', { name: `Select ${doc.id}, Row 1`, exact: true }),
      ).toBeVisible()
    })

    test('should retain grid row checkbox titles and numbers when the title column is hidden', async () => {
      await toggleColumn(page, {
        columnLabel: 'Title',
        columnName: 'title',
        targetState: 'off',
      })
      await page.reload()

      await expect(page.locator('#heading-title')).toBeHidden()
      await expect(page.getByRole('checkbox', { name: /^Select post[12], Row 1$/ })).toBeVisible()
      await expect(page.getByRole('checkbox', { name: /^Select post[12], Row 2$/ })).toBeVisible()
    })

    test('should link second cell', async () => {
      const { id } = await createPost()
      await page.reload()
      const linkCell = page.locator(`${tableRowLocator} td`).nth(1).locator('a')

      await expect(linkCell).toHaveAttribute(
        'href',
        `${adminRoutes.routes?.admin}/collections/posts/${id}`,
      )

      const { columnContainer } = await openListColumns(page)

      await clickColumnSelectorItem({ container: columnContainer, label: 'ID' })

      await page.locator('#heading-id').waitFor({ state: 'detached' })
      await page.locator('.cell-id').first().waitFor({ state: 'detached' })

      await expect(linkCell).toHaveAttribute(
        'href',
        `${adminRoutes.routes?.admin}/collections/posts/${id}`,
      )
    })

    test('should render when a field has admin.components explicitly set to undefined', async () => {
      await page.goto(customFieldsUrl.list)
      await expect(page.locator('.collection-list--custom-fields')).toBeVisible()
    })

    test('should hide create new button when allowCreate is false', async () => {
      await page.goto(withListViewUrl.list)

      const drawerButton = page.locator('button', { hasText: 'Select Posts' })
      await expect(drawerButton).toBeVisible()
      await drawerButton.click()

      const drawer = page.locator('.drawer__content')
      await expect(drawer).toBeVisible()

      const createButton = page.locator('button', { hasText: 'Create New' })
      await expect(createButton).toBeHidden()
    })
  })

  describe('list view custom components', () => {
    test('should render custom beforeList component', async () => {
      await page.goto(postsUrl.list)
      await expect(
        page.locator('.collection-list--posts').locator('div', {
          hasText: exactText('BeforeList custom component'),
        }),
      ).toBeVisible()
    })

    test('should render custom beforeListTable component', async () => {
      await page.goto(postsUrl.list)
      await expect(
        page.locator('.collection-list').locator('div', {
          hasText: exactText('BeforeListTable custom component'),
        }),
      ).toBeVisible()
    })

    test('should render custom Cell component in table', async () => {
      await page.goto(postsUrl.list)
      await expect(
        page
          .locator(`${tableRowLocator} td.cell-demoUIField`)
          .first()
          .locator('p', {
            hasText: exactText('Demo UI Field Cell'),
          }),
      ).toBeVisible()
    })

    test('should render custom afterListTable component', async () => {
      await page.goto(postsUrl.list)
      await expect(
        page.locator('.collection-list').locator('div', {
          hasText: exactText('AfterListTable custom component'),
        }),
      ).toBeVisible()
    })

    test('should render custom listMenuItems component', async () => {
      await page.goto(postsUrl.list)
      const kebabMenu = page.locator('.list-controls__popup')
      await expect(kebabMenu).toBeVisible()
      await kebabMenu.click()

      await expect(
        page
          .locator('.popup-button-list')
          .locator('div', {
            hasText: 'listMenuItems',
          })
          .first(),
      ).toBeVisible()
    })
  })

  describe('search', () => {
    test('should prefill search input from query param', async () => {
      await createPost({ title: 'dennis' })
      await createPost({ title: 'charlie' })

      // prefill search with "a" from the query param
      await page.goto(`${postsUrl.list}?search=dennis`)

      // input should be filled out, list should filter
      await expect(page.locator('#search-filter-input')).toHaveValue('dennis')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should search by id with listSearchableFields', async () => {
      const { id } = await createPost()
      const url = `${postsUrl.list}?limit=10&page=1&search=${id}`
      await page.goto(url)
      const tableItems = page.locator(tableRowLocator)
      await expect(tableItems).toHaveCount(1)
    })

    test('should search by id without listSearchableFields', async () => {
      const { id } = await createGeo()
      const url = `${geoUrl.list}?limit=10&page=1&search=${id}`
      await page.goto(url)
      const tableItems = page.locator(tableRowLocator)
      await expect(tableItems).toHaveCount(1)
    })

    test('should search by title or description', async () => {
      await createPost({
        description: 'this is fun',
        title: 'find me',
      })

      await page.locator('#search-filter-input').fill('find me')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      await page.locator('#search-filter-input').fill('this is fun')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('search should persist through browser back button', async () => {
      const url = `${postsUrl.list}?limit=10&page=1&search=post1`
      await page.goto(url)
      await expect(page.locator('#search-filter-input')).toHaveValue('post1')
      await goToFirstCell(page, serverURL)
      await page.goBack()
      await wait(1000) // wait one second to ensure that the new view does not accidentally reset the search
      // Use regex to allow for additional query params like depth=1
      await page.waitForURL(
        new RegExp(`${postsUrl.list.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?.*search=post1`),
      )
    })

    test('search should not persist between navigation', async () => {
      const url = `${postsUrl.list}?limit=10&page=1&search=test`
      await page.goto(url)

      await expect(page.locator('#search-filter-input')).toHaveValue('test')

      await openNav(page)
      await expect(page.locator('#nav-uploads')).toContainText('Uploads')

      const uploadsUrl = await page.locator('#nav-uploads').getAttribute('href')
      await page.goto(serverURL + uploadsUrl)

      await expect(page.locator('#search-filter-input')).toHaveValue('')
    })

    test('should search by title containing accented characters', async () => {
      await createPost({ title: 'Café' })

      await page.locator('#search-filter-input').fill('Café')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should remain accent-sensitive when the search term omits the accent', async () => {
      await createPost({ title: 'Café' })

      await page.locator('#search-filter-input').fill('Cafe')
      await expect(page.locator(tableRowLocator)).toHaveCount(0)
    })

    test('should prefill search input from a query param containing accented characters', async () => {
      await createPost({ title: 'Café' })

      await page.goto(`${postsUrl.list}?search=${encodeURIComponent('Café')}`)

      await expect(page.locator('#search-filter-input')).toHaveValue('Café')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })
  })

  describe('filters', () => {
    test('should close where builder when clearing final condition', async () => {
      await page.goto(postsUrl.list)

      await addListFilter({
        fieldLabel: 'Relationship',
        operatorLabel: 'equals',
        page,
        value: 'post1',
      })

      const encodedQueryString =
        '&' + encodeURIComponent('where[or][0][and][0][relationship][equals]') + '='

      await page.waitForURL(new RegExp(encodedQueryString + '[^&]*'))

      await page.locator('.condition__actions .btn.condition__actions-remove').click()

      await expect(page.locator('.where-builder')).toBeHidden()
    })

    test('should respect base list filters', async () => {
      await page.goto(baseListFiltersUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should filter rows', async () => {
      // open the column controls
      const { columnContainer } = await openListColumns(page)

      // wait until the column toggle UI is visible and fully expanded
      await expect(page.locator('.column-selector')).toBeVisible()
      await expect(page.locator('table > thead > tr > th:nth-child(2)')).toHaveText('ID')

      // ensure the ID column is active
      const idButton = getColumnSelectorItem({ container: columnContainer, label: 'ID' })

      const id = await page.locator('.cell-id .id-label__value').first().innerText()

      const buttonClasses = await idButton.getAttribute('class')

      // New column selector uses --inactive class when column is hidden
      if (buttonClasses && buttonClasses.includes('column-selector__item--inactive')) {
        await idButton.locator('.switch').click()
        await expect(page.locator(tableRowLocator).first().locator('.cell-id')).toBeVisible()
      }

      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      await addListFilter({
        fieldLabel: 'ID',
        operatorLabel: 'equals',
        page,
        value: id,
      })

      const tableRows = page.locator(tableRowLocator)

      await expect(tableRows).toHaveCount(1)
      const firstId = page.locator(tableRowLocator).first().locator('.cell-id')
      await expect(firstId.locator('.id-label__prefix')).toHaveText('ID')
      await expect(firstId.locator('.id-label__value')).toHaveText(id)

      await page.locator('.condition__actions-remove').click()
      await expect(page.locator(tableRowLocator)).toHaveCount(2)
    })

    test('should filter rows using contains with accented characters', async () => {
      await createPost({ title: 'Café' })
      await createPost({ title: 'Cafe' })

      await addListFilter({
        fieldLabel: 'Title',
        operatorLabel: 'contains',
        page,
        value: 'Café',
      })

      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      await page.locator('.condition__actions-remove').click()
    })

    test('should render the ID cell as a pill with a hover background instead of an underline', async () => {
      const idLink = page.locator('.cell-id > a').first()
      const idLabel = idLink.locator('.id-label')

      await expect(idLabel.locator('.id-label__prefix')).toHaveText('ID')
      await expect(idLabel).toHaveCSS('background-color', 'rgb(245, 245, 245)')
      await expect(idLink).toHaveCSS('text-decoration-line', 'none')

      await idLabel.hover()

      await expect(idLabel).toHaveCSS('background-color', 'rgb(230, 230, 230)')
      await expect(idLink).toHaveCSS('text-decoration-line', 'none')
    })

    test('should search for nested fields in field dropdown', async () => {
      await page.goto(postsUrl.list)

      await openListFilters(page, {})

      const whereBuilder = page.locator('.where-builder')
      const conditionField = whereBuilder.locator('.condition__field')
      await conditionField.click()
      await conditionField.locator('input.rs__input').fill('Title')

      await expect(
        getSelectMenu({ page }).locator('.rs__option', {
          hasText: exactText('Title'),
        }),
      ).toBeVisible()
    })

    test('should not allow search by virtual: true field in field dropdown', async () => {
      await page.goto(virtualsUrl.list)

      await openListFilters(page, {})

      const whereBuilder = page.locator('.where-builder')

      const conditionField = whereBuilder.locator('.condition__field')
      await conditionField.click()

      const menuList = getSelectMenu({ page })

      // ensure the virtual field is not present
      await expect(menuList.locator('div', { hasText: exactText('Virtual Text') })).toHaveCount(0)
    })

    test('should allow to filter by virtual relationship field', async () => {
      const post1 = await createPost({ title: 'somePost' })
      const post2 = await createPost({ title: 'otherPost' })

      await createVirtualDoc({ post: post1.id })
      await createVirtualDoc({ post: post2.id })

      await page.goto(virtualsUrl.list)

      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      await addListFilter({
        fieldLabel: 'Virtual Title From Post',
        operatorLabel: 'equals',
        page,
        value: 'somePost',
      })

      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should allow to filter in array field', async () => {
      await createArray()

      await page.goto(arrayUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      await addListFilter({
        fieldLabel: 'Array > Text',
        operatorLabel: 'equals',
        page,
        value: 'test',
      })

      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      await page.locator('.condition__actions .btn.condition__actions-remove').first().click()
      await addListFilter({
        fieldLabel: 'Array > Text',
        operatorLabel: 'equals',
        page,
        value: 'not-matching',
      })

      await expect(page.locator(tableRowLocator)).toHaveCount(0)
    })

    test('should reset filter value when a different field is selected', async () => {
      const id = await page.locator('.cell-id .id-label__value').first().innerText()

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'ID',
        operatorLabel: 'equals',
        page,
        value: id,
      })

      const filterField = whereBuilder.locator('.condition__field')
      await filterField.click()

      // select new filter field of Number
      const filterFieldMenu = getSelectMenu({ page })
      const dropdownFieldOption = filterFieldMenu.locator('.rs__option', {
        hasText: exactText('Status'),
      })

      await dropdownFieldOption.click()
      await expect(filterField).toContainText('Status')

      await expect(whereBuilder.locator('.condition__value input')).toHaveValue('')
    })

    test('should remove condition from URL when value is cleared', async () => {
      await page.goto(postsUrl.list)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Relationship',
        operatorLabel: 'equals',
        page,
        value: 'post1',
      })

      const encodedQueryString =
        '&' + encodeURIComponent('where[or][0][and][0][relationship][equals]') + '='

      await page.waitForURL(new RegExp(encodedQueryString + '[^&]*'))

      await whereBuilder.locator('.condition__value .clear-indicator').click()

      await page.waitForURL(new RegExp(encodedQueryString))
      expect(true).toBe(true)
    })

    test('should retain the selected relationship filter label throughout the filtered load', async () => {
      const targetTitle = 'post1'
      const { docs } = await payload.find({
        collection: postsCollectionSlug,
        where: { title: { equals: targetTitle } },
      })
      const target = docs[0]

      await payload.update({
        collection: postsCollectionSlug,
        data: { relationship: target.id },
        where: { title: { equals: 'post2' } },
      })
      await page.reload()

      const { condition } = await addListFilter({
        fieldLabel: 'Relationship',
        operatorLabel: 'equals',
        page,
      })

      await condition.locator('.condition-value-relationship').getByRole('combobox').click()
      const option = getSelectMenu({ page }).getByRole('option', {
        exact: true,
        name: targetTitle,
      })

      await expect(option).toBeVisible()
      // Observe the document, including replacement of the filter itself. Polling only the
      // final label would miss the selected → placeholder → selected transition.
      const selectionHistory = await page.evaluateHandle(
        ({ targetTitle }) => {
          const values: string[] = []
          const observer = new MutationObserver(() => {
            const value =
              document.querySelector('.condition-value-relationship .react-select--single-value')
                ?.textContent ?? ''

            if (values.length === 0 && value !== targetTitle) {
              return
            }

            if (values.at(-1) !== value) {
              values.push(value)
            }
          })

          observer.observe(document.body, { childList: true, characterData: true, subtree: true })

          return { observer, values }
        },
        { targetTitle },
      )

      try {
        await option.click()
        await page.waitForURL(
          (url) =>
            url.searchParams.get('where[or][0][and][0][relationship][equals]') ===
            String(target.id),
        )
        await expect(page.locator('tbody tr')).toHaveCount(1)
        await expect(page.locator('tbody tr .cell-title')).toHaveText('post2')
        // eslint-disable-next-line playwright/no-networkidle -- Keep observing through debounced navigation and relationship option reloads.
        await page.waitForLoadState('networkidle')

        // eslint-disable-next-line payload/no-flaky-assertions -- Check the complete history without retrying away a transient reset.
        expect(await selectionHistory.evaluate(({ values }) => values)).toEqual([targetTitle])
      } finally {
        await selectionHistory.evaluate(({ observer }) => observer.disconnect())
        await selectionHistory.dispose()
      }
    })

    test('should reload relationship filter options when the content locale changes', async () => {
      await page.goto(`${postsUrl.list}${qs.stringify({ locale: 'en' }, { addQueryPrefix: true })}`)
      const { condition } = await addListFilter({
        fieldLabel: 'Relationship',
        operatorLabel: 'equals',
        page,
      })
      const valueInput = condition.locator('.condition-value-relationship').getByRole('combobox')
      const postsAPI = formatAdminURL({
        apiRoute: adminRoutes.routes.api,
        path: `/${postsCollectionSlug}`,
        serverURL,
      })

      try {
        await valueInput.click()
        await expect(
          getSelectMenu({ page }).getByRole('option', { exact: true, name: 'post1' }),
        ).toBeVisible()
        await valueInput.press('Escape')
        await page.getByRole('button', { exact: true, name: 'Locale: English (en)' }).click()
        const localizedOptionsResponse = page.waitForResponse(
          (response) => {
            const url = new URL(response.url())

            return (
              response.ok() &&
              url.pathname === new URL(postsAPI).pathname &&
              url.searchParams.get('locale') === 'es' &&
              url.searchParams.get('select[title]') === 'true'
            )
          },
          { timeout: EXPECT_TIMEOUT },
        )

        await page.getByRole('menuitemradio', { exact: true, name: 'Spanish (es)' }).click()
        await localizedOptionsResponse
        await expect(page).toHaveURL(/locale=es/)
        await valueInput.click()
        await expect(
          getSelectMenu({ page }).getByRole('option', { exact: true, name: 'post1' }),
        ).toBeVisible()
      } finally {
        await page.goto(
          `${postsUrl.list}${qs.stringify({ locale: 'en' }, { addQueryPrefix: true })}`,
        )
        await expect(
          page.getByRole('button', { exact: true, name: 'Locale: English (en)' }),
        ).toBeVisible()
      }
    })

    test('should refresh relationship values when a different field is selected', async () => {
      await page.goto(postsUrl.list)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Relationship',
        operatorLabel: 'equals',
        page,
        value: 'post1',
      })

      const conditionField = whereBuilder.locator('.condition__field')
      await conditionField.click()

      const conditionFieldMenu = getSelectMenu({ page })
      await conditionFieldMenu
        .locator('.rs__option', {
          hasText: exactText('Users'),
        })
        ?.click()

      await expect(whereBuilder.locator('.condition__field')).toContainText('Users')

      const operatorInput = whereBuilder.locator('.condition__operator')
      await operatorInput.click()
      const operatorInputMenu = getSelectMenu({ page })
      const operatorOptions = operatorInputMenu.locator('.rs__option')
      await operatorOptions.locator(`text=equals`).click()

      await whereBuilder.locator('.condition__value').click()

      const valueOptions = await getSelectMenu({ page })
        .locator('.rs__option')
        .evaluateAll((options) => options.map((option) => option.textContent))

      expect(valueOptions).not.toContain('post1')
    })

    test('should accept where query from valid URL where parameter', async () => {
      // delete all posts created by the seed
      await deleteAllPosts()
      await page.goto(postsUrl.list)
      await expect(page.locator(tableRowLocator)).toBeHidden()

      await createPost({ title: 'post1' })
      await createPost({ title: 'post2' })
      await page.goto(postsUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      await page.goto(`${postsUrl.list}?limit=10&page=1&where[or][0][and][0][title][equals]=post1`)

      await expect(page.locator('.react-select--single-value').first()).toContainText('Title')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should accept transformed where query from invalid URL where parameter', async () => {
      // delete all posts created by the seed
      await deleteAllPosts()
      await page.goto(postsUrl.list)
      await expect(page.locator(tableRowLocator)).toBeHidden()

      await createPost({ title: 'post1' })
      await createPost({ title: 'post2' })
      await page.goto(postsUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      // [title][equals]=post1 should be getting transformed into a valid where[or][0][and][0][title][equals]=post1
      await page.goto(`${postsUrl.list}?limit=10&page=1&where[title][equals]=post1`)

      await expect(page.locator('.react-select--single-value').first()).toContainText('Title')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should accept where query from complex, valid URL where parameter using the near operator', async () => {
      // We have one point collection with the point [5,-5] and one with [7,-7]. This where query should kick out the [5,-5] point
      await page.goto(
        `${
          new AdminUrlUtil(serverURL, 'geo').list
        }?limit=10&page=1&where[or][0][and][0][point][near]=6,-7,200000`,
      )

      await expect(page.getByPlaceholder('Enter a value')).toHaveValue('6,-7,200000')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should accept transformed where query from complex, invalid URL where parameter using the near operator', async () => {
      // We have one point collection with the point [5,-5] and one with [7,-7]. This where query should kick out the [5,-5] point
      await page.goto(
        `${new AdminUrlUtil(serverURL, 'geo').list}?limit=10&page=1&where[point][near]=6,-7,200000`,
      )

      await expect(page.getByPlaceholder('Enter a value')).toHaveValue('6,-7,200000')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should accept where query from complex, valid URL where parameter using the within operator', async () => {
      type Point = [number, number]
      const polygon: Point[] = [
        [3.5, -3.5], // bottom-left
        [3.5, -6.5], // top-left
        [6.5, -6.5], // top-right
        [6.5, -3.5], // bottom-right
        [3.5, -3.5], // back to starting point to close the polygon
      ]

      const whereQueryJSON = {
        point: {
          within: {
            type: 'Polygon',
            coordinates: [polygon],
          },
        },
      }

      const whereQuery = qs.stringify(
        {
          ...{ where: whereQueryJSON },
        },
        {
          addQueryPrefix: false,
        },
      )

      // We have one point collection with the point [5,-5] and one with [7,-7]. This where query should kick out the [7,-7] point, as it's not within the polygon
      await page.goto(`${new AdminUrlUtil(serverURL, 'geo').list}?limit=10&page=1&${whereQuery}`)

      await expect(page.getByPlaceholder('Enter a value')).toHaveValue('[object Object]')
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
    })

    test('should reset page when filters are applied', async () => {
      await deleteAllPosts()

      await Promise.all(
        Array.from({ length: 6 }, async (_, i) => {
          if (i < 3) {
            await createPost()
          } else {
            await createPost({ title: 'test' })
          }
        }),
      )

      await page.reload()

      const tableItems = page.locator(tableRowLocator)

      await expect(tableItems).toHaveCount(5)
      await expect(page.locator('.page-controls__page-info')).toHaveText('1-5 of 6 items')
      await expect(page.locator('.per-page .popup__trigger-wrap > button')).toContainText('5')
      await page.goto(`${postsUrl.list}?limit=5&page=2`)

      await addListFilter({
        fieldLabel: 'Title',
        operatorLabel: 'equals',
        page,
        value: 'test',
      })

      await page.waitForURL(new RegExp(`${postsUrl.list}\\?limit=5&page=1`))
      await expect(page.locator('.page-controls__page-info')).toHaveText('1-3 of 3 items')
    })

    test('should reset filter values for every additional filter', async () => {
      await page.goto(postsUrl.list)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Title',
        operatorLabel: 'equals',
        page,
        value: 'Test',
      })

      await whereBuilder.locator('.where-builder__add-or').click()
      const secondLi = whereBuilder.locator('.where-builder__and-filters').nth(1)
      await expect(secondLi).toBeVisible()

      await expect(secondLi.locator('.condition__operator >> input')).toHaveValue('')
      await expect(secondLi.locator('.condition__value >> input')).toHaveValue('')
    })

    test('should not re-render page upon typing in a value in the filter value field', async () => {
      await page.goto(postsUrl.list)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Title',
        operatorLabel: 'equals',
        page,
      })

      const valueInput = whereBuilder.locator('.condition__value >> input')

      // Type into the input field instead of filling it
      await valueInput.click()
      await valueInput.type('Test', { delay: 100 }) // Add a delay to simulate typing speed

      // Wait for a short period to see if the input loses focus
      await page.waitForTimeout(500)

      // Check if the input still has the correct value
      await expect(valueInput).toHaveValue('Test')
    })

    test('should show all documents when equals filter value is cleared', async () => {
      await page.goto(postsUrl.list)

      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Title',
        operatorLabel: 'equals',
        page,
        value: 'post1',
      })

      // Wait for filter to be applied
      await page.waitForTimeout(500)

      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      const valueInput = whereBuilder.locator('.condition__value >> input')
      await valueInput.clear()

      // Wait for debounce
      await page.waitForTimeout(500)

      // Should now show all 2 posts again (not 0 posts)
      await expect(page.locator(tableRowLocator)).toHaveCount(2)
    })

    test('should still show second filter if two filters exist and first filter is removed', async () => {
      await page.goto(postsUrl.list)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Title',
        operatorLabel: 'equals',
        page,
        value: 'Test 1',
      })

      await wait(500)

      await whereBuilder.locator('.where-builder__add-or').click()

      // The newly added filter is its own OR group by default. Fill it in, then
      // switch its join dropdown to "And" to move it into the first group.
      const secondLi = whereBuilder.locator('.where-builder__and-filters').nth(1)
      await expect(secondLi).toBeVisible()
      const secondConditionField = secondLi.locator('.condition__field')
      const secondOperatorField = secondLi.locator('.condition__operator')
      const secondValueField = secondLi.locator('.condition__value >> input')
      await secondConditionField.click()

      const secondConditionMenu = getSelectMenu({ page })
      await secondConditionMenu.locator('.rs__option', { hasText: exactText('Title') }).click()

      await expect(secondConditionField.locator('.rs__single-value')).toContainText('Title')
      await secondOperatorField.click()
      const secondOperatorMenu = getSelectMenu({ page })
      await secondOperatorMenu.locator('.rs__option').locator('text=equals').click()
      await secondValueField.fill('Test 2')
      await expect(secondValueField).toHaveValue('Test 2')

      // Wait for the debounced value to commit to the where state before changing
      // the join, otherwise the flatten/rebuild reads a stale (empty) value.
      await wait(500)

      // Change the join from "Or" to "And" so both conditions live in the same group.
      const joinDropdown = secondLi.locator('.condition__join')
      await joinDropdown.click()
      const joinMenu = getSelectMenu({ page })
      await joinMenu.locator('.rs__option', { hasText: exactText('And') }).click()

      // Both conditions are now part of a single AND group.
      await expect(whereBuilder.locator('.condition')).toHaveCount(2)

      const firstLi = whereBuilder.locator('.condition').nth(0)
      const removeButton = firstLi.locator('.condition__actions-remove')

      await wait(500)

      // remove first filter
      await removeButton.click()
      const filterListItems = whereBuilder.locator('.condition')
      await expect(filterListItems).toHaveCount(1)
      const firstValueField = whereBuilder.locator('.condition__value >> input')
      await expect(firstValueField).toHaveValue('Test 2')
    })

    test('should hide field filter when admin.disableListFilter is true', async () => {
      await page.goto(postsUrl.list)
      await openListFilters(page, {})

      const initialField = page.locator('.condition__field')
      await initialField.click()

      await expect(
        initialField.page().locator(`.rs__option :has-text("Disable List Filter Text")`),
      ).toBeHidden()
    })

    test('should simply disable field filter when admin.disableListFilter is true but still exists in the query', async () => {
      await page.goto(
        `${postsUrl.list}${qs.stringify(
          {
            where: {
              or: [
                {
                  and: [
                    {
                      disableListFilterText: {
                        equals: 'Disable List Filter Text',
                      },
                    },
                  ],
                },
              ],
            },
          },
          { addQueryPrefix: true },
        )}`,
      )

      await openListFilters(page, {})

      const condition = page.locator('.condition__field')
      await expect(condition.locator('input.rs__input')).toBeDisabled()
      await expect(page.locator('.condition__operator input.rs__input')).toBeDisabled()
      await expect(page.locator('.condition__value input.form-input')).toBeDisabled()
      await expect(condition.locator('.rs__single-value')).toHaveText('Disable List Filter Text')
      await page.locator('.where-builder__add-or').click()
      const condition2 = page.locator('.condition__field').nth(1)
      await condition2.click()
      await expect(
        getSelectMenu({ page }).filter({
          hasText: 'Disable List Filter Text',
        }),
      ).toBeHidden()
    })

    test('should properly paginate many documents', async () => {
      await page.goto(with300DocumentsUrl.list)

      const { whereBuilder } = await addListFilter({
        fieldLabel: 'Self Relation',
        operatorLabel: 'equals',
        page,
      })

      const valueField = whereBuilder.locator('.condition__value')
      await valueField.click()
      await page.keyboard.type('4')

      const options = getSelectMenu({ page }).locator('.rs__option')

      await expect(options).toHaveCount(10)

      for (const option of await options.all()) {
        expect(await option.innerText()).toContain('4')
      }

      await page.keyboard.press('Backspace')
      await page.keyboard.type('5')
      await expect(options).toHaveCount(10)

      for (const option of await options.all()) {
        expect(await option.innerText()).toContain('5')
      }

      await options.first().hover()

      // three times because react-select is not very reliable
      await page.mouse.wheel(0, 50)
      await page.mouse.wheel(0, 50)
      await page.mouse.wheel(0, 50)
      await expect(options).toHaveCount(20)
    })
  })

  describe('table columns', () => {
    test('should hide field column when field.hidden is true', async () => {
      await page.goto(postsUrl.list)
      const { columnContainer } = await openListColumns(page)

      await expect(
        getColumnSelectorItem({ container: columnContainer, label: 'Hidden Field' }),
      ).toBeHidden()
    })

    test('should show field column despite admin.hidden being true', async () => {
      await page.goto(postsUrl.list)
      const { columnContainer } = await openListColumns(page)

      await expect(
        getColumnSelectorItem({ container: columnContainer, label: 'Admin Hidden Field' }),
      ).toBeVisible()
    })

    test('should hide field in column selector when admin.disableListColumn is true', async () => {
      await page.goto(postsUrl.list)
      const { columnContainer } = await openListColumns(page)

      // Check if "Disable List Column Text" is not present in the column options
      await expect(
        getColumnSelectorItem({ container: columnContainer, label: 'Disable List Column Text' }),
      ).toBeHidden()
    })

    test('should display field in column selector despite admin.disableListFilter', async () => {
      await page.goto(postsUrl.list)
      const { columnContainer } = await openListColumns(page)

      // Check if "Disable List Filter Text" is present in the column options
      await expect(
        getColumnSelectorItem({ container: columnContainer, label: 'Disable List Filter Text' }),
      ).toBeVisible()
    })

    test('should still show field in filter when admin.disableListColumn is true', async () => {
      await page.goto(postsUrl.list)
      await openListFilters(page, {})

      const initialField = page.locator('.condition__field')
      await initialField.click()

      await expect(
        initialField.page().locator(`.rs__menu-list:has-text("Disable List Column Text")`),
      ).toBeVisible()
    })

    test('should hide nested field in row in list table columns when admin.disableListColumn is true', async () => {
      await page.goto(postsUrl.list)
      await expect(page.locator('.table #heading-disableListColumnTextInRow')).toBeHidden()
    })

    test('should hide nested field in group in list table column when admin.disableListColumn is true', async () => {
      await page.goto(postsUrl.list)
      await expect(
        page.locator('.table #heading-someGroup__disableListColumnTextInGroup'),
      ).toBeHidden()
    })

    test('should toggle columns and affect table', async () => {
      const tableHeaders = 'table > thead > tr > th'

      await openListColumns(page, {})
      const numberOfColumns = await page.locator(tableHeaders).count()
      await expect(page.locator('.column-selector')).toBeVisible()
      await expect(page.locator('table > thead > tr > th:nth-child(2)')).toHaveText('ID')

      await toggleColumn(page, { columnLabel: 'ID', columnName: 'id', targetState: 'off' })

      await page.locator('#heading-id').waitFor({ state: 'detached' })
      await page.locator('.cell-id').first().waitFor({ state: 'detached' })
      await expect(page.locator(tableHeaders)).toHaveCount(numberOfColumns - 1)
      await expect(page.locator('table > thead > tr > th:nth-child(2)')).toHaveText('Number')

      await toggleColumn(page, { columnLabel: 'ID', columnName: 'id', targetState: 'on' })

      await expect(page.locator('.cell-id').first()).toBeVisible()
      await expect(page.locator(tableHeaders)).toHaveCount(numberOfColumns)
      await expect(page.locator('table > thead > tr > th:nth-child(2)')).toHaveText('ID')

      await toggleColumn(page, { columnLabel: 'ID', columnName: 'id', targetState: 'off' })
    })

    describe('list view select API', () => {
      test('`id` should always be selected even when toggled off', async () => {
        const doc = await payload.create({
          collection: listViewSelectAPISlug,
          data: {
            description: 'This is a test description',
            title: 'This is a test title',
          },
          overrideAccess: true,
        })

        const selectAPIUrl = new AdminUrlUtil(serverURL, listViewSelectAPISlug)

        await page.goto(selectAPIUrl.list)

        const printedResults = page.locator('#table-state')

        await expect
          .poll(
            async () => {
              const resultText = await printedResults.innerText()
              const parsedResult = JSON.parse(resultText)
              return Boolean(parsedResult[0].id && parsedResult[0].description)
            },
            {
              intervals: [100, 250, 500, 1000],
              timeout: 3000,
            },
          )
          .toBeTruthy()

        await toggleColumns({
          columns: [
            { columnLabel: 'ID', columnName: 'id', targetState: 'off' },
            {
              columnLabel: 'Description',
              columnName: 'description',
              targetState: 'off',
            },
          ],
          page,
          shouldCloseListColumns: true,
        })

        // Poll until the "description" field is removed from the response BUT `id` is still present
        // The `id` field will remain selected despite it being inactive
        await expect
          .poll(
            async () => {
              const resultText = await printedResults.innerText()
              const parsedResult = JSON.parse(resultText)
              return Boolean(parsedResult[0].description === undefined && parsedResult[0].id)
            },
            {
              intervals: [100, 250, 500, 1000],
              timeout: 3000,
            },
          )
          .toBeTruthy()
      })

      test('group fields should populate with the select API', async () => {
        const doc = await payload.create({
          collection: listViewSelectAPISlug,
          data: {
            description: 'This is a test description',
            group: {
              groupNameField: 'Select Nested Field',
            },
            title: 'This is a test title',
          },
          overrideAccess: true,
        })

        const selectAPIUrl = new AdminUrlUtil(serverURL, listViewSelectAPISlug)

        await page.goto(selectAPIUrl.list)

        await toggleColumn(page, {
          columnLabel: 'Group > Group Name Field',
          columnName: 'group.groupNameField',
          targetState: 'off',
        })

        await toggleColumn(page, {
          columnLabel: 'Group > Group Name Field',
          columnName: 'group.groupNameField',
          targetState: 'on',
        })

        await getRowByCellValueAndAssert({
          cellClass: `.cell-group__groupNameField`,
          page,
          textToMatch: 'Select Nested Field',
        })

        // cleanup after run
        await payload.delete({
          id: doc.id,
          collection: listViewSelectAPISlug,
          overrideAccess: true,
        })
      })
    })

    test('should toggle columns and save to preferences', async () => {
      const tableHeaders = 'table > thead > tr > th'
      const numberOfColumns = await page.locator(tableHeaders).count()

      await toggleColumn(page, { columnLabel: 'ID', columnName: 'id', targetState: 'off' })

      await page.reload()

      await expect(page.locator('#heading-id')).toBeHidden()
      await expect(page.locator('.cell-id').first()).toBeHidden()
      await expect(page.locator(tableHeaders)).toHaveCount(numberOfColumns - 1)
      await expect(page.locator('table > thead > tr > th:nth-child(2)')).toHaveText('Number')
    })

    test('should inject preferred columns into URL search params on load', async () => {
      await toggleColumn(page, { columnLabel: 'ID', columnName: 'id', targetState: 'off' })

      // reload to ensure the columns were stored and loaded from preferences
      await page.reload()

      // The `columns` search params _should_ contain "-id"
      await waitForColumnInURL({ columnName: 'id', page, state: 'off' })

      expect(true).toBe(true)
    })

    test('should not inject default columns into URL search params on load', async () => {
      // clear preferences first, ensure that they don't automatically populate in the URL on load
      await deletePreferences({
        key: `${postsCollectionSlug}.list`,
        payload,
        user,
      })

      // wait for the URL search params to populate
      await page.waitForURL(/posts\?/)

      // The `columns` search params should _not_ appear in the URL
      expect(page.url()).not.toMatch(/columns=/)
    })

    test('should render nested field in named group as separate column', async () => {
      await createPost({ namedGroup: { someTextField: 'nested group text field' } })
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await clickColumnSelectorItem({ container: page, label: 'Named Group > Some Text Field' })
      await expect(page.locator('.row-1 .cell-namedGroup__someTextField')).toHaveText(
        'nested group text field',
      )
    })

    test('should render nested field in unnamed group as separate column', async () => {
      await createPost({ textFieldInUnnamedGroup: 'nested text in unnamed group' })
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await clickColumnSelectorItem({ container: page, label: 'Text Field In Unnamed Group' })
      await expect(page.locator('.row-1 .cell-textFieldInUnnamedGroup')).toHaveText(
        'nested text in unnamed group',
      )
    })

    test('should not render group field as top level column when custom cell is not defined', async () => {
      await createPost({ namedGroup: { someTextField: 'nested group text field' } })
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await expect(getColumnSelectorItem({ container: page, label: 'Named Group' })).toBeHidden()
    })

    test('should render group field as top level column when custom cell is defined', async () => {
      await createPost({
        groupWithCustomCell: {
          nestedTextFieldInGroupWithCustomCell: 'nested group text field in group with custom cell',
        },
      })
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await expect(
        getColumnSelectorItem({ container: page, label: 'Group With Custom Cell' }),
      ).toBeVisible()
    })

    test('should render top-level field and group field with same name in separate columns', async () => {
      await createPost({
        namedGroup: { someTextField: 'nested group text field' },
        someTextField: 'top-level text field',
      })

      await page.goto(postsUrl.list)
      await openColumnControls(page)

      // Enable top-level column
      await clickColumnSelectorItem({ container: page, label: 'Some Text Field' })

      // Enable group column
      await clickColumnSelectorItem({ container: page, label: 'Named Group > Some Text Field' })

      // Expect top-level cell
      await expect(page.locator('.row-1 .cell-someTextField')).toHaveText('top-level text field')

      // Expect nested group cell
      await expect(page.locator('.row-1 .cell-namedGroup__someTextField')).toHaveText(
        'nested group text field',
      )
    })

    test('should render nested field in named tab as separate column', async () => {
      await createPost({ namedTab: { nestedTextFieldInNamedTab: 'nested text in named tab' } })
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await clickColumnSelectorItem({
        container: page,
        label: 'Named Tab > Nested Text Field In Named Tab',
      })
      await expect(page.locator('.row-1 .cell-namedTab__nestedTextFieldInNamedTab')).toHaveText(
        'nested text in named tab',
      )
    })

    test('should render nested field in unnamed tab as separate column', async () => {
      await createPost({ nestedTextFieldInUnnamedTab: 'nested text in unnamed tab' })
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await clickColumnSelectorItem({ container: page, label: 'Nested Text Field In Unnamed Tab' })
      await expect(page.locator('.row-1 .cell-nestedTextFieldInUnnamedTab')).toHaveText(
        'nested text in unnamed tab',
      )
    })

    test('should drag to reorder columns and save to preferences', async () => {
      await reorderColumns(page, { fromColumn: 'Number', toColumn: 'ID' })

      // reload to ensure the columns were stored and loaded from preferences
      await page.reload()

      // open column selector to verify order
      await openListColumns(page, {})

      await expect(page.locator('.column-selector .column-selector__item').first()).toHaveText(
        'Number',
      )

      await expect(page.locator('table thead tr th').nth(1)).toHaveText('Number')
    })

    test('should keep rows in place and show the drop line below the target while dragging down', async () => {
      await openListColumns(page, {})

      const columnItems = page
        .locator('.column-selector__section')
        .first()
        .locator('.column-selector__item')
      const itemCount = await columnItems.count()
      expect(itemCount).toBeGreaterThan(2)

      const source = columnItems.nth(0)
      const sourceLabel = await source.innerText()
      const target = columnItems.nth(2)
      const sourceHandle = source.locator('.column-selector__drag-handle')
      const sourceHandleBox = await sourceHandle.boundingBox()
      const initialBoxes = await Promise.all(
        Array.from({ length: itemCount }, async (_, index) => columnItems.nth(index).boundingBox()),
      )
      const targetBox = initialBoxes[2]

      expect(sourceHandleBox).not.toBeNull()
      expect(targetBox).not.toBeNull()

      await page.mouse.move(
        sourceHandleBox!.x + sourceHandleBox!.width / 2,
        sourceHandleBox!.y + sourceHandleBox!.height / 2,
      )
      await page.mouse.down()

      try {
        await page.mouse.move(
          targetBox!.x + targetBox!.width / 2,
          targetBox!.y + targetBox!.height / 2,
          { steps: 12 },
        )

        await expect(target).toHaveClass(/column-selector__item--over-bottom/)

        const indicatorPosition = await target.evaluate((element) => {
          const indicator = getComputedStyle(element, '::before')
          const targetRect = element.getBoundingClientRect()
          const top = Number.parseFloat(indicator.top)
          const height = Number.parseFloat(indicator.height)

          return {
            indicatorCenter: targetRect.top + top + height / 2,
            targetBottom: targetRect.bottom,
          }
        })

        expect(
          Math.abs(indicatorPosition.indicatorCenter - indicatorPosition.targetBottom),
        ).toBeLessThanOrEqual(1)

        const boxesWhileDragging = await Promise.all(
          Array.from({ length: itemCount }, async (_, index) =>
            columnItems.nth(index).boundingBox(),
          ),
        )

        for (const [index, initialBox] of initialBoxes.entries()) {
          expect(initialBox).not.toBeNull()
          expect(boxesWhileDragging[index]).not.toBeNull()
          expect(Math.abs(boxesWhileDragging[index]!.y - initialBox!.y)).toBeLessThan(1)
        }
      } finally {
        await page.mouse.up()
      }

      await expect(columnItems.nth(2)).toHaveText(sourceLabel)
    })

    test('should show valid feedback when dragging a column across sections', async () => {
      const { columnContainer } = await openListColumns(page, {})
      const sections = columnContainer.locator('.column-selector__section')
      const shownItems = sections.nth(0).locator('.column-selector__item')
      const hiddenItems = sections.nth(1).locator('.column-selector__item')
      expect(await shownItems.count()).toBeGreaterThan(0)
      expect(await hiddenItems.count()).toBeGreaterThan(0)
      const source = shownItems.last()
      const sourceLabel = await source.innerText()

      const dragAcrossSections = async (sourceItem: Locator, targetItem: Locator) => {
        await targetItem.scrollIntoViewIfNeeded()

        const sourceHandleBox = await sourceItem
          .locator('.column-selector__drag-handle')
          .boundingBox()
        const targetBox = await targetItem.boundingBox()

        expect(sourceHandleBox).not.toBeNull()
        expect(targetBox).not.toBeNull()

        await page.mouse.move(
          sourceHandleBox!.x + sourceHandleBox!.width / 2,
          sourceHandleBox!.y + sourceHandleBox!.height / 2,
        )
        await page.mouse.down()

        try {
          await page.mouse.move(
            targetBox!.x + targetBox!.width / 2,
            targetBox!.y + targetBox!.height / 2,
            { steps: 12 },
          )

          await expect(targetItem).toHaveClass(/column-selector__item--over-cross-section/)
          await expect(targetItem).not.toHaveClass(/column-selector__item--over-bottom/)
          await expect(targetItem).toHaveCSS('outline-style', 'solid')
          expect((await targetItem.getAttribute('class'))?.split(/\s+/)).not.toContain(
            'column-selector__item--over',
          )
        } finally {
          await page.mouse.up()
        }
      }

      await dragAcrossSections(source, hiddenItems.first())
      await expect(
        getColumnSelectorItem({ container: columnContainer, label: sourceLabel }),
      ).toHaveClass(/column-selector__item--inactive/)

      const reverseSource = hiddenItems.first()
      const reverseSourceLabel = await reverseSource.innerText()
      await dragAcrossSections(reverseSource, shownItems.last())
      await expect(
        getColumnSelectorItem({ container: columnContainer, label: reverseSourceLabel }),
      ).not.toHaveClass(/column-selector__item--inactive/)
    })

    test('should render list drawer columns in proper order', async () => {
      await reorderColumns(page, { fromColumn: 'Number', toColumn: 'ID' })

      await page.reload()

      await page.goto(postsUrl.create)
      await page.click('.rich-text-lexical .toolbar-popup__dropdown-add')
      await openDocDrawer({
        page,
        selector: '.toolbar-popup__dropdown-item[data-item-key="relationship"]',
      })
      const listDrawer = page.locator('[id^=list-drawer_1_]')
      await expect(listDrawer).toBeVisible()

      const collectionSelector = page.locator(
        '[id^=list-drawer_1_] .list-header__select-collection.react-select',
      )

      // select the "Post" collection
      await collectionSelector.click()

      await page
        .locator('.rs__option', {
          hasText: exactText('Post'),
        })
        .click()

      await openListColumns(page, {
        columnContainerSelector: '.column-selector',
        togglerSelector: '[id^=list-drawer_1_] .columns-button__button',
      })

      // ensure that the columns are in the correct order
      await expect(page.locator('.column-selector .column-selector__item').first()).toHaveText(
        'Number',
      )
    })

    test('should toggle columns in list drawer', async () => {
      await page.goto(postsUrl.create)
      await wait(500)

      // Open the drawer
      await page.click('.rich-text-lexical .toolbar-popup__dropdown-add')
      await openDocDrawer({
        page,
        selector: '.toolbar-popup__dropdown-item[data-item-key="relationship"]',
      })
      await wait(500)

      const listDrawer = page.locator('[id^=list-drawer_1_]')
      await expect(listDrawer).toBeVisible()

      await openListColumns(page, {
        columnContainerSelector: '.column-selector',
        togglerSelector: '[id^=list-drawer_1_] .columns-button__button',
      })

      await toggleColumn(page, {
        columnContainerSelector: '.column-selector',
        columnLabel: 'ID',
        expectURLChange: false,
        targetState: 'off',
        togglerSelector: '[id^=list-drawer_1_] .columns-button__button',
      })

      await closeListDrawer({ page })

      await page.click('.rich-text-lexical .toolbar-popup__dropdown-add')

      await openDocDrawer({
        page,
        selector: '.toolbar-popup__dropdown-item[data-item-key="relationship"]',
      })

      await openListColumns(page, {
        columnContainerSelector: '.column-selector',
        togglerSelector: '[id^=list-drawer_1_] .columns-button__button',
      })

      const columnContainer = page.locator('.column-selector').first()

      const column = getColumnSelectorItem({ container: columnContainer, label: 'ID' })

      await expect(column).toHaveClass(/column-selector__item--inactive/)
    })

    test('should render custom table cell component', async () => {
      await createPost()
      await page.goto(postsUrl.list)
      await expect(
        page.locator('table > thead > tr > th', {
          hasText: exactText('Demo UI Field'),
        }),
      ).toBeVisible()
    })

    test('should reset default columns', async () => {
      await page.goto(postsUrl.list)
      await toggleColumn(page, { columnLabel: 'ID', columnName: 'id', targetState: 'off' })

      // should not have the ID column #heading-id
      await expect(page.locator('#heading-id')).toBeHidden()

      await page.locator('#reset-columns-button').click()

      await expect(page.locator('#heading-id')).toBeVisible()
    })
  })

  describe('multi-select', () => {
    beforeEach(async () => {
      // delete all posts created by the seed
      await deleteAllPosts()

      await createPost()
      await createPost()
      await createPost()
    })

    test('should select multiple rows', async () => {
      await page.reload()
      const selectAll = page.locator('.checkbox-input:has(#select-all)')
      await page.locator('.row-1 .cell-_select input').check()

      const indeterminateSelectAll = selectAll.locator('.checkbox-input__icon.partial')
      expect(indeterminateSelectAll).toBeDefined()

      await selectAll.locator('input').click()
      const emptySelectAll = selectAll.locator('.checkbox-input__icon:not(.check):not(.partial)')
      await expect(emptySelectAll).toHaveCount(0)

      await selectAll.locator('input').click()
      const checkSelectAll = selectAll.locator('.checkbox-input__icon.check')
      expect(checkSelectAll).toBeDefined()
    })

    test('should delete many', async () => {
      await page.goto(postsUrl.list)
      // delete should not appear without selection
      await expect(
        page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]'),
      ).toHaveCount(0)
      // select one row
      await page.locator('.row-1 .cell-_select input').check()

      const deleteBtn = page.locator('.delete-documents__toggle')
      await expect(deleteBtn).toBeVisible()

      await page.locator('.row-2 .cell-_select input').check()

      await deleteBtn.click()
      await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
      await expect(page.locator('.cell-_select')).toHaveCount(1)
    })

    test('should hide edit many from collection with disableBulkEdit: true', async () => {
      await payload.create({ collection: 'disable-bulk-edit', data: {}, overrideAccess: true })
      await page.goto(disableBulkEditUrl.list)

      // select one row
      await page.locator('.row-1 .cell-_select input').check()
      // ensure the edit many button is hidden
      await expect(page.locator('.edit-many button')).toBeHidden()
    })
  })

  describe('pagination', () => {
    test('should use custom admin.pagination.defaultLimit', async () => {
      await deleteAllPosts()

      await mapAsync([...Array(6)], async () => {
        await createPost()
      })

      await page.goto(postsUrl.list)
      await expect
        .poll(
          async () => await page.locator('.per-page .popup__trigger-wrap > button').textContent(),
        )
        .toContain('5')
      await expect(page.locator(tableRowLocator)).toHaveCount(5)
    })

    test('should use custom admin.pagination.limits', async () => {
      await deleteAllPosts()

      await mapAsync([...Array(6)], async () => {
        await createPost()
      })

      await page.goto(postsUrl.list)

      await wait(1000)

      await expect
        .poll(async () => await page.locator('.per-page .popup__trigger-wrap > button').isVisible())
        .toBe(true)

      await expectPerPageLimits({ expectedLimits: [5, 10, 15], page })
    })

    test('should paginate', async () => {
      await deleteAllPosts()

      await mapAsync([...Array(6)], async () => {
        await createPost()
      })

      await page.goto(postsUrl.list)

      await wait(1000)

      // Set per-page limit to 5
      await setPerPageLimit({ limit: 5, page })

      await expect.poll(async () => await page.locator(tableRowLocator).count()).toBe(5)
      await expect(page.locator('.page-controls__page-info')).toHaveText('1-5 of 6 items')

      await wait(500)

      await goToNextPage(page)
      await wait(500)
      await expect.poll(async () => await page.locator(tableRowLocator).count()).toBe(1)

      await goToPreviousPage(page)
      await wait(500)
      await expect.poll(async () => await page.locator(tableRowLocator).count()).toBe(5)
    })

    test('should paginate without resetting selected limit', async () => {
      await deleteAllPosts()

      await mapAsync([...Array(16)], async () => {
        await createPost()
      })

      await page.goto(postsUrl.list)

      await wait(1000)

      // Set per-page limit to 5 first
      await setPerPageLimit({ limit: 5, page })

      const tableItems = page.locator(tableRowLocator)
      await expect.poll(async () => await tableItems.count()).toBe(5)
      await expect(page.locator('.page-controls__page-info')).toHaveText('1-5 of 16 items')

      await wait(500)

      // Now change to 15
      await setPerPageLimit({ limit: 15, page })
      await expect(tableItems).toHaveCount(15)

      await goToNextPage(page)

      await wait(500)
      await expect(tableItems).toHaveCount(1)
      await expectPerPageLimits({ expectedLimits: [5, 10, 15], page })
      await expect(page.locator('.page-controls__page-info')).toHaveText('16-16 of 16 items')
    })

    test('should paginate when timestamps are disabled', async () => {
      await mapAsync([...Array(6)], async () => {
        await createNoTimestampPost()
      })

      await page.goto(noTimestampsUrl.list)

      await wait(1000)

      await setPerPageLimit({ limit: 5, page })

      // Wait for the table to reflect the new limit before reading the first
      // page's rows. `setPerPageLimit` only waits for the URL to update; the
      // table re-renders asynchronously afterward (the server re-fetch lags the
      // URL change on streaming adapters), so reading immediately can capture
      // the pre-limit rows (all 6) and produce a false page-overlap.
      await expect(page.locator(tableRowLocator)).toHaveCount(5)
      const firstPageIds = await page.locator('.cell-id').allInnerTexts()
      await goToNextPage(page)
      // Wait until only 1 row is visible
      await expect(page.locator(tableRowLocator)).toHaveCount(1)
      const secondPageIds = await page.locator('.cell-id').allInnerTexts()

      expect(firstPageIds).not.toContain(secondPageIds[0])
    })

    test('should persist per-page limit in list drawer', async () => {
      await payload.delete({
        collection: listDrawerSlug,
        overrideAccess: true,
        where: {},
      })

      await mapAsync([...Array(20)], async (_, i) => {
        await payload.create({
          collection: listDrawerSlug,
          data: {
            description: `Description ${i + 1}`,
            number: i + 1,
            title: `List Drawer Item ${i + 1}`,
          },
          disableTransaction: true,
          overrideAccess: true,
        })
      })

      await page.goto(withListViewUrl.list)

      await wait(1000)

      // Open the list drawer via the "Select posts" button
      const selectButton = page.locator('button:has-text("Select posts")')
      await selectButton.waitFor({ state: 'visible' })

      await selectButton.click()

      await wait(1000)

      const listDrawer = page.locator('.list-drawer.drawer--is-open')
      await listDrawer.waitFor({ state: 'visible' })
      await expect(listDrawer).toBeVisible()

      await expect(
        page.locator('.list-drawer .per-page .popup__trigger-wrap > button'),
      ).toContainText('10')
      await expect(page.locator('.list-drawer table tbody tr')).toHaveCount(10)

      // Change per-page to 5
      await setPerPageLimit({ limit: 5, page, scope: listDrawer, waitForURL: false })

      await expect(page.locator('.list-drawer table tbody tr')).toHaveCount(5)

      await page.locator('.list-drawer .list-drawer__header .close-modal-button').click()
      await expect(listDrawer).toBeHidden()

      // Reopen the drawer
      await selectButton.waitFor({ state: 'visible' })
      await selectButton.click()
      await listDrawer.waitFor({ state: 'visible' })
      await expect(listDrawer).toBeVisible()

      await expect(
        page.locator('.list-drawer .per-page .popup__trigger-wrap > button'),
      ).toContainText('5')
      await expect(page.locator('.list-drawer table tbody tr')).toHaveCount(5)
    })
  })

  // TODO: Troubleshoot flaky suite
  describe('sorting', () => {
    beforeEach(async () => {
      // delete all posts created by the seed
      await deleteAllPosts()
      await createPost({
        namedGroup: { someTextField: 'nested group text field' },
        namedTab: { nestedTextFieldInNamedTab: 'nested text in named tab' },
        number: 1,
      })
      await createPost({ number: 2 })
    })

    test('should sort', async () => {
      await page.reload()
      // Wait for page load
      await expect(page.locator('.step-nav__last', { hasText: 'Posts' })).toBeVisible()

      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      await sortColumn(page, { fieldPath: 'number', targetState: 'asc' })

      await expect(page.locator('.row-1 .cell-number')).toHaveText('1')
      await expect(page.locator('.row-2 .cell-number')).toHaveText('2')

      await sortColumn(page, { fieldPath: 'number', targetState: 'desc' })

      await expect(page.locator('.row-1 .cell-number')).toHaveText('2')
      await expect(page.locator('.row-2 .cell-number')).toHaveText('1')
    })

    test('should allow sorting by nested field within group in separate column', async () => {
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await clickColumnSelectorItem({ container: page, label: 'Named Group > Some Text Field' })

      await sortColumn(page, {
        fieldPath: 'namedGroup.someTextField',
        targetState: 'asc',
      })

      await expect(page.locator('.row-1 .cell-namedGroup__someTextField')).toHaveAccessibleName(
        'No Some Text Field',
      )

      await expect(page.locator('.row-2 .cell-namedGroup__someTextField')).toHaveText(
        'nested group text field',
      )

      await sortColumn(page, {
        fieldPath: 'namedGroup.someTextField',
        targetState: 'desc',
      })

      await expect(page.locator('.row-1 .cell-namedGroup__someTextField')).toHaveText(
        'nested group text field',
      )

      await expect(page.locator('.row-2 .cell-namedGroup__someTextField')).toHaveAccessibleName(
        'No Some Text Field',
      )
    })

    test('should allow sorting by nested field within tab in separate column', async () => {
      await page.goto(postsUrl.list)
      await openColumnControls(page)
      await clickColumnSelectorItem({
        container: page,
        label: 'Named Tab > Nested Text Field In Named Tab',
      })

      await sortColumn(page, {
        fieldPath: 'namedTab.nestedTextFieldInNamedTab',
        targetState: 'asc',
      })

      await expect(
        page.locator('.row-1 .cell-namedTab__nestedTextFieldInNamedTab'),
      ).toHaveAccessibleName('No Nested Text Field In Named Tab')

      await expect(page.locator('.row-2 .cell-namedTab__nestedTextFieldInNamedTab')).toHaveText(
        'nested text in named tab',
      )

      await sortColumn(page, {
        fieldPath: 'namedTab.nestedTextFieldInNamedTab',
        targetState: 'desc',
      })

      await expect(page.locator('.row-1 .cell-namedTab__nestedTextFieldInNamedTab')).toHaveText(
        'nested text in named tab',
      )

      await expect(
        page.locator('.row-2 .cell-namedTab__nestedTextFieldInNamedTab'),
      ).toHaveAccessibleName('No Nested Text Field In Named Tab')
    })

    test('should sort with existing filters', async () => {
      await page.goto(postsUrl.list)

      await toggleColumn(page, {
        columnLabel: 'ID',
        columnName: 'id',
        shouldCloseListColumns: true,
        targetState: 'off',
      })

      await page.locator('#heading-id').waitFor({ state: 'detached' })
      await page.locator('#heading-title button.sort-column__asc').click()
      await page.waitForURL(/sort=title/)

      const columnAfterSort = getColumnSelectorItem({
        container: page.locator('.column-selector'),
        label: 'ID',
      })

      await expect(columnAfterSort).toHaveClass(/column-selector__item--inactive/)
      await expect(page.locator('#heading-id')).toBeHidden()
      await expect(page.locator('.cell-id')).toHaveCount(0)
    })

    test('should sort without resetting column preferences', async () => {
      await deletePreferences({
        key: `${postsCollectionSlug}.list`,
        payload,
        user,
      })

      await page.goto(postsUrl.list)

      await wait(1000)

      await expect(page.locator(tableRowLocator).first()).toBeVisible()

      // sort by title
      const sortButton = page.locator('#heading-title button.sort-column__asc')
      await sortButton.waitFor({ state: 'visible' })

      await sortButton.click()

      await wait(1000)

      await page
        .locator('#heading-title button.sort-column__asc.sort-column--active')
        .waitFor({ state: 'visible' })
      await page.waitForURL(/sort=title/)

      // enable a column that is _not_ part of this collection's default columns
      await toggleColumn(page, { columnLabel: 'Status', columnName: '_status', targetState: 'on' })

      await wait(500)

      await page.locator('#heading-_status').waitFor({ state: 'visible' })

      const columnAfterSort = getColumnSelectorItem({
        container: page.locator('.column-selector'),
        label: 'Status',
      })

      await expect(columnAfterSort).not.toHaveClass(/column-selector__item--inactive/)
      await expect(page.locator('#heading-_status')).toBeVisible()
      await expect(page.locator('.cell-_status').first()).toBeVisible()

      await toggleColumns({
        columns: [
          { columnLabel: 'Wavelengths', columnName: 'wavelengths', targetState: 'on' },
          { columnLabel: 'Select Field', columnName: 'selectField', targetState: 'on' },
        ],
        page,
        shouldCloseListColumns: true,
      })
      await wait(500)

      // check that the toggled-on columns are visible
      await expect(page.locator('.cell-_status').first()).toBeVisible()

      await expect(page.locator('.cell-wavelengths').first()).toBeVisible()

      await expect(page.locator('.cell-selectField').first()).toBeVisible()

      // sort by title again in descending order
      await page.locator('#heading-title button.sort-column__desc').click()
      await page.waitForURL(/sort=-title/)

      // allow time for components to re-render
      await wait(500)

      // ensure the column is still visible
      const columnAfterSecondSort = getColumnSelectorItem({
        container: page.locator('.column-selector'),
        label: 'Status',
      })

      await expect(columnAfterSecondSort).not.toHaveClass(/column-selector__item--inactive/)
      await expect(page.locator('#heading-_status')).toBeVisible()
      await expect(page.locator('.cell-_status').first()).toBeVisible()
    })

    test('should not show sort chevrons for virtual: true fields', async () => {
      const post = await createPost({ title: 'Test Post' })
      await createVirtualDoc({ post: post.id, textField: 'test text' })

      await page.goto(virtualsUrl.list)

      await toggleColumns({
        columns: [
          { columnLabel: 'Virtual Text', targetState: 'on' },
          { columnLabel: 'Text Field', targetState: 'on' },
        ],
        page,
        shouldCloseListColumns: true,
      })

      // Check that virtualText (virtual: true) does NOT have sort buttons
      const virtualTextHeading = page.locator('#heading-virtualText')
      await expect(virtualTextHeading).toBeVisible()
      await expect(virtualTextHeading.locator('.sort-column__buttons')).toHaveCount(0)

      // Check that textField (regular field) DOES have sort buttons as a control
      const textFieldHeading = page.locator('#heading-textField')
      await expect(textFieldHeading).toBeVisible()
      await expect(textFieldHeading.locator('.sort-column__buttons')).toBeVisible()
      await expect(textFieldHeading.locator('button.sort-column__asc')).toBeVisible()
      await expect(textFieldHeading.locator('button.sort-column__desc')).toBeVisible()

      // Check that virtualTitleFromPost (virtual: 'post.title') DOES have sort buttons
      const virtualTitleHeading = page.locator('#heading-virtualTitleFromPost')
      await expect(virtualTitleHeading).toBeVisible()
      await expect(virtualTitleHeading.locator('.sort-column__buttons')).toBeVisible()
      await expect(virtualTitleHeading.locator('button.sort-column__asc')).toBeVisible()
      await expect(virtualTitleHeading.locator('button.sort-column__desc')).toBeVisible()
    })
  })

  describe('placeholder', () => {
    test('should display placeholder in filter options', async () => {
      await page.goto(
        `${placeholderUrl.list}${qs.stringify(
          {
            where: {
              or: [
                {
                  and: [
                    {
                      defaultSelect: {
                        equals: '',
                      },
                    },
                    {
                      placeholderSelect: {
                        equals: '',
                      },
                    },
                    {
                      defaultRelationship: {
                        equals: '',
                      },
                    },
                    {
                      placeholderRelationship: {
                        equals: '',
                      },
                    },
                  ],
                },
              ],
            },
          },
          { addQueryPrefix: true },
        )}`,
      )

      const conditionValueSelects = page.locator('.where-builder .condition__value')
      await expect(conditionValueSelects.nth(0)).toHaveText('Select a value')
      await expect(conditionValueSelects.nth(1)).toHaveText('Custom placeholder')
      await expect(conditionValueSelects.nth(2)).toHaveText('Select a value')
      await expect(conditionValueSelects.nth(3)).toHaveText('Custom placeholder')
    })
  })
  test('should display placeholder in edit view', async () => {
    await page.goto(placeholderUrl.create)

    await expect(page.locator('#field-defaultSelect .rs__placeholder')).toHaveText('Select a value')
    await expect(page.locator('#field-placeholderSelect .rs__placeholder')).toHaveText(
      'Custom placeholder',
    )
    await expect(page.locator('#field-defaultRelationship .rs__placeholder')).toHaveText(
      'Select a value',
    )
    await expect(page.locator('#field-placeholderRelationship .rs__placeholder')).toHaveText(
      'Custom placeholder',
    )
  })

  test('should reset list selection when query params change', async () => {
    await deleteAllPosts()
    await Promise.all(Array.from({ length: 12 }, (_, i) => createPost({ title: `post${i + 1}` })))
    await page.goto(postsUrl.list)

    // Ensure we're on page 1
    const paginatorInput = page.locator('.paginator__page-input')
    await expect(paginatorInput).toBeVisible()
    await expect(paginatorInput).toHaveValue('1')

    await page.locator('.checkbox-input:has(#select-all)').locator('input').click()
    await expect(page.locator('.checkbox-input:has(#select-all)').locator('input')).toBeChecked()
    await expect(page.locator('.list-selection')).toContainText('5 selected')

    // Navigate to page 2 using the right arrow
    const nextPageButton = page.locator('.clickable-arrow--right')
    await expect(nextPageButton).toBeVisible()
    await nextPageButton.click()

    await expect(
      page.locator('.checkbox-input:has(#select-all) input:not([checked])'),
    ).toBeVisible()

    await page.locator('.row-1 .cell-_select input').check()
    await page.locator('.row-2 .cell-_select input').check()

    await expect(page.locator('.list-selection')).toContainText('2 selected')
  })

  test('should refresh custom list drawer using the refresh method from context', async () => {
    const url = new AdminUrlUtil(serverURL, 'custom-list-drawer')

    await payload.delete({
      collection: 'custom-list-drawer',
      overrideAccess: true,
      where: { id: { exists: true } },
    })

    const { id } = await payload.create({
      collection: 'custom-list-drawer',
      data: {},
      overrideAccess: true,
    })

    await page.goto(url.list)

    await expect(page.locator('.table > table > tbody > tr')).toHaveCount(1)

    await page.goto(url.edit(id))

    await page.locator('#open-custom-list-drawer').click()
    const drawer = page.locator('[id^=list-drawer_1_]')
    await expect(drawer).toBeVisible()

    await expect(drawer.locator('.table > table > tbody > tr')).toHaveCount(1)

    await drawer.locator('.list-header__create-new-button.doc-drawer__toggler').click()
    const createNewDrawer = page.locator('[id^=doc-drawer_custom-list-drawer_1_]')
    await createNewDrawer.locator('#create-custom-list-drawer-doc').click()

    await expect(page.locator('.payload-toast-container')).toContainText('successfully')

    await createNewDrawer.locator('.doc-drawer__header-close').click()

    await expect(drawer.locator('.table > table > tbody > tr')).toHaveCount(2)
  })

  describe('formatDocURL', () => {
    beforeEach(async () => {
      // Clean up any existing formatDocURL documents
      await payload.delete({
        collection: formatDocURLCollectionSlug,
        overrideAccess: true,
        where: { id: { exists: true } },
      })
    })

    test('should disable linking for documents with title "no-link"', async () => {
      // Create test documents
      await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should not be linkable', title: 'no-link' },
        overrideAccess: true,
      })

      const normalDoc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should be linkable normally', title: 'normal' },
        overrideAccess: true,
      })

      await page.goto(formatDocURLUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(2)

      // Find the row with "no-link" title - it should NOT have a link
      const noLinkRow = page.locator(tableRowLocator).filter({ hasText: 'no-link' })
      const noLinkTitleCell = noLinkRow.locator('td').nth(1)
      await expect(noLinkTitleCell.locator('a')).toHaveCount(0)

      // Find the row with "normal" title - it should have a link with admin=true query param
      // (because we're logged in as dev@payloadcms.com)
      const normalRow = page.locator(tableRowLocator).filter({ hasText: 'normal' })
      const normalTitleCell = normalRow.locator('td').nth(1)
      const normalLink = normalTitleCell.locator('a')
      await expect(normalLink).toHaveCount(1)
      await expect(normalLink).toHaveAttribute(
        'href',
        `${adminRoutes.routes?.admin}/collections/${formatDocURLCollectionSlug}/${normalDoc.id}?admin=true`,
      )
    })

    test('should use custom destination for documents with title "custom-link"', async () => {
      await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should link to custom destination', title: 'custom-link' },
        overrideAccess: true,
      })

      await page.goto(formatDocURLUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      // Find the row with "custom-link" title - it should link to custom destination
      const customLinkRow = page.locator(tableRowLocator).filter({ hasText: 'custom-link' })
      const customLinkTitleCell = customLinkRow.locator('td').nth(1)
      const customLink = customLinkTitleCell.locator('a')
      await expect(customLink).toHaveCount(1)
      await expect(customLink).toHaveAttribute('href', '/custom-destination')
    })

    test('should add admin query param for dev@payloadcms.com user', async () => {
      // This test verifies the user-based URL modification
      const adminDoc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should have admin query param', title: 'admin-test' },
        overrideAccess: true,
      })

      await page.goto(formatDocURLUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      // Since we're logged in as dev@payloadcms.com, links should have ?admin=true
      const adminRow = page.locator(tableRowLocator).filter({ hasText: 'admin-test' })
      const adminTitleCell = adminRow.locator('td').nth(1)
      const adminLink = adminTitleCell.locator('a')
      await expect(adminLink).toHaveCount(1)
      await expect(adminLink).toHaveAttribute(
        'href',
        new RegExp(
          `${adminRoutes.routes?.admin}/collections/${formatDocURLCollectionSlug}/${adminDoc.id}\\?admin=true`,
        ),
      )
    })

    test('should use different URL for trash view', async () => {
      // Create a document and then move it to trash
      const trashDoc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should show trash URL', title: 'trash-test' },
        overrideAccess: true,
      })

      // Move the document to trash by setting deletedAt (not delete)
      await payload.update({
        id: trashDoc.id,
        collection: formatDocURLCollectionSlug,
        data: {
          deletedAt: new Date().toISOString(),
        },
        overrideAccess: true,
      })

      // Go to trash view
      await page.goto(`${formatDocURLUrl.list}/trash`)
      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      // In trash view, the formatDocURL should add ?from=trash
      const trashRow = page.locator(tableRowLocator).filter({ hasText: 'trash-test' })
      const trashTitleCell = trashRow.locator('td').nth(1)
      const trashLink = trashTitleCell.locator('a')
      await expect(trashLink).toHaveCount(1)
      await expect(trashLink).toHaveAttribute(
        'href',
        new RegExp(
          `${adminRoutes.routes?.admin}/collections/${formatDocURLCollectionSlug}/trash/${trashDoc.id}\\?from=trash`,
        ),
      )
    })

    test('should add published query param for published documents', async () => {
      // Create a published document
      const publishedDoc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: {
          _status: 'published',
          description: 'This is a published document',
          title: 'published-test',
        },
        overrideAccess: true,
      })

      await page.goto(formatDocURLUrl.list)
      await expect(page.locator(tableRowLocator)).toHaveCount(1)

      // Published documents should have ?published=true added
      const publishedRow = page.locator(tableRowLocator).filter({ hasText: 'published-test' })
      const publishedTitleCell = publishedRow.locator('td').nth(1)
      const publishedLink = publishedTitleCell.locator('a')
      await expect(publishedLink).toHaveCount(1)
      await expect(publishedLink).toHaveAttribute(
        'href',
        new RegExp(
          `${adminRoutes.routes?.admin}/collections/${formatDocURLCollectionSlug}/${publishedDoc.id}\\?published=true`,
        ),
      )
    })

    test('should honor formatDocURL destinations and disabled links in grid layout', async () => {
      const noLinkDoc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { title: 'no-link' },
      })

      const customLinkDoc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { title: 'custom-link' },
      })

      await page.goto(formatDocURLUrl.list)
      await page.getByRole('radio', { name: 'Grid' }).check()

      try {
        await expect(page.locator('.document-card')).toHaveCount(2)
        const noLinkCard = page.locator('.document-card', {
          has: page.locator('.document-card__title', { hasText: exactText(String(noLinkDoc.id)) }),
        })

        await expect(noLinkCard).toBeVisible()
        const iconPlaceholder = noLinkCard.locator('.document-card__thumbnail--empty')

        await expect(iconPlaceholder).toHaveAttribute('aria-hidden', 'true')
        await expect(iconPlaceholder.getByTestId('custom-collection-icon')).toHaveAttribute(
          'width',
          '24',
        )
        await expect(noLinkCard.locator('a')).toHaveCount(0)
        await expect(
          page.getByRole('link', { name: String(customLinkDoc.id), exact: true }),
        ).toHaveAttribute('href', '/custom-destination')
      } finally {
        await page.getByRole('radio', { name: 'Table' }).check()
      }
    })

    test('should choose a document with the keyboard in a drawer after saving grid layout', async () => {
      const doc = await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { title: 'linkable' },
      })

      await page.goto(formatDocURLUrl.list)

      const gridPreferenceSaved = page.waitForResponse(
        (response) =>
          response
            .url()
            .includes(`/payload-preferences/collection-${formatDocURLCollectionSlug}`) &&
          response.request().method() === 'POST',
      )

      await page.getByRole('radio', { name: 'Grid' }).check()
      await gridPreferenceSaved
      await expect(page.locator('.document-card')).toHaveCount(1)
      await page.getByRole('button', { name: 'Select format doc' }).click()

      const drawer = page.locator('.list-drawer.drawer--is-open')

      try {
        await expect(drawer.locator('table tbody tr')).toHaveCount(1)
        await expect(drawer.locator('.document-card')).toHaveCount(0)

        const selectionButton = drawer.locator('button.default-cell__first-cell')

        await selectionButton.focus()
        await selectionButton.press('Enter')
        await expect(
          page.getByRole('status').filter({ hasText: `Selected document: ${doc.id}` }),
        ).toBeVisible()
        expect(new URL(page.url()).pathname).toBe(new URL(formatDocURLUrl.list).pathname)
      } finally {
        if (!page.isClosed() && (await drawer.isVisible())) {
          await drawer.locator('.list-drawer__header .close-modal-button').click()
        }
        if (!page.isClosed()) {
          await page.getByRole('radio', { name: 'Table' }).check()
        }
      }
    })

    test('should disable linking in ListDrawer for documents with formatDocURL returning null', async () => {
      await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should not be linkable in drawer', title: 'no-link' },
        overrideAccess: true,
      })

      await payload.create({
        collection: formatDocURLCollectionSlug,
        data: { description: 'This should be linkable in drawer', title: 'linkable' },
        overrideAccess: true,
      })

      await page.goto(formatDocURLUrl.list)
      await expect(page).toHaveURL(/[?&]limit=10(?:&|$)/)

      const selectButton = page.locator('button:has-text("Select format doc")')
      await selectButton.waitFor({ state: 'visible' })
      await selectButton.click()

      const listDrawer = page.locator('.list-drawer.drawer--is-open')
      await listDrawer.waitFor({ state: 'visible' })
      await expect(listDrawer).toBeVisible()

      await expect(listDrawer.locator('table tbody tr')).toHaveCount(2)

      // The 'no-link' row should NOT have any clickable link-styled cell —
      // formatDocURL returned null for it, so the drawer must not attach the
      // underline className or the selection click handler to any cell.
      const noLinkRow = listDrawer.locator('table tbody tr').filter({ hasText: 'no-link' })
      await expect(noLinkRow.locator('button.default-cell__first-cell')).toHaveCount(0)
      await expect(noLinkRow.locator('a')).toHaveCount(0)

      // The 'linkable' row's linked cell should still be rendered as a
      // clickable selection button (drawer overrides the link with an
      // onSelect handler).
      const linkableRow = listDrawer.locator('table tbody tr').filter({ hasText: 'linkable' })
      await expect(linkableRow.locator('button.default-cell__first-cell')).toHaveCount(1)
    })
  })

  describe('default layout', () => {
    test('should default upload collections to grid layout', async () => {
      await page.goto(new AdminUrlUtil(serverURL, uploadCollectionSlug).list)

      await expect(page.getByRole('radio', { name: 'Grid' })).toBeChecked()
      await expect(page.locator('.table')).toBeHidden()
    })

    test('should use the collection defaultDocumentLayout instead of the upload default', async () => {
      await page.goto(new AdminUrlUtil(serverURL, uploadTwoCollectionSlug).list)

      await expect(page.getByRole('radio', { name: 'Table' })).toBeChecked()
    })

    test('should use the media icon for upload cards without a thumbnail', async () => {
      const createUpload = ({
        data,
        mimetype,
        name,
      }: {
        data: Buffer
        mimetype: string
        name: string
      }) =>
        payload.create({
          collection: uploadTwoCollectionSlug,
          data: {},
          file: { data, mimetype, name, size: data.length },
          overrideAccess: true,
        })

      const image = await createUpload({
        data: await readFile(path.resolve(dirname, 'placeholder.png')),
        mimetype: 'image/png',
        name: 'grid-cover.png',
      })
      const textFile = await createUpload({
        data: Buffer.from('Editorial notes'),
        mimetype: 'text/plain',
        name: 'editorial-notes.txt',
      })

      try {
        await page.goto(new AdminUrlUtil(serverURL, uploadTwoCollectionSlug).list)
        await page.getByRole('radio', { name: 'Grid' }).check()

        const imageCard = page.locator('.document-card', {
          has: page.getByRole('link', { name: image.filename ?? '', exact: true }),
        })
        const textFileCard = page.locator('.document-card', {
          has: page.getByRole('link', { name: textFile.filename ?? '', exact: true }),
        })

        await expect(imageCard.locator('img')).toBeVisible()
        await expect(imageCard.locator('.icon--media')).toHaveCount(0)
        await expect(textFileCard.locator('.document-card__thumbnail--empty')).toHaveAttribute(
          'aria-hidden',
          'true',
        )
        await expect(textFileCard.locator('.icon--media')).toBeVisible()
      } finally {
        await payload.delete({ collection: uploadTwoCollectionSlug, id: textFile.id })
        await payload.delete({ collection: uploadTwoCollectionSlug, id: image.id })
      }
    })

    test('should default other collections to table layout', async () => {
      await page.goto(postsUrl.list)

      await expect(page.getByRole('radio', { name: 'Table' })).toBeChecked()
    })

    test('should keep a saved table layout for upload collections', async () => {
      await upsertPreferences({
        key: `collection-${uploadCollectionSlug}`,
        payload,
        user,
        value: { documentLayout: 'table' },
      })

      await page.goto(new AdminUrlUtil(serverURL, uploadCollectionSlug).list)

      await expect(page.getByRole('radio', { name: 'Table' })).toBeChecked()
    })
  })
})

async function createPost(overrides?: Partial<Post>): Promise<Post> {
  return payload.create({
    collection: postsCollectionSlug,
    data: {
      description,
      title,
      ...overrides,
    },
    disableTransaction: true,
    overrideAccess: true,
  })
}

async function deleteAllPosts() {
  await payload.delete({
    collection: postsCollectionSlug,
    overrideAccess: true,
    where: { id: { exists: true } },
  })
}

async function createGeo(overrides?: Partial<Geo>): Promise<Geo> {
  return payload.create({
    collection: geoCollectionSlug,
    data: {
      point: [4, -4],
      ...overrides,
    },
    disableTransaction: true,
    overrideAccess: true,
  })
}

async function createNoTimestampPost(overrides?: Partial<Post>): Promise<Post> {
  return payload.create({
    collection: noTimestampsSlug,
    data: {
      title,
      ...overrides,
    },
    disableTransaction: true,
    overrideAccess: true,
  }) as unknown as Promise<Post>
}

async function createArray() {
  return payload.create({
    collection: arrayCollectionSlug,
    data: {
      array: [{ text: 'test' }],
    },
    disableTransaction: true,
    overrideAccess: true,
  })
}

async function createVirtualDoc(overrides?: Partial<Virtual>): Promise<Virtual> {
  return payload.create({
    collection: virtualsSlug,
    data: {
      post: overrides?.post,
      ...overrides,
    },
    disableTransaction: true,
    overrideAccess: true,
  })
}
