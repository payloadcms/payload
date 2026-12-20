import type { BrowserContext, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { formatAdminURL } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { login } from '../__helpers/e2e/auth/login.js'
import { logout } from '../__helpers/e2e/auth/logout.js'
import { getRoutes, saveDocAndAssert } from '../__helpers/e2e/helpers.js'
import { openNav } from '../__helpers/e2e/toggleNav.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { reInitializeDB } from '../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { devUser } from '../credentials.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { BASE_PATH, slug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
process.env.NEXT_BASE_PATH = BASE_PATH

let payload: PayloadTestSDK<Config>

const { afterAll, beforeAll, beforeEach, describe } = test

describe('Auth', () => {
  let page: Page
  let context: BrowserContext
  let url: AdminUrlUtil
  let serverURL: string
  let adminRoute: string

  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
    url = new AdminUrlUtil(serverURL, slug)

    const {
      routes: { admin: adminRouteFromConfig },
    } = getRoutes({})
    adminRoute = adminRouteFromConfig

    context = await browser.newContext()
    ;({ page } = await initPage({ context, noAutoLogin: true, serverURL }))
  })

  describe('create first user', () => {
    beforeEach(async () => {
      await reInitializeDB({
        deleteOnly: true,
        serverURL,
      })

      await payload.delete({
        collection: slug,
        overrideAccess: true,
        where: {
          email: {
            exists: true,
          },
        },
      })
    })

    async function waitForVisibleAuthFields() {
      await expect(page.locator('#field-email')).toBeVisible()
      await expect(page.locator('#field-password')).toBeVisible()
      await expect(page.locator('#field-confirm-password')).toBeVisible()
    }

    test('should show setup fields and omit private field schemas at sign-in', async ({ page }) => {
      const { admin } = getRoutes({})

      await page.goto(formatAdminURL({ adminRoute, path: admin.routes.createFirstUser, serverURL }))
      await expect(
        page
          .locator('.rich-text-lexical .ContentEditable__root[data-lexical-editor="true"]')
          .first(),
      ).toBeEditable()

      await reInitializeDB({ deleteOnly: false, serverURL })
      await page.goto(url.login)

      const loginConfig = page.locator('#unauthenticated-client-config')

      await expect(loginConfig).toContainText('cookiePrefix')
      await expect(loginConfig).not.toContainText('onlyShowInClientConfigWhenAuthenticated')
    })

    test('should create first user and redirect to admin', async () => {
      const {
        admin: {
          routes: { createFirstUser: createFirstUserRoute },
        },
        routes: { admin: adminRoute },
      } = getRoutes({})

      // wait for create first user route
      await page.goto(formatAdminURL({ adminRoute, path: createFirstUserRoute, serverURL }))

      await expect(page.locator('.create-first-user')).toBeVisible()

      // Check that custom view override is visible
      await expect(page.locator('#custom-view-override')).toHaveText(
        'Custom CreateFirstUser View Override',
      )

      await waitForVisibleAuthFields()

      // forget to fill out confirm password
      await page.locator('#field-email').fill(devUser.email)
      await page.locator('#field-password').fill(devUser.password)

      await page.locator('.form-submit > button').click()
      await expect(page.locator('#field-error-confirm-password')).toHaveText(
        'This field is required.',
      )

      // make them match, but does not pass password validation
      await page.locator('#field-email').fill(devUser.email)
      await page.locator('#field-password').fill('12')
      await page.locator('#field-confirm-password').fill('12')

      await page.locator('.form-submit > button').click()
      await expect(page.locator('#field-error-password')).toHaveText(
        'This value must be longer than the minimum length of 3 characters.',
      )

      // should fill out all fields correctly
      await page.locator('#field-email').fill(devUser.email)
      await page.locator('#field-password').fill(devUser.password)
      await page.locator('#field-confirm-password').fill(devUser.password)
      await page.locator('#field-custom').fill('Hello, world!')

      await page.locator('.form-submit > button').click()

      await expect
        .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
        .not.toContain('create-first-user')
    })

    test('richText field should should not be readOnly in create first user view', async () => {
      const {
        admin: {
          routes: { createFirstUser: createFirstUserRoute },
        },
        routes: { admin: adminRoute },
      } = getRoutes({})

      // wait for create first user route
      await page.goto(formatAdminURL({ adminRoute, path: createFirstUserRoute, serverURL }))

      await expect(page.locator('.create-first-user')).toBeVisible()

      await waitForVisibleAuthFields()

      const richTextRoot = page
        .locator('.rich-text-lexical .ContentEditable__root[data-lexical-editor="true"]')
        .first()

      // ensure editor is present
      await expect(richTextRoot).toBeVisible()

      // core read-only checks
      await expect(richTextRoot).toHaveAttribute('contenteditable', 'true')
      await expect(richTextRoot).not.toHaveAttribute('aria-readonly', 'true')
    })
  })

  describe('non create first user', () => {
    beforeAll(async () => {
      await reInitializeDB({
        deleteOnly: false,
        serverURL,
      })

      await login({ page, serverURL })
    })

    describe('passwords', () => {
      beforeAll(() => {
        url = new AdminUrlUtil(serverURL, slug)
      })

      afterAll(async () => {
        // Reset the password through the API rather than the admin UI. This is cleanup, not
        // a test, and driving the UI made it depend on the shared page still being alive at
        // teardown — which fails with "Target page, context or browser has been closed".
        const { docs } = await payload.find({
          collection: slug,
          limit: 1,
          overrideAccess: true,
          where: { email: { equals: devUser.email } },
        })

        await payload.update({
          id: docs[0]!.id,
          collection: slug,
          data: { password: devUser.password },
          overrideAccess: true,
        })
      })

      // In dev, RSC payloads can include the full client config for debugging, even when we're not intentionally sending it to the client.
      // For example, arguments passed between server components can show up in the page source with field schemas included.
      // We need a prod server to reliably check the page source, which is why those assertions are gated behind prod.
      test('should protect field schemas behind authentication', async () => {
        await logout(page, serverURL)

        // Inspect the page source (before authentication)
        const loginPageRes = await page.goto(
          formatAdminURL({ adminRoute, path: '/login', serverURL }),
        )

        if (process.env.PAYLOAD_TEST_PROD === 'true') {
          const loginPageSource = await loginPageRes?.text()
          expect(loginPageSource).not.toContain('onlyShowInClientConfigWhenAuthenticated')
        }

        // Inspect the client config (before authentication)
        await expect(page.locator('#unauthenticated-client-config')).toBeAttached()

        await expect(
          page.locator('#unauthenticated-client-config', {
            hasText: 'onlyShowInClientConfigWhenAuthenticated',
          }),
        ).toHaveCount(0)

        await login({ page, serverURL })

        await page.goto(formatAdminURL({ adminRoute, path: '', serverURL }))

        // Inspect the client config (after authentication)
        await expect(page.locator('#authenticated-client-config')).toBeAttached()

        await expect(
          page.locator('#authenticated-client-config', {
            hasText: 'onlyShowInClientConfigWhenAuthenticated',
          }),
        ).toHaveCount(1)

        // Inspect the page source (after authentication)
        const dashboardPageRes = await page.goto(
          formatAdminURL({ adminRoute, path: '', serverURL }),
        )

        if (process.env.PAYLOAD_TEST_PROD === 'true') {
          const dashboardPageSource = await dashboardPageRes?.text()
          expect(dashboardPageSource).toContain('onlyShowInClientConfigWhenAuthenticated')
        }
      })

      test('should not remount the admin page after client-side login', async () => {
        await logout(page, serverURL)

        const adminURL = formatAdminURL({ adminRoute, path: '', serverURL })
        const loginURL = formatAdminURL({
          adminRoute,
          path: '/login',
          serverURL,
        })

        await page.goto(loginURL)
        await expect(page.locator('#field-email')).toBeVisible()

        await page.evaluate(() => {
          document.body.dataset.templateRemounted = 'false'
          const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
              for (const node of mutation.removedNodes) {
                if (
                  node instanceof Element &&
                  (node.matches('.template-default') ||
                    node.matches('.dashboard') ||
                    node.querySelector('.dashboard'))
                ) {
                  document.body.dataset.templateRemounted = 'true'
                }
              }
            }
          })
          observer.observe(document.body, { childList: true, subtree: true })
        })

        await page.fill('#field-email', devUser.email)
        await page.fill('#field-password', devUser.password)
        await page.click('[type=submit]')
        await page.waitForURL(adminURL)

        await expect(page.locator('.dashboard')).toBeVisible()
        await expect(page.locator('#authenticated-client-config')).toBeAttached()

        await expect(page.locator('body')).toHaveAttribute('data-template-remounted', 'false')
      })

      test('should allow change password', async () => {
        await page.goto(url.account)
        const emailBeforeSave = await page.locator('#field-email').inputValue()
        await expect(page.locator('#force-unlock')).toBeVisible()

        const changePasswordButton = page.getByRole('button', { name: /^change password$/i })

        await changePasswordButton.focus()
        await expect(changePasswordButton).toBeFocused()
        await changePasswordButton.press('Enter')
        await page.locator('#field-password').fill('password')

        await expect(page.locator('#change-password')).toBeHidden()

        await expect(page.locator('#cancel-change-password')).toBeVisible()
        // should fail to save without confirm password
        await page.locator('#action-save').click()
        await expect(page.locator('#field-error-confirm-password')).toHaveText(
          'This field is required.',
        )

        // should fail to save with incorrect confirm password
        await page.locator('#field-confirm-password').fill('wrong password')
        await page.locator('#action-save').click()
        await expect(page.locator('#field-error-confirm-password')).toHaveText(
          'Passwords do not match.',
        )

        // should succeed with matching confirm password
        await page.locator('#field-confirm-password').fill('password')
        await saveDocAndAssert(page, '#action-save')

        // should still have the same email
        await expect(page.locator('#field-email')).toHaveValue(emailBeforeSave)
      })

      test('should prevent new user creation without confirm password', async () => {
        await page.goto(url.list)
        await page.goto(url.create)

        await page.locator('#field-email').click()

        await page.locator('#field-email').fill('dev2@payloadcms.com')
        await page.locator('#field-password').fill('password')
        // should fail to save without confirm password
        await page.locator('#action-save').click({ delay: 100 })
        await expect(page.locator('#field-error-confirm-password')).toHaveText(
          'This field is required.',
        )

        // should succeed with matching confirm password
        await page.locator('#field-confirm-password').fill('password')
        await saveDocAndAssert(page, '#action-save')
      })
    })

    describe('authenticated users', () => {
      beforeAll(async () => {
        url = new AdminUrlUtil(serverURL, slug)

        // Password cleanup invalidates the session used by the previous tests.
        await login({ page, serverURL })
      })

      test('should have up-to-date user in `useAuth` hook', async () => {
        await page.goto(url.account)
        await expect(page.locator('#users-api-result')).toHaveText('Hello, world!')
        await expect(page.locator('#use-auth-result')).toHaveText('Hello, world!')
        const field = page.locator('#field-custom')
        await field.fill('Goodbye, world!')
        await saveDocAndAssert(page)
        await expect(page.locator('#users-api-result')).toHaveText('Goodbye, world!')
        await expect(page.locator('#use-auth-result')).toHaveText('Goodbye, world!')
      })

      test('should keep token populated in `useAuth` after refreshing the cookie', async () => {
        await page.goto(url.account)
        const token = page.locator('#use-auth-token')
        const refreshCount = page.locator('#refresh-count')

        await expect(token).toHaveText(/.+/)
        await expect(refreshCount).toHaveText('0')

        await page.locator('#refresh-auth-cookie').click()

        await expect(refreshCount).toHaveText('1')

        await expect(token).toHaveText(/.+/)
      })

      // Need to test unlocking documents on logout here as this test suite does not auto login users
      test('should unlock document on logout after editing without saving', async () => {
        await page.goto(url.list)

        await page.locator('.table .row-1 .cell-custom a').click()
        await page.waitForURL(/\/admin\/collections\/users\/[a-zA-Z0-9]+/)

        const textInput = page.locator('#field-namedSaveToJWT')
        await expect(textInput).toBeVisible()

        const countLockedDocs = async () => {
          const lockedDocs = await payload.find({
            collection: 'payload-locked-documents',
            limit: 1,
            overrideAccess: true,
            pagination: false,
          })

          return lockedDocs.docs.length
        }

        await textInput.fill('some text')

        await expect.poll(countLockedDocs, { timeout: POLL_TOPASS_TIMEOUT }).toBe(1)

        await openNav(page)
        await page.locator('.user-menu__trigger').click()
        await page.locator('a[href$="/logout"]').click()

        // Locate the modal container
        const modalContainer = page.locator('.payload__modal-container')
        await expect(modalContainer).toBeVisible()

        // Click the "Leave anyway" button
        await page.locator('#leave-without-saving .dialog__footer .btn--style-primary').click()

        await expect(page.locator('.login')).toBeVisible()

        await expect.poll(countLockedDocs, { timeout: POLL_TOPASS_TIMEOUT }).toBe(0)

        // added so tests after this do not need to re-login
        await login({ page, serverURL })
      })
    })

    describe('api-keys-with-field-read-access', () => {
      beforeAll(() => {
        url = new AdminUrlUtil(serverURL, 'api-keys-with-field-read-access')
      })

      test('should hide API key controls when create access is denied', async () => {
        await page.goto(url.create)

        await expect(page.locator('.auth-fields')).toBeHidden()

        await saveDocAndAssert(page)
      })

      test('ensure `?redirect=` param is injected into the URL and handled properly after login', async () => {
        const users = await payload.find({
          collection: slug,
          limit: 1,
          overrideAccess: true,
        })

        const userDocumentRoute = formatAdminURL({
          adminRoute,
          path: `/collections/users/${users?.docs?.[0]?.id}`,
          serverURL,
        })

        await logout(page, serverURL)

        // This will send the user back to the login page with a `?redirect=` param
        await page.goto(userDocumentRoute)

        await expect
          .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
          .toContain('/admin/login?redirect=')

        // Important: do not use the login helper here, as this may clear the redirect param
        await expect(page.locator('#field-email')).toBeVisible()
        await expect(page.locator('#field-password')).toBeVisible()

        await page.locator('.form-submit > button').click()

        // Expect to be redirected to the correct page
        await expect
          .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
          .toBe(userDocumentRoute)

        // Previously, this would crash the page with a "Cannot read properties of undefined (reading 'match')" error
        await expect(page.locator('#field-roles')).toBeVisible()

        // Now do this again, only with a page that is not in the user's collection
        const notInUserCollection = await payload.create({
          collection: 'relationsCollection',
          data: {},
          overrideAccess: true,
        })

        await logout(page, serverURL)

        const notInUserCollectionURL = formatAdminURL({
          adminRoute,
          path: `/collections/relationsCollection/${notInUserCollection.id}`,
          serverURL,
        })
        await page.goto(notInUserCollectionURL)

        await expect
          .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
          .toContain('/admin/login?redirect=')

        // Important: do not use the login helper here, as this may clear the redirect param
        await expect(page.locator('#field-email')).toBeVisible()
        await expect(page.locator('#field-password')).toBeVisible()

        await page.locator('.form-submit > button').click()

        // Expect to be redirected to the correct page
        await expect
          .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
          .toBe(notInUserCollectionURL)

        // Previously, this would crash the page with a "Cannot read properties of null (reading 'fields')" error
        await expect(page.locator('#field-rel')).toBeVisible()
      })
    })
  })

  describe('server functions', () => {
    const serverFunctionsPath = '/server-functions'

    beforeEach(async () => {
      await reInitializeDB({
        deleteOnly: false,
        serverURL,
      })

      await page.context().clearCookies()
    })

    test('should log user in from login server function', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: serverFunctionsPath, serverURL }))

      await expect(page.getByRole('heading', { name: 'Auth server functions' })).toBeVisible()
      await expect(page.locator('#field-serverFunctionEmail')).toBeVisible()
      await expect(page.locator('#field-serverFunctionPassword')).toBeVisible()
      await expect(page.getByText('Custom Refresh', { exact: true })).toBeHidden()
      await expect(page.getByText('Custom Logout', { exact: true })).toBeHidden()

      await page.fill('#field-serverFunctionEmail', devUser.email)
      await page.fill('#field-serverFunctionPassword', devUser.password)
      await page.getByText('Custom Login', { exact: true }).click()

      await expect.poll(() => page.url()).toBe(formatAdminURL({ adminRoute, path: '', serverURL }))
      await expect
        .poll(async () => {
          return (await page.context().cookies()).some((cookie) => cookie.name === 'payload-token')
        })
        .toBe(true)

      await page.goto(formatAdminURL({ adminRoute, path: '/account', serverURL }))

      await expect(page.locator('#field-email')).toHaveValue(devUser.email)
    })

    test('should display errors from login server function', async () => {
      await page.goto(formatAdminURL({ adminRoute, path: serverFunctionsPath, serverURL }))

      await page.fill('#field-serverFunctionEmail', devUser.email)
      await page.fill('#field-serverFunctionPassword', 'invalid-password')
      await page.getByText('Custom Login', { exact: true }).click()

      await expect(
        page.getByRole('alert').filter({ has: page.locator('.banner--type-danger') }),
      ).toBeVisible()
      await expect(page).toHaveURL(
        formatAdminURL({ adminRoute, path: serverFunctionsPath, serverURL }),
      )
      await expect
        .poll(async () => {
          return (await page.context().cookies()).some((cookie) => cookie.name === 'payload-token')
        })
        .toBe(false)
    })

    test('should refresh user from refresh server function', async () => {
      await login({ page, serverURL })
      await page.goto(formatAdminURL({ adminRoute, path: serverFunctionsPath, serverURL }))

      await expect(page.getByRole('heading', { name: 'Auth server functions' })).toBeVisible()
      await expect(page.locator('#field-serverFunctionEmail')).toBeHidden()
      await expect(page.getByText('Custom Refresh', { exact: true })).toBeVisible()
      await expect(page.getByText('Custom Logout', { exact: true })).toBeVisible()
      const initialCookie = (await page.context().cookies()).find(
        (cookie) => cookie.name === 'payload-token',
      )

      expect(initialCookie).toBeDefined()
      await page.getByText('Custom Refresh', { exact: true }).click()

      await expect(page.getByRole('status').filter({ hasText: 'Token refreshed' })).toBeVisible()
      await expect
        .poll(async () => {
          const refreshedCookie = (await page.context().cookies()).find(
            (cookie) => cookie.name === 'payload-token',
          )

          return refreshedCookie?.expires
        })
        .not.toBe(initialCookie?.expires)
    })

    test('should log user out from logout server function', async () => {
      await login({ page, serverURL })
      await page.goto(formatAdminURL({ adminRoute, path: serverFunctionsPath, serverURL }))

      await expect(page.getByRole('heading', { name: 'Auth server functions' })).toBeVisible()
      await page.getByText('Custom Logout', { exact: true }).click()

      await expect
        .poll(() => page.url())
        .toBe(formatAdminURL({ adminRoute, path: '/login', serverURL }))
      await expect(page.locator('#field-email')).toBeVisible()
      await expect(page.locator('#field-password')).toBeVisible()
    })
  })

  describe('autoRefresh', () => {
    beforeAll(async () => {
      await reInitializeDB({
        deleteOnly: false,
        serverURL,
      })

      await ensureCompilationIsDone({ noAutoLogin: true, page, serverURL })

      url = new AdminUrlUtil(serverURL, slug)

      // Install clock before login so token expiration and clock are in sync
      await page.clock.install({ time: Date.now() })

      await login({ page, serverURL })
    })

    test('should automatically refresh token without showing modal', async () => {
      await expect(page.locator('.nav')).toBeVisible()

      // Fast forward time to just past the reminder timeout
      await page.clock.fastForward(7141000) // 1 hour 59 minutes + 1 second

      // Resume clock so timers can execute
      await page.clock.resume()

      await expect(page.locator('.alert-modal')).toBeHidden()

      await expect(page.locator('.nav')).toBeVisible()
    })
  })
})
