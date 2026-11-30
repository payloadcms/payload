import type { BrowserContext, Page } from '@playwright/test'

import { expect } from '@playwright/test'
import { formatAdminURL, wait } from 'payload/shared'

import type { Config, Geo, Post } from '../../payload-types.js'

import {
  getRoutes,
  openLocaleSelector,
  saveDocAndAssert,
  saveDocHotkeyAndAssert,
  // throttleTest,
} from '../../../__helpers/e2e/helpers.js'
import { test } from '../../../__helpers/e2e/playwright.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../../../__setup/e2e/initPage.js'
import {
  BASE_PATH,
  customAdminRoutes,
  customCollectionMetaTitle,
  customDefaultTabMetaTitle,
  customNestedViewPath,
  customNestedViewTitle,
  customRootViewMetaTitle,
  customTabViewPath,
  customVersionsTabMetaTitle,
  customViewMetaTitle,
  customViewPath,
  customViewTitle,
  protectedCustomNestedViewPath,
  publicCustomViewPath,
  searchParamsViewPath,
  slugPluralLabel,
} from '../../shared.js'
import {
  customViews2CollectionSlug,
  disableCopyToLocale as disableCopyToLocaleSlug,
  disableDuplicateSlug,
  geoCollectionSlug,
  globalSlug,
  notInViewCollectionSlug,
  postsCollectionSlug,
  settingsGlobalSlug,
  uploadTwoCollectionSlug,
} from '../../slugs.js'
process.env.NEXT_BASE_PATH = BASE_PATH

const { beforeAll, beforeEach, describe } = test

const title = 'Title'
const description = 'Description'

let payload: PayloadTestSDK<Config>

import path from 'path'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'

import { navigateToDoc } from '../../../__helpers/e2e/navigateToDoc.js'
import { openDocControls } from '../../../__helpers/e2e/openDocControls.js'
import { openNav } from '../../../__helpers/e2e/toggleNav.js'
import { reInitializeDB } from '../../../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../../../playwright.config.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

describe('General', () => {
  let page: Page
  let postsUrl: AdminUrlUtil
  let context: BrowserContext
  let geoUrl: AdminUrlUtil
  let notInViewUrl: AdminUrlUtil
  let globalURL: AdminUrlUtil
  let customViewsURL: AdminUrlUtil
  let disableCopyToLocale: AdminUrlUtil
  let disableDuplicateURL: AdminUrlUtil
  let serverURL: string
  let adminRoutes: ReturnType<typeof getRoutes>
  let adminRoute: string
  let uploadsTwo: AdminUrlUtil

  beforeAll(async ({ browser }, testInfo) => {
    const prebuild = false // Boolean(process.env.CI)

    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({
      dirname,
      prebuild,
    }))
    postsUrl = new AdminUrlUtil(serverURL, postsCollectionSlug)
    geoUrl = new AdminUrlUtil(serverURL, geoCollectionSlug)
    notInViewUrl = new AdminUrlUtil(serverURL, notInViewCollectionSlug)
    globalURL = new AdminUrlUtil(serverURL, globalSlug)
    customViewsURL = new AdminUrlUtil(serverURL, customViews2CollectionSlug)
    disableCopyToLocale = new AdminUrlUtil(serverURL, disableCopyToLocaleSlug)
    disableDuplicateURL = new AdminUrlUtil(serverURL, disableDuplicateSlug)
    uploadsTwo = new AdminUrlUtil(serverURL, uploadTwoCollectionSlug)

    context = await browser.newContext()
    ;({ page } = await initPage({ context, customAdminRoutes, serverURL }))

    adminRoutes = getRoutes({ customAdminRoutes })
    adminRoute = adminRoutes.routes.admin
  })

  beforeEach(async () => {
    // await throttleTest({
    //   page,
    //   context,
    //   delay: 'Fast 4G',
    // })

    await reInitializeDB({
      serverURL,
    })

    await ensureCompilationIsDone({ customAdminRoutes, page, serverURL })
  })

  describe('inactivity route', () => {
    test('should redirect to admin when reaching the inactivity route while still authenticated', async () => {
      // With auto-login enabled, the AuthProvider re-authenticates the user, so a request
      // to the inactivity route arrives already logged in. Previously this rendered the
      // logout loading overlay indefinitely — the user should instead be sent back to the
      // route they were headed to (via the `redirect` param) rather than getting stuck.
      const redirectTo = formatAdminURL({ adminRoute, path: '/collections/posts' })

      await page.goto(
        formatAdminURL({
          adminRoute,
          path: `${customAdminRoutes.inactivity!}?redirect=${encodeURIComponent(redirectTo)}`,
          serverURL,
        }),
      )

      await expect(page).toHaveURL(new RegExp(`${redirectTo}(?:\\?.*)?$`))
      await expect(page.locator('.collection-list')).toBeVisible()
      await expect(page.locator('.loading-overlay')).toBeHidden()
      await expect(page).not.toHaveURL(/custom-inactivity/)
    })
  })

  describe('metadata', () => {
    describe('root title and description', () => {
      test('should render custom page title suffix', async () => {
        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
        await expect(page.title()).resolves.toMatch(/- Custom Title Suffix$/)
      })

      test('should render custom meta description from root config', async () => {
        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          /This is a custom meta description/,
        )
      })

      test('should render custom meta description from collection config', async () => {
        await page.goto(postsUrl.collection(postsCollectionSlug))
        await page.locator('.collection-list .table a').first().click()

        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          /This is a custom meta description for posts/,
        )
      })

      test('should fallback to root meta for custom root views', { framework: 'rsc' }, async () => {
        await page.goto(
          formatAdminURL({
            adminRoute,
            path: '/custom-default-view',
            serverURL,
          }),
        )
        await expect(page.title()).resolves.toMatch(/- Custom Title Suffix$/)
      })

      test(
        'should render custom meta title from custom root views',
        { framework: 'rsc' },
        async () => {
          await page.goto(
            formatAdminURL({
              adminRoute,
              path: '/custom-minimal-view',
              serverURL,
            }),
          )
          const pattern = new RegExp(`^${customRootViewMetaTitle}`)
          await expect(page.title()).resolves.toMatch(pattern)
        },
      )
    })

    describe('robots', () => {
      test('should apply default robots meta tag', async () => {
        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
          'content',
          /noindex, nofollow/,
        )
      })
    })

    describe('favicons', () => {
      test('should render custom favicons', async () => {
        await page.goto(postsUrl.admin)
        const favicons = page.locator('link[rel="icon"]')

        await expect(favicons).toHaveCount(2)
        await expect(favicons.nth(0)).toHaveAttribute(
          'href',
          /\/custom-favicon-dark(\.[a-z\d]+)?\.png/,
        )
        await expect(favicons.nth(1)).toHaveAttribute('media', '(prefers-color-scheme: dark)')
        await expect(favicons.nth(1)).toHaveAttribute(
          'href',
          /\/custom-favicon-light(\.[a-z\d]+)?\.png/,
        )
      })
    })

    describe('og meta', () => {
      test('should render custom og:title from root config', async () => {
        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          /This is a custom OG title/,
        )
      })

      test('should render custom og:description from root config', async () => {
        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          /This is a custom OG description/,
        )
      })

      test('should render custom og:title from collection config', async () => {
        await page.goto(postsUrl.collection(postsCollectionSlug))
        await page.locator('.collection-list .table a').first().click()

        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          /This is a custom OG title for posts/,
        )
      })

      test('should render custom og:description from collection config', async () => {
        await page.goto(postsUrl.collection(postsCollectionSlug))
        await page.locator('.collection-list .table a').first().click()

        await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
          'content',
          /This is a custom OG description for posts/,
        )
      })

      // Only the Next.js adapter registers the `/og` endpoint that serves dynamic images.
      test('should render og:image with dynamic URL', { framework: 'next' }, async () => {
        await page.goto(postsUrl.admin)
        const encodedOGDescription = encodeURIComponent('This is a custom OG description')
        const encodedOGTitle = encodeURIComponent('This is a custom OG title')

        await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
          'content',
          new RegExp(`/api/og\\?description=${encodedOGDescription}&title=${encodedOGTitle}`),
        )
      })

      test(
        'should fall back to the static og:image without an og endpoint',
        { framework: 'tanstack-start' },
        async () => {
          await page.goto(postsUrl.admin)
          const staticOGImage = /^https?:\/\/[^/]+\/.*static-og-image.*\.png/

          await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
            'content',
            staticOGImage,
          )
          await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
            'content',
            staticOGImage,
          )
        },
      )

      test('should serve the og:image', async () => {
        await page.goto(postsUrl.admin)
        const ogImage = page.locator('meta[property="og:image"]')
        await expect(ogImage).toHaveAttribute('content', /.+/)

        // The URL's origin comes from `metadataBase`, which may not match the test server's port.
        const { pathname, search } = new URL(
          (await ogImage.getAttribute('content')) ?? '',
          serverURL,
        )
        const response = await page.request.get(
          new URL(`${pathname}${search}`, serverURL).toString(),
        )

        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toMatch(/^image\//)
      })

      test('should render twitter:image with dynamic URL', { framework: 'next' }, async () => {
        await page.goto(postsUrl.admin)

        const encodedOGDescription = encodeURIComponent('This is a custom OG description')
        const encodedOGTitle = encodeURIComponent('This is a custom OG title')

        await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute(
          'content',
          new RegExp(`/api/og\\?description=${encodedOGDescription}&title=${encodedOGTitle}`),
        )
      })
    })

    describe('document meta', () => {
      test('should render custom meta title from collection config', async () => {
        await page.goto(customViewsURL.list)
        const pattern = new RegExp(`^${customCollectionMetaTitle}`)
        await expect(page.title()).resolves.toMatch(pattern)
      })

      test('should render custom meta title from default edit view', async () => {
        await navigateToDoc(page, customViewsURL)
        const pattern = new RegExp(`^${customDefaultTabMetaTitle}`)
        await expect(page.title()).resolves.toMatch(pattern)
      })

      test('should render custom meta title from nested edit view', async () => {
        await navigateToDoc(page, customViewsURL)
        const versionsURL = `${page.url()}/versions`
        await page.goto(versionsURL)
        const pattern = new RegExp(`^${customVersionsTabMetaTitle}`)
        await expect(page.title()).resolves.toMatch(pattern)
      })

      test('should render custom meta title from nested custom view', async () => {
        await navigateToDoc(page, customViewsURL)
        const customTabURL = `${page.url()}/custom-tab-view`
        await page.goto(customTabURL)
        const pattern = new RegExp(`^${customViewMetaTitle}`)
        await expect(page.title()).resolves.toMatch(pattern)
      })

      test('should render fallback meta title from nested custom view', async () => {
        await navigateToDoc(page, customViewsURL)
        const customTabURL = `${page.url()}${customTabViewPath}`
        await page.goto(customTabURL)
        const pattern = new RegExp(`^${customCollectionMetaTitle}`)
        await expect(page.title()).resolves.toMatch(pattern)
      })

      test('should render the full meta config from collection config', async () => {
        await page.goto(customViewsURL.list)

        const head = page.locator('head')
        const expectMeta = (selector: string, content: RegExp | string) =>
          expect(head.locator(selector)).toHaveAttribute('content', content)
        const expectLink = (selector: string, href: RegExp) =>
          expect(head.locator(selector)).toHaveAttribute('href', href)

        await expectMeta('meta[name="robots"]', 'noindex, follow')
        await expectMeta('meta[name="googlebot"]', 'noindex, nofollow')
        await expectMeta('meta[name="application-name"]', 'Custom Views App')
        await expectMeta('meta[name="custom-views-meta"]', 'custom other meta')
        await expectMeta('meta[property="og:type"]', 'website')
        await expectMeta('meta[property="og:locale"]', 'en_US')
        await expectMeta('meta[name="twitter:card"]', 'summary')
        await expectMeta('meta[name="twitter:site"]', '@payloadcms_site')
        await expectMeta('meta[name="twitter:creator"]', '@payloadcms')
        await expectMeta('meta[name="twitter:title"]', 'Custom Views on X')
        await expectMeta('meta[name="twitter:image"]', /\/custom-views-x\.png$/)
        await expectMeta('meta[name="twitter:image:alt"]', 'Custom views preview')
        // The first image is the primary one, and its dimensions are given as strings.
        const ogImage = (property: string) => head.locator(`meta[property="${property}"]`).first()
        await expect(ogImage('og:image')).toHaveAttribute('content', /\/custom-views-og\.png$/)
        await expect(ogImage('og:image:width')).toHaveAttribute('content', '1200')
        await expect(ogImage('og:image:height')).toHaveAttribute('content', '630')
        // `./` is relative to the page itself.
        const pageURL = new RegExp(`^https?://[^/]+${new URL(customViewsURL.list).pathname}$`)
        await expectLink('link[rel="canonical"]', pageURL)
        await expectMeta('meta[property="og:url"]', pageURL)
        await expectLink('link[rel="alternate"][hreflang="es"]', /\/es\/custom-views$/)
        await expectLink('link[rel="manifest"]', /\/custom-views\.webmanifest$/)
        await expectLink('link[rel="icon"]', /\/custom-views-favicon\.png$/)
        await expectLink('link[rel="apple-touch-icon"]', /\/custom-apple-touch-icon\.png$/)
      })
    })
  })

  describe('theme', () => {
    test('should resolve the automatic dark theme before hydration without a usable client hint', async ({
      browser,
    }) => {
      const themeContext = await browser.newContext({ colorScheme: 'dark' })
      const themePage = await themeContext.newPage()

      try {
        const themeCookies = (await themeContext.cookies(postsUrl.admin)).filter(({ name }) =>
          name.endsWith('-theme'),
        )

        expect(themeCookies).toHaveLength(0)

        await themePage.route('**/*', async (route) => {
          const request = route.request()

          if (request.resourceType() === 'script') {
            await route.abort()
            return
          }

          if (request.isNavigationRequest()) {
            const headers = { ...request.headers() }

            // Chromium can re-inject secured client hints after interception.
            // Fetching outside its network stack forces the server fallback path.
            headers['sec-ch-prefers-color-scheme'] = 'unsupported'
            const response = await route.fetch({ headers })

            await route.fulfill({ response })
            return
          }

          await route.continue()
        })

        const response = await themePage.goto(postsUrl.admin, { waitUntil: 'domcontentloaded' })
        const serverHTML = await response?.text()

        expect(serverHTML).toMatch(/<html[^>]*data-theme="light"/)
        await expect(themePage.locator('html')).toHaveAttribute('data-theme', 'dark')
      } finally {
        await themeContext.close()
      }
    })

    test('should default to automatic theme mode', async () => {
      await page.goto(postsUrl.admin)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await page.goto(`${postsUrl.admin}/account`)
      const themeSelect = page.locator('.payload-settings__theme .react-select')
      await expect(themeSelect).toContainText('Auto')
    })

    test('should explicitly change to light theme', async () => {
      await page.goto(`${postsUrl.admin}/account`)
      const themeSelect = page.locator('.payload-settings__theme .react-select')
      await themeSelect.click()
      await page.locator('.rs__option', { hasText: 'Light' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

      // reload the page and ensure theme is retained
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    })

    test('should explicitly change to dark theme', async () => {
      await page.goto(`${postsUrl.admin}/account`)
      const themeSelect = page.locator('.payload-settings__theme .react-select')
      await themeSelect.click()
      await page.locator('.rs__option', { hasText: 'Dark' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

      // reload the page and ensure theme is retained
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

      // reset to light
      await page.locator('.payload-settings__theme .react-select').click()
      await page.locator('.rs__option', { hasText: 'Light' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    })

    describe('user menu', () => {
      const openThemeSubMenu = async () => {
        await openNav(page)
        await page.getByRole('button', { name: /^Account(?::|$)/ }).click()
        await page.getByRole('menuitem', { name: 'Theme' }).hover()
      }

      const closePopups = async () => {
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
      }

      test('should keep the open submenu parent highlighted while hovering a child item', async () => {
        await page.goto(postsUrl.admin)
        await openNav(page)
        await page.getByRole('button', { name: /^Account(?::|$)/ }).click()

        const language = page.getByRole('menuitem', { name: 'Language' })

        await language.hover()
        await expect(language).toHaveAttribute('aria-expanded', 'true')

        const highlightedBackground = await language.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        )

        expect(highlightedBackground).not.toBe('rgba(0, 0, 0, 0)')

        await page.getByRole('menuitemradio').first().hover()
        await expect(language).toHaveCSS('background-color', highlightedBackground)
      })

      test('should switch to dark theme via user menu and reflect correct active state', async () => {
        await page.goto(postsUrl.admin)

        await openThemeSubMenu()
        await page
          .locator('.popup-button-list__button--radio-group-item', { hasText: 'Dark' })
          .click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

        // sub-popup stays open (data-popup-prevent-close) — verify active state directly
        const darkItem = page.locator('.popup-button-list__button--radio-group-item', {
          hasText: 'Dark',
        })
        await expect(darkItem).toHaveClass(/popup-button-list__button--selected/)

        // navigate to account page and verify theme select shows Dark
        await page.goto(`${postsUrl.admin}/account`)
        await expect(page.locator('.payload-settings__theme .react-select')).toContainText('Dark')

        // reload and verify persisted
        await page.reload()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
        await expect(page.locator('.payload-settings__theme .react-select')).toContainText('Dark')

        // reset to auto
        await page.locator('.payload-settings__theme .react-select').click()
        await page.locator('.rs__option', { hasText: 'Automatic' }).click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      })

      test('should switch to light theme via user menu and reflect active state', async () => {
        // start with dark so we have something to switch from
        await page.goto(postsUrl.admin)
        await openThemeSubMenu()
        await page
          .locator('.popup-button-list__button--radio-group-item', { hasText: 'Dark' })
          .click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

        // now switch to light via user menu — sub-popup is still open, click directly
        await page
          .locator('.popup-button-list__button--radio-group-item', { hasText: 'Light' })
          .click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

        // verify 'Light' shown as active in submenu (still open)
        const lightItem = page.locator('.popup-button-list__button--radio-group-item', {
          hasText: 'Light',
        })
        await expect(lightItem).toHaveClass(/popup-button-list__button--selected/)

        // reset to auto — close popups first, then reopen fresh
        await closePopups()
        await openThemeSubMenu()
        await page
          .locator('.popup-button-list__button--radio-group-item', { hasText: 'Auto' })
          .click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      })

      test('should render custom logout button from admin.components.logout.Button', async () => {
        await page.goto(postsUrl.admin)

        // Logout lives inside the user menu popup
        await openNav(page)
        await page.getByRole('button', { name: /^Account(?::|$)/ }).click()

        // The custom Logout component (admin.components.logout.Button) renders an
        // anchor ending in `#custom`, replacing the default logout button.
        await expect(page.locator('a[href$="/custom-logout#custom"]')).toBeVisible()
      })
    })
  })

  describe('enhanced contrast mode', () => {
    test('should not have data-enhanced-contrast attribute by default', async () => {
      await page.goto(postsUrl.admin)
      await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
      await page.goto(`${postsUrl.admin}/account`)
      await expect(page.locator('#field-highContrastMode')).not.toBeChecked()
    })

    test('should add data-enhanced-contrast when enabled and persist after reload', async () => {
      await page.goto(`${postsUrl.admin}/account`)
      await page.locator('label[for="field-highContrastMode"]').click()
      await expect(page.locator('#field-highContrastMode')).toBeChecked()
      await expect(page.locator('html')).toHaveAttribute('data-enhanced-contrast', '')

      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('data-enhanced-contrast', '')

      await page.goto(`${postsUrl.admin}/account`)
      await page.locator('label[for="field-highContrastMode"]').click()
      await expect(page.locator('#field-highContrastMode')).not.toBeChecked()
      await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
    })

    test('should not have data-enhanced-contrast attribute after reload when off', async () => {
      await page.goto(`${postsUrl.admin}/account`)
      await expect(page.locator('#field-highContrastMode')).not.toBeChecked()
      await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')

      await page.reload()
      await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
    })
  })

  describe('routing', () => {
    test('should 404 not found root pages', async () => {
      const unknownPageURL = formatAdminURL({
        adminRoute,
        path: '/1234',
        serverURL,
      })
      const response = await page.goto(unknownPageURL)
      expect(response.status() === 404).toBeTruthy()
      await expect(page.locator('.not-found')).toContainText('Nothing found')
    })

    test('should use custom logout route', async () => {
      const customLogoutRouteURL = formatAdminURL({
        adminRoute,
        path: adminRoutes.admin.routes.logout,
        serverURL,
      })
      const response = await page.goto(customLogoutRouteURL)
      expect(response.status() !== 404).toBeTruthy()
    })

    test('should redirect from non-existent document ID to collection list', async () => {
      const nonExistentDocURL = formatAdminURL({
        adminRoute,
        path: `/collections/${postsCollectionSlug}/999999`,
        serverURL,
      })
      await page.goto(nonExistentDocURL)
      // Should redirect to collection list with notFound query parameter
      await expect
        .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
        .toMatch(
          formatAdminURL({
            adminRoute,
            path: `/collections/${postsCollectionSlug}?notFound=999999`,
            serverURL,
          }),
        )

      // Should show warning banner about document not found
      await expect(page.locator('.banner--type-danger')).toBeVisible()
      await expect(page.locator('.banner--type-danger')).toContainText('999999')
    })

    test('should not redirect `${adminRoute}/collections` to `${adminRoute} if there is a custom view', async () => {
      const collectionsURL = formatAdminURL({
        adminRoute,
        path: '/collections',
        serverURL,
      })
      await page.goto(collectionsURL)
      await expect(page.getByText('Custom View').first()).toBeVisible()
    })

    test('should redirect `${adminRoute}/globals` to `${adminRoute}', async () => {
      const globalsURL = formatAdminURL({
        adminRoute,
        path: '/globals',
        serverURL,
      })
      await page.goto(globalsURL)
      // Should redirect to dashboard
      await expect.poll(() => page.url()).toBe(formatAdminURL({ adminRoute, path: '', serverURL }))
    })

    test(
      "should clear the router's bfcache when navigating via the forward/back browser controls",
      { tag: '@also-without-cache-components' },
      async () => {
        const { id } = await createPost({
          title: 'Post to test bfcache',
        })

        // Open the list view client-side: going back to a directly loaded list view does not render
        // it, because the list syncs its query to the URL before Next.js patches `history.replaceState`
        await page.goto(postsUrl.admin)
        await openNav(page)
        await page.locator(`#nav-${postsCollectionSlug}`).click()
        await page.locator('.table a').filter({ hasText: id }).click()

        await page.waitForURL(`${postsUrl.edit(id)}`)
        const titleField = page.locator('#field-title')
        await expect(titleField).toHaveValue('Post to test bfcache')

        // change the title to something else
        await titleField.fill('Post to test bfcache - updated')
        await saveDocAndAssert(page)

        // now use the browser controls to go back to the list (its URL includes query params like `?limit=5`)
        await page.goBack()
        await page.waitForURL((url) => url.pathname === new URL(postsUrl.list).pathname)
        await expect(
          page.locator('.table td').filter({ hasText: 'Post to test bfcache - updated' }),
        ).toBeVisible()

        // and then forward to the edit page again
        await page.goForward()
        await page.waitForURL(`${postsUrl.edit(id)}`)
        await expect(titleField).toHaveValue('Post to test bfcache - updated')
      },
    )

    test(
      'should preserve unsaved edits during hash-only navigation and browser history traversal',
      // Next.js only: TanStack Router re-runs the admin route loader on hash-only navigation, which
      // resets the form. That's unrelated to the `RouteCache` refresh this test covers.
      { framework: 'next', tag: '@also-without-cache-components' },
      async () => {
        const { id } = await createPost({ title: 'Saved title' })

        await page.goto(postsUrl.list)
        await page.locator('.table a').filter({ hasText: id }).click()
        await page.waitForURL(postsUrl.edit(id))
        await expect(page.locator('.template-default--nav-hydrated')).toBeVisible()

        const titleField = page.locator('#field-title')
        const unsavedTitle = 'Unsaved title'

        await titleField.fill(unsavedTitle)
        await page.evaluate(() => {
          const link = document.createElement('a')

          link.id = 'hash-navigation-test-link'
          link.href = '#field-description'
          link.textContent = 'Jump to description'
          document.body.appendChild(link)
        })

        try {
          await page.locator('#hash-navigation-test-link').focus()
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(`${postsUrl.edit(id)}#field-description`)

          // Allow a deferred popstate refresh to finish before checking the form is unchanged.
          await page.waitForTimeout(1000)
          await expect(titleField).toHaveValue(unsavedTitle)

          await page.goBack()
          await expect(page).toHaveURL(postsUrl.edit(id))
          await page.waitForTimeout(1000)
          await expect(titleField).toHaveValue(unsavedTitle)

          await page.goForward()
          await expect(page).toHaveURL(`${postsUrl.edit(id)}#field-description`)
          await page.waitForTimeout(1000)
          await expect(titleField).toHaveValue(unsavedTitle)
        } finally {
          await page.evaluate(() => document.getElementById('hash-navigation-test-link')?.remove())
        }
      },
    )

    test(
      'should not get stuck in a render loop when navigating while the page is still hydrating',
      { framework: 'next', tag: '@also-without-cache-components' },
      async () => {
        // Clicking a link before hydration finished used to make `CloseModalOnRouteChange` send a
        // no-op modal action that React kept replaying until it threw "Maximum update depth
        // exceeded". It doesn't happen on every page load, so try a few.
        for (let attempt = 0; attempt < 3; attempt++) {
          const freshPage = await context.newPage()
          const renderLoopErrors: string[] = []
          const collectRenderLoopError = (message: string) => {
            if (/Maximum update depth exceeded|Minified React error #185/.test(message)) {
              renderLoopErrors.push(message)
            }
          }

          freshPage.on('console', (message) => collectRenderLoopError(message.text()))
          freshPage.on('pageerror', (error) => collectRenderLoopError(String(error)))

          await freshPage.goto(postsUrl.admin, { waitUntil: 'domcontentloaded' })
          await freshPage.locator(`#card-${postsCollectionSlug} .card__actions a`).click()

          // The loop keeps the create view from rendering. Report the loop error itself, not a timeout
          await expect(async () => {
            expect(renderLoopErrors).toEqual([])
            await expect(freshPage.locator('#field-title')).toBeVisible({ timeout: 100 })
          }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

          await freshPage.close()
        }
      },
    )
  })

  describe('navigation', () => {
    test('nav — should navigate to collection', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const anchor = page.locator(`#nav-${postsCollectionSlug}`)
      const anchorHref = await anchor.getAttribute('href')
      await anchor.click()
      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).toContain(anchorHref)
    })

    test('nav — should navigate to a global', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const anchor = page.locator(`#nav-global-${globalSlug}`)
      const anchorHref = await anchor.getAttribute('href')
      await anchor.click()
      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).toContain(anchorHref)
    })

    test(
      'nav — should not show a blank page when navigating to a recently visited view',
      { tag: '@also-without-cache-components' },
      async () => {
        type BlankFrameCounter = { blankFrames?: number; isCounting?: boolean } & Window

        await page.goto(postsUrl.list)
        await openNav(page)

        // With `cacheComponents`, Next.js keeps recently visited views hidden and shows them again
        // on a revisit. Count every animation frame in which no admin view is visible.
        await page.evaluate(() => {
          const counter = window as BlankFrameCounter
          counter.blankFrames = 0
          counter.isCounting = true

          const countBlankFrame = () => {
            if (!counter.isCounting) {
              return
            }

            const isTemplateVisible = [...document.querySelectorAll('.template-default')].some(
              (template) => template.getClientRects().length > 0,
            )

            if (!isTemplateVisible) {
              counter.blankFrames = (counter.blankFrames ?? 0) + 1
            }

            requestAnimationFrame(countBlankFrame)
          }

          requestAnimationFrame(countBlankFrame)
        })

        // A revisit doesn't show a blank page every time, so revisit both views a few times
        for (const slug of [
          geoCollectionSlug,
          postsCollectionSlug,
          geoCollectionSlug,
          postsCollectionSlug,
          geoCollectionSlug,
          postsCollectionSlug,
        ]) {
          // The view that was just hidden is emptied at a low priority, so its nav can still be there
          await page.locator(`#nav-${slug}`).filter({ visible: true }).click()
          await page.waitForURL((url) => url.pathname.endsWith(`/collections/${slug}`))
          await expect(page.locator(`.collection-list--${slug}`)).toBeVisible()
        }

        const blankFrames = await page.evaluate(() => {
          const counter = window as BlankFrameCounter
          counter.isCounting = false

          return counter.blankFrames
        })

        expect(blankFrames).toBe(0)
      },
    )

    test('dashboard — should navigate to collection', async () => {
      await page.goto(postsUrl.admin)
      // Wait for hydration - otherwise playwright clicks the card early and nothing happens
      await wait(1000)
      const anchor = page.locator(`.card-${postsCollectionSlug} a.card__click`)
      const anchorHref = await anchor.getAttribute('href')
      await anchor.click()
      // flaky
      await page.waitForTimeout(1000)
      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).toContain(anchorHref)
    })

    test('nav — should collapse and expand collection groups', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const navGroup = page.locator('#nav-group-One .nav-group__toggle')
      await expect(navGroup).toContainText('One')
      const button = page.locator('#nav-group-one-collection-ones')
      await expect(button).toBeVisible()
      await navGroup.click()
      await expect(button).toBeHidden()
      await navGroup.click()
      await expect(button).toBeVisible()
    })

    test('nav — should collapse and expand globals groups', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const navGroup = page.locator('#nav-group-Group .nav-group__toggle')
      await expect(navGroup).toContainText('Group')
      const button = page.locator('#nav-global-group-globals-one')
      await expect(button).toBeVisible()
      await navGroup.click()
      await expect(button).toBeHidden()
      await navGroup.click()
      await expect(button).toBeVisible()
    })

    test('nav — should save group collapse preferences', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith('/payload-preferences/nav') &&
            response.request().method() === 'POST',
        ),
        page.locator('#nav-group-One .nav-group__toggle').click(),
      ])
      const link = page.locator('#nav-group-one-collection-ones')
      await expect(link).toBeHidden()
    })

    test('nav — should persist explicit open and close preferences without overwriting group preferences', async () => {
      await page.setViewportSize({ height: 800, width: 1280 })
      await page.goto(postsUrl.admin)
      await openNav(page)

      const groupToggle = page.locator('#nav-group-One .nav-group__toggle')
      const groupLink = page.locator('#nav-group-one-collection-ones')
      const navColumnWidth = () =>
        page
          .locator('.template-default')
          .evaluate((element) => Number.parseFloat(getComputedStyle(element).gridTemplateColumns))
      const waitForNavPreferenceUpdate = () =>
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith('/payload-preferences/nav') &&
            response.request().method() === 'POST',
        )

      await expect.poll(navColumnWidth).toBeGreaterThan(0)

      await Promise.all([waitForNavPreferenceUpdate(), groupToggle.click()])
      await expect(groupLink).toBeHidden()

      await Promise.all([waitForNavPreferenceUpdate(), page.locator('.nav__close').click()])
      await expect(page.locator('.template-default.template-default--nav-open')).toBeHidden()
      await expect.poll(navColumnWidth).toBe(0)

      await page.reload()
      await expect(page.locator('.template-default--nav-hydrated')).toBeVisible()
      await expect(page.locator('.template-default.template-default--nav-open')).toBeHidden()
      await expect.poll(navColumnWidth).toBe(0)

      await Promise.all([
        waitForNavPreferenceUpdate(),
        page.locator('.app-header__sidebar-toggle').click(),
      ])
      await expect(page.locator('.template-default.template-default--nav-open')).toBeVisible()
      await expect.poll(navColumnWidth).toBeGreaterThan(0)

      await page.reload()
      await expect(page.locator('.template-default--nav-hydrated')).toBeVisible()
      await expect(page.locator('.template-default.template-default--nav-open')).toBeVisible()
      await expect.poll(navColumnWidth).toBeGreaterThan(0)
      await expect(groupLink).toBeHidden()
    })

    test('nav — should not persist an automatic responsive close', async () => {
      await page.setViewportSize({ height: 800, width: 1280 })
      await page.goto(postsUrl.admin)
      await openNav(page)

      await page.setViewportSize({ height: 800, width: 500 })
      await expect(page.locator('.template-default.template-default--nav-open')).toBeHidden()

      await page.reload()
      await expect(page.locator('.template-default--nav-hydrated')).toBeVisible()
      await expect(page.locator('.template-default.template-default--nav-open')).toBeHidden()

      await page.setViewportSize({ height: 800, width: 1280 })
      await page.reload()
      await expect(page.locator('.template-default--nav-hydrated')).toBeVisible()
      await expect(page.locator('.template-default.template-default--nav-open')).toBeVisible()
    })

    test('should keep the active nav item keyboard-accessible in the list view', async () => {
      await page.goto(postsUrl.list)
      await openNav(page)
      const activeItem = page.locator('.nav .nav__link--selected')
      await expect(activeItem).toBeVisible()
      await expect(activeItem).toHaveRole('link')
      await expect(activeItem).toHaveJSProperty('href', postsUrl.list)
      await expect(activeItem).toHaveAttribute('aria-current', 'page')
      await expect(activeItem).toHaveJSProperty('tabIndex', 0)
      await activeItem.focus()
      await expect(activeItem).toBeFocused()
    })

    test('should keep active nav item enabled in the edit view', async () => {
      await page.goto(postsUrl.create)
      await openNav(page)
      const activeItem = page.locator('.nav .nav__link--selected')
      await expect(activeItem).toBeVisible()
      await expect(activeItem).toHaveRole('link')
      await expect(activeItem).toHaveJSProperty('href', postsUrl.list)
    })

    test('should only have one nav item active at a time', async () => {
      await page.goto(uploadsTwo.list)
      await openNav(page)

      // Locate "uploads" and "uploads-two" nav items
      const uploadsNavItem = page.locator('.nav-group__content #nav-uploads')
      const uploadsTwoNavItem = page.locator('.nav-group__content #nav-uploads-two')

      // Ensure both exist before continuing
      await expect(uploadsNavItem).toBeVisible()
      await expect(uploadsTwoNavItem).toBeVisible()

      // Locate all nav items with the selected state
      const activeNavItems = page.locator('.nav-group__content .nav__link--selected')

      // Expect exactly one nav item to have the indicator
      await expect(activeNavItems).toHaveCount(1)
    })

    test('settings menu — should show gear icon when settingsMenu is configured', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const gearIcon = page.locator('.nav__controls .popup#settings-menu .icon--gear')
      await expect(gearIcon).toBeVisible()
    })

    test('settings menu — should open popup when gear icon is clicked', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const gearButton = page.locator('.nav__controls .popup#settings-menu .popup-button')
      await gearButton.click()
      const popupContent = page.locator('.popup__content')
      await expect(popupContent).toBeVisible()
    })

    test('settings menu — should render custom settingsMenu components', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const gearButton = page.locator('.nav__controls .popup#settings-menu .popup-button')
      await gearButton.click()

      const popupButtons = page.locator(
        '[data-popup-id="settings-menu"] .popup-button-list__button',
      )

      // Check for the first group of buttons
      await expect(popupButtons.first()).toContainText('System Settings')
      await expect(popupButtons.nth(1)).toContainText('View Logs')

      // Check for the second group of buttons
      await expect(popupButtons.nth(2)).toContainText('Manage Users')
      await expect(popupButtons.nth(3)).toContainText('View Activity')
    })

    test('breadcrumbs — should navigate from list to dashboard', async () => {
      await page.goto(postsUrl.list)
      await page
        .locator(
          `.step-nav a[href="${formatAdminURL({ adminRoute, includeBasePath: true, path: '' })}"]`,
        )
        .click()
      expect(page.url()).toContain(postsUrl.admin)
    })

    test('breadcrumbs — should navigate from document to collection', async () => {
      const { id } = await createPost()
      await page.goto(postsUrl.edit(id))
      const collectionBreadcrumb = page.locator(
        `.step-nav a[href="${formatAdminURL({ adminRoute, includeBasePath: true, path: `/collections/${postsCollectionSlug}` })}"]`,
      )
      await expect(collectionBreadcrumb).toBeVisible()
      await expect(collectionBreadcrumb).toHaveText(slugPluralLabel)
      expect(page.url()).toContain(postsUrl.list)
    })

    test('should replace history when adding query params to the URL and not push a new entry', async () => {
      await page.goto(postsUrl.admin)
      // Wait for hydration - otherwise playwright clicks the card early and nothing happens
      await wait(1000)
      await page.locator('.collections__card-list .card__click').first().click()
      // flaky
      await page.waitForTimeout(1000)
      // wait for the search params to get injected into the URL
      const escapedAdminURL = postsUrl.admin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const pattern = new RegExp(`${escapedAdminURL}/collections/[^?]+\\?.*limit=[^&]+`)
      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).toMatch(pattern)
      await page.goBack()
      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).toMatch(postsUrl.admin)
    })
  })

  describe('hidden entities', () => {
    test('nav — should not show hidden collections and globals', async () => {
      await page.goto(postsUrl.admin)
      await expect(page.locator('#nav-hidden-collection')).toBeHidden()
      await expect(page.locator('#nav-hidden-global')).toBeHidden()
    })

    test('dashboard — should not show hidden collections and globals', async () => {
      await page.goto(postsUrl.admin)
      await expect(page.locator('#card-hidden-collection')).toBeHidden()
      await expect(page.locator('#card-hidden-global')).toBeHidden()
    })

    test('routing — should 404 on hidden collections and globals', async () => {
      await page.goto(postsUrl.collection('hidden-collection'))
      await expect(page.locator('.not-found')).toContainText('Nothing found')
      await page.goto(postsUrl.global('hidden-global'))
      await expect(page.locator('.not-found')).toContainText('Nothing found')
    })

    test('nav — should not show group: false collections and globals', async () => {
      await page.goto(notInViewUrl.admin)
      await expect(page.locator('#nav-not-in-view-collection')).toBeHidden()
      await expect(page.locator('#nav-global-not-in-view-global')).toBeHidden()
    })

    test('dashboard — should not show group: false collections and globals', async () => {
      await page.goto(notInViewUrl.admin)
      await expect(page.locator('#card-not-in-view-collection')).toBeHidden()
      await expect(page.locator('#card-not-in-view-global')).toBeHidden()
    })

    test('routing — should not 404 on group: false collections and globals', async () => {
      await page.goto(notInViewUrl.collection('not-in-view-collection'))
      await expect(page.locator('.list-header h1')).toContainText('Not In View Collections')
      await page.goto(notInViewUrl.global('not-in-view-global'))
      await expect(page.locator('.render-title')).toContainText('Not In View Global')
    })

    test('should hide Copy To Locale button when disableCopyToLocale: true', async () => {
      await page.goto(disableCopyToLocale.create)
      await page.locator('#field-title').fill(title)
      await saveDocAndAssert(page)
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await expect(page.locator('#copy-locale-data__button')).toBeHidden()
    })
  })

  describe('custom CSS', () => {
    test('should see custom css in admin UI', async () => {
      await page.goto(postsUrl.admin)
      await openNav(page)
      const navControls = page.locator('#custom-css')
      await expect(navControls).toHaveCSS('font-family', 'monospace')
    })
  })

  describe('custom providers', () => {
    test('should render custom providers', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      await expect(page.locator('.custom-provider')).toHaveCount(1)
      await expect(page.locator('.custom-provider')).toContainText('This is a custom provider.')
    })

    test(
      'should render custom provider server components with props',
      { framework: 'rsc' },
      async () => {
        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
        await expect(page.locator('.custom-provider-server')).toHaveCount(1)
        await expect(page.locator('.custom-provider-server')).toContainText(
          'This is a custom provider with payload: true',
        )
      },
    )
  })

  describe('custom root views', () => {
    const readViewSearchParams = async (): Promise<unknown> =>
      JSON.parse((await page.locator('#search-params-view-output').textContent()) ?? '{}')

    const goToSearchParamsView = async ({ query }: { query: string }) => {
      await page.goto(
        formatAdminURL({ adminRoute, path: `${searchParamsViewPath}${query}`, serverURL }),
      )
    }

    test('should pass a repeated query key to a custom view as an array', async () => {
      await goToSearchParamsView({ query: '?operation=update&operation=delete' })

      await expect
        .poll(readViewSearchParams, { timeout: POLL_TOPASS_TIMEOUT })
        .toEqual({ operation: ['update', 'delete'] })
    })

    test('should pass indexed query keys to a custom view as written', async () => {
      await goToSearchParamsView({ query: '?operation[0]=update&operation[1]=delete' })

      await expect
        .poll(readViewSearchParams, { timeout: POLL_TOPASS_TIMEOUT })
        .toEqual({ 'operation[0]': 'update', 'operation[1]': 'delete' })
    })

    test('should pass a single query value to a custom view as a string', async () => {
      await goToSearchParamsView({ query: '?operation=delete' })

      await expect
        .poll(readViewSearchParams, { timeout: POLL_TOPASS_TIMEOUT })
        .toEqual({ operation: 'delete' })
    })

    test('should pass bracketed query keys to a custom view as flat keys', async () => {
      await goToSearchParamsView({ query: '?filter[op]=update&filter[user]=x' })

      await expect
        .poll(readViewSearchParams, { timeout: POLL_TOPASS_TIMEOUT })
        .toEqual({ 'filter[op]': 'update', 'filter[user]': 'x' })
    })

    test('should render custom view', { framework: 'rsc' }, async () => {
      await page.goto(formatAdminURL({ adminRoute, path: customViewPath, serverURL }))
      await expect(page.locator('h1#custom-view-title')).toContainText(customViewTitle)
    })

    test('should render custom nested view', { framework: 'rsc' }, async () => {
      await page.goto(
        formatAdminURL({
          adminRoute,
          path: customNestedViewPath,
          serverURL,
        }),
      )
      const pageURL = page.url()
      const pathname = new URL(pageURL).pathname
      expect(pathname).toEqual(`${adminRoutes.routes.admin}${customNestedViewPath}`)
      await expect(page.locator('h1#custom-view-title')).toContainText(customNestedViewTitle)
    })

    test('should render public custom view', { framework: 'rsc' }, async () => {
      await page.goto(
        formatAdminURL({
          adminRoute,
          path: publicCustomViewPath,
          serverURL,
        }),
      )
      await expect(page.locator('h1#custom-view-title')).toContainText(customViewTitle)
    })

    test('should render protected nested custom view', async () => {
      test.slow()

      await page.goto(
        formatAdminURL({
          adminRoute,
          path: protectedCustomNestedViewPath,
          serverURL,
        }),
      )

      // wait for redirect to unauthorized page
      await page.waitForURL(`**${adminRoutes.routes.admin}/unauthorized`)
      await expect(page.locator('.unauthorized')).toBeVisible()

      await page.goto(globalURL.global(settingsGlobalSlug))

      const checkbox = page.locator('#field-canAccessProtected')

      await checkbox.check()

      await saveDocAndAssert(page)

      await page.goto(
        formatAdminURL({
          adminRoute,
          path: protectedCustomNestedViewPath,
          serverURL,
        }),
      )
      await expect(page.locator('h1#custom-view-title')).toContainText(customNestedViewTitle)
    })
  })

  describe('custom collection views', () => {
    test('should render custom collection view at custom path', async () => {
      await page.goto(
        formatAdminURL({
          adminRoute,
          path: '/collections/custom-collection-view/grid',
          serverURL,
        }),
      )
      await expect(page.locator('h1#custom-collection-view-title')).toContainText(
        'Custom Collection View',
      )
    })

    test('should render custom collection view as a client component', async () => {
      await page.goto(
        formatAdminURL({
          adminRoute,
          path: '/collections/custom-collection-view/grid-client',
          serverURL,
        }),
      )
      await expect(page.locator('h1#custom-collection-view-client-title')).toContainText(
        'Custom Collection View (Client)',
      )
      await expect(page.locator('#custom-collection-view-client-slug')).toContainText(
        'custom-collection-view',
      )
    })
  })

  describe('header actions', () => {
    test('should show admin level action in admin panel', async () => {
      await page.goto(postsUrl.admin)
      // Check if the element with the class .admin-button exists
      await expect(page.locator('.app-header .admin-button')).toHaveCount(1)
    })

    test('should show admin level action in collection list view', async () => {
      await page.goto(new AdminUrlUtil(serverURL, 'geo').list)
      await expect(page.locator('.app-header .admin-button')).toHaveCount(1)
    })

    test('should show admin level action in collection edit view', async () => {
      const { id } = await createGeo()
      await page.goto(geoUrl.edit(id))
      await expect(page.locator('.app-header .admin-button')).toHaveCount(1)
    })

    test('should show collection list view level action in collection list view', async () => {
      await page.goto(new AdminUrlUtil(serverURL, 'geo').list)
      await expect(page.locator('.app-header .collection-list-button')).toHaveCount(1)
    })

    test('should show collection edit view level action in collection edit view', async () => {
      const { id } = await createGeo()
      await page.goto(geoUrl.edit(id))
      await expect(page.locator('.app-header .collection-edit-button')).toHaveCount(1)
    })

    test('should show collection api view level action in collection api view', async () => {
      const { id } = await createGeo()
      await page.goto(`${geoUrl.edit(id)}/api`)
      await expect(page.locator('.app-header .collection-api-button')).toHaveCount(1)
    })

    test('should show global edit view level action in globals edit view', async () => {
      const globalWithPreview = new AdminUrlUtil(serverURL, globalSlug)
      await page.goto(globalWithPreview.global(globalSlug))
      await expect(page.locator('.app-header .global-edit-button')).toHaveCount(1)
    })

    test('should show global api view level action in globals api view', async () => {
      const globalWithPreview = new AdminUrlUtil(serverURL, globalSlug)
      await page.goto(`${globalWithPreview.global(globalSlug)}/api`)
      await expect(page.locator('.app-header .global-api-button')).toHaveCount(1)
    })

    test('should reset actions array when navigating from view with actions to view without actions', async () => {
      await page.goto(geoUrl.list)
      await expect(page.locator('.app-header .collection-list-button')).toHaveCount(1)
      await openNav(page)
      await page.locator(`#nav-posts`).click()
      await expect(page.locator('.app-header .collection-list-button')).toHaveCount(0)
    })
  })

  describe('custom components', () => {
    test('should render custom header', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      const header = page.locator('.custom-header')
      await expect(header).toContainText('Here is a custom header')
    })

    test('should render beforeNav component', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      await openNav(page)
      const beforeNav = page.locator('#before-nav-component')
      await expect(beforeNav).toBeVisible()
      await expect(beforeNav).toContainText('beforeNav')
    })

    test('should render afterNav component', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      await openNav(page)
      const afterNav = page.locator('#after-nav-component')
      await expect(afterNav).toBeVisible()
      await expect(afterNav).toContainText('afterNav')
    })

    test('should render beforeNav and afterNav outside nav element', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      await openNav(page)

      // Verify beforeNav is outside the nav element
      const beforeNav = page.locator('#before-nav-component')
      await expect(beforeNav).toBeVisible()
      const beforeNavInNav = page.locator('nav.nav__wrap #before-nav-component')
      await expect(beforeNavInNav).toHaveCount(0)

      // Verify afterNav is outside the nav element
      const afterNav = page.locator('#after-nav-component')
      await expect(afterNav).toBeVisible()
      const afterNavInNav = page.locator('nav.nav__wrap #after-nav-component')
      await expect(afterNavInNav).toHaveCount(0)
    })

    test('should render beforeNavLinks inside nav element', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      await openNav(page)

      // Verify beforeNavLinks is inside the nav element
      const beforeNavLinksInNav = page.locator('nav.nav__wrap #before-nav-links-component')
      await expect(beforeNavLinksInNav).toBeVisible()
      await expect(beforeNavLinksInNav).toContainText('beforeNavLinks')
    })

    test('should render afterNavLinks inside nav element', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))
      await openNav(page)

      // Verify afterNavLinks is inside the nav element
      const afterNavLinksInNav = page.locator('nav.nav__wrap #after-nav-links-component')
      await expect(afterNavLinksInNav).toBeVisible()
      await expect(afterNavLinksInNav).toContainText('afterNavLinks')
    })
  })

  describe('i18n', () => {
    test('should allow changing language', async () => {
      await page.goto(postsUrl.account)

      const field = page.locator('.payload-settings__language .react-select')

      await field.click()
      const options = page.locator('.rs__option')
      await options.locator('text=Español').click()

      await expect(page.locator('.step-nav__first')).toHaveText('Panel de Control')

      await field.click()
      await options.locator('text=English').click()
      await field.click()
      await expect(page.locator('.form-submit .btn')).toContainText('Save')
    })

    test('should allow custom translation', async () => {
      await page.goto(postsUrl.account)
      await expect(page.locator('.step-nav__first')).toHaveText('Home')
    })

    test('should allow custom translation of locale labels', async () => {
      await page.goto(postsUrl.account)

      const selectOptionClass = '.popup__content .popup-button-list__button'
      const localeListItem1 = page.locator(selectOptionClass).nth(0)

      async function checkLocaleLabels(firstLabel: string, secondLabel: string) {
        await openLocaleSelector(page)
        await expect(page.locator(selectOptionClass).first()).toContainText(firstLabel)
        await expect(page.locator(selectOptionClass).nth(1)).toContainText(secondLabel)
      }

      await checkLocaleLabels('Spanish (es)', 'English (en)')

      // Change locale to Spanish
      await expect(localeListItem1).toContainText('Spanish (es)')
      await localeListItem1.click()

      // Go to account page
      await page.goto(postsUrl.account)

      const languageField = page.locator('.payload-settings__language .react-select')
      const options = page.locator('.rs__option')

      // Change language to Spanish
      await languageField.click()
      await options.locator('text=Español').click()
      await expect(page.locator('.step-nav__first')).toHaveText('Panel de Control')

      await checkLocaleLabels('Español (es)', 'Inglés (en)')

      // Change locale and language back to English
      await languageField.click()
      await options.locator('text=English').click()
      await expect(page.locator('.step-nav__first')).toHaveText('Home')

      await openLocaleSelector(page)
      await expect(localeListItem1).toContainText('Spanish (es)')
    })
  })

  describe('CRUD', () => {
    test('should create', async () => {
      await page.goto(postsUrl.create)
      await page.locator('#field-title').fill(title)
      await page.locator('#field-description').fill(description)
      await saveDocAndAssert(page)
      await expect(page.locator('#field-title')).toHaveValue(title)
      await expect(page.locator('#field-description')).toHaveValue(description)
    })

    test('should read existing', async () => {
      const { id } = await createPost()
      await page.goto(postsUrl.edit(id))
      await expect(page.locator('#field-title')).toHaveValue(title)
      await expect(page.locator('#field-description')).toHaveValue(description)
    })

    test('should update existing', async () => {
      const { id } = await createPost()
      await page.goto(postsUrl.edit(id))
      const newTitle = 'new title'
      const newDesc = 'new description'
      await page.locator('#field-title').fill(newTitle)
      await page.locator('#field-description').fill(newDesc)
      await saveDocAndAssert(page)
      await expect(page.locator('#field-title')).toHaveValue(newTitle)
      await expect(page.locator('#field-description')).toHaveValue(newDesc)
    })

    test('should save using hotkey', async () => {
      const { id } = await createPost()
      await page.goto(postsUrl.edit(id))
      const newTitle = 'new title'
      await page.locator('#field-title').fill(newTitle)
      await saveDocHotkeyAndAssert(page)
      await expect(page.locator('#field-title')).toHaveValue(newTitle)
    })

    test('should delete existing', async () => {
      const { id, title } = await createPost()
      await page.goto(postsUrl.edit(id))
      await openDocControls(page)
      await page.locator('#action-delete').click()
      await page.locator(`[id=delete-${id}] [data-dialog-action="confirm"]`).click()
      await expect(page.locator(`text=Post "${title}" successfully deleted.`)).toBeVisible()
      expect(page.url()).toContain(postsUrl.list)
    })

    test('should save globals', async () => {
      await page.goto(postsUrl.global(globalSlug))

      await page.locator('#field-title').fill(title)
      await saveDocAndAssert(page)

      await expect(page.locator('#field-title')).toHaveValue(title)
    })

    test('should hide duplicate when disableDuplicate: true', async () => {
      await page.goto(disableDuplicateURL.create)
      await page.locator('#field-title').fill(title)
      await saveDocAndAssert(page)
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await expect(page.locator('#action-duplicate')).toBeHidden()
    })

    test('should properly close leave-without-saving modal after clicking leave-anyway button', async () => {
      const { id } = await createPost()
      await page.goto(postsUrl.edit(id))
      const title = 'title'
      await page.locator('#field-title').fill(title)
      await saveDocHotkeyAndAssert(page)
      await expect(page.locator('#field-title')).toHaveValue(title)

      const newTitle = 'new title'
      await page.locator('#field-title').fill(newTitle)

      await page.locator(`header.app-header a[href="/admin/collections/posts"]`).click()

      // Locate the modal container
      const modalContainer = page.locator('.payload__modal-container')
      await expect(modalContainer).toBeVisible()

      // Click the "Leave anyway" button
      await page.locator('#leave-without-saving .dialog__footer .btn--style-primary').click()

      // Assert that the class on the modal container changes to 'payload__modal-container--exitDone'
      await expect(modalContainer).toHaveClass(/payload__modal-container--exitDone/)
    })
  })

  test('should not open leave-without-saving modal if opening a new tab', async () => {
    const title = 'title'
    await page.goto(postsUrl.create)
    await page.locator('#field-title').fill(title)
    await expect(page.locator('#field-title')).toHaveValue(title)

    const newTitle = 'new title'
    await page.locator('#field-title').fill(newTitle)

    // Open link in a new tab by holding down the Meta or Control key
    const [newPage] = await Promise.all([
      page.context().waitForEvent('page'),
      page
        .locator(`header.app-header a[href="/admin/collections/posts"]`)
        .click({ modifiers: ['ControlOrMeta'] }),
    ])

    // Wait for navigation to complete in the new tab and ensure correct URL
    await expect(newPage.locator('.list-header')).toBeVisible()
    // using contain here, because after load the lists view will add query params like "?limit=10"
    expect(newPage.url()).toContain(postsUrl.list)

    // Locate the modal container and ensure it is not visible
    const modalContainer = page.locator('.payload__modal-container')
    await expect(modalContainer).toBeHidden()

    // Ensure the original page is the correct URL
    expect(page.url()).toBe(postsUrl.create)
  })

  describe('preferences', () => {
    test('should successfully reset prefs after clicking reset button', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: '/account', serverURL }))
      const resetPrefsButton = page.locator('.payload-settings > div > button.btn')
      await expect(resetPrefsButton).toBeVisible()
      await resetPrefsButton.click()
      const confirmModal = page.locator('dialog#confirm-reset-modal')
      await expect(confirmModal).toBeVisible()
      const confirmButton = confirmModal.locator('button.btn--style-primary')
      await expect(confirmButton).toContainText('Confirm')
      await confirmButton.click()
      const toast = page.locator('li.payload-toast-item.toast-success')
      await expect(toast).toBeVisible()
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
    overrideAccess: true,
  })
}

async function createGeo(overrides?: Partial<Geo>): Promise<Geo> {
  return payload.create({
    collection: geoCollectionSlug,
    data: {
      point: [4, -4],
      ...overrides,
    },
    overrideAccess: true,
  })
}
