import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { Config } from '../../payload-types.js'

import { openNav } from '../../../__helpers/e2e/toggleNav.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../../../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../../../playwright.config.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

const { beforeAll, describe } = test

let page: Page
let serverURL: string
let adminUrl: AdminUrlUtil

const getSidebarTab = (name: string) => page.locator('.sidebar-tabs').getByRole('tab', { name })

describe('Sidebar Tabs', () => {
  beforeAll(async ({ browser }, testInfo) => {
    const prebuild = false // Boolean(process.env.CI)
    testInfo.setTimeout(TEST_TIMEOUT_LONG)

    const config = await initPayloadE2ENoConfig<Config>({ dirname, prebuild })
    serverURL = config.serverURL

    adminUrl = new AdminUrlUtil(serverURL, 'admin')

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  describe('Custom Tabs', () => {
    test('should render custom sidebar tabs', async () => {
      await page.goto(adminUrl.admin)
      await page.waitForURL(adminUrl.admin)
      await openNav(page)

      const foldersTabButton = getSidebarTab('Folders')
      const settingsTabButton = getSidebarTab('Settings')

      await expect(foldersTabButton).toBeVisible()
      await expect(settingsTabButton).toBeVisible()
    })

    test('should render tabs in the configured order', async () => {
      await page.goto(adminUrl.admin)
      await page.waitForURL(adminUrl.admin)
      await openNav(page)

      // `order` lists collections and custom-tab-2; custom-tab is not listed, so it goes last
      await expect(page.locator('.sidebar-tabs__tab-label')).toHaveText([
        'Collections',
        'Settings',
        'Folders',
      ])
    })

    test('should switch to custom tab when clicked', async () => {
      await page.goto(adminUrl.admin)
      await page.waitForURL(adminUrl.admin)
      await openNav(page)

      const customTabButton = getSidebarTab('Folders')

      await customTabButton.click()

      const customTabContent = page.locator('text=Example folders tab content.')

      await expect(customTabContent).toBeVisible()
    })

    test('should keep switching tabs when the sidebar preference fails to save', async ({
      page: sidebarPage,
    }) => {
      const preferenceURL = '**/payload-preferences/nav-sidebar-active-tab'

      await sidebarPage.goto(adminUrl.admin)
      await openNav(sidebarPage)
      await sidebarPage.route(preferenceURL, (route) => route.fulfill({ json: {}, status: 500 }))
      const failed = sidebarPage.waitForResponse(preferenceURL)

      await sidebarPage.getByRole('tab', { name: 'Folders' }).click()
      await failed
      await expect(sidebarPage.getByText('Example folders tab content.')).toBeVisible()
      await sidebarPage.getByRole('tab', { name: 'Collections' }).click()
      await expect(sidebarPage.locator('#nav-posts')).toBeVisible()
      await expect.poll(() => sidebarPage.pageErrors()).toEqual([])
    })

    test('should persist active tab in preferences', async () => {
      await page.goto(adminUrl.admin)
      await page.waitForURL(adminUrl.admin)
      await openNav(page)

      const customTabButton = getSidebarTab('Folders')

      await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url().endsWith('/payload-preferences/nav-sidebar-active-tab') &&
            response.request().method() === 'POST' &&
            response.ok(),
        ),
        customTabButton.click(),
      ])

      await page.reload()
      await openNav(page)

      const customTabContent = page.locator('text=Example folders tab content.')

      await expect(customTabContent).toBeVisible()
      await expect(customTabButton).toHaveAttribute('aria-selected', 'true')
    })

    test('should render default nav tab', async () => {
      await page.goto(adminUrl.admin)
      await page.waitForURL(adminUrl.admin)
      await openNav(page)

      const defaultNavButton = getSidebarTab('Collections')

      await expect(defaultNavButton).toBeVisible()
    })

    test('should show collections when default nav tab is active', async () => {
      await page.goto(adminUrl.admin)
      await page.waitForURL(adminUrl.admin)
      await openNav(page)

      const defaultNavButton = getSidebarTab('Collections')

      await defaultNavButton.click()

      const postsLink = page.locator('a[id="nav-posts"]')

      await expect(postsLink).toBeVisible()
    })
  })
})
