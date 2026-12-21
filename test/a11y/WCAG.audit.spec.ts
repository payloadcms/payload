import type { Cookie, Locator, Page, Route } from '@playwright/test'

import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { formatAdminURL, instructionsCollectionSlug } from 'payload/shared'

import type { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'

import { openListColumns } from '../__helpers/e2e/columns/openListColumns.js'
import { addBlock } from '../__helpers/e2e/fields/blocks/index.js'
import { addListFilter } from '../__helpers/e2e/filters/index.js'
import { addGroupBy, clearGroupBy, openGroupBy } from '../__helpers/e2e/groupBy/index.js'
import { waitForFormReady, waitForLexicalReady } from '../__helpers/e2e/helpers.js'
import { toggleLivePreview } from '../__helpers/e2e/live-preview/toggleLivePreview.js'
import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { getSelectMenu, selectInput } from '../__helpers/e2e/selectInput.js'
import { openNav } from '../__helpers/e2e/toggleNav.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { devUser } from '../credentials.js'
import { seededAPIKey } from './constants.js'
import {
  addCollectionQueryWidget,
  addTextBlock,
  cleanupModalMedia,
  cleanupWorkflowUsers,
  createMediaFixture,
  disableWorkflowAutoLogin,
  expectEnhancedDividerContrast,
  expectFocusInside,
  expectOptionsToHaveAccessibleNames,
  expectPaintContrast,
  expectPaintedFocus,
  expectPersistedWorkflowPost,
  expectTextContrast,
  expectToastLiveRegion,
  getFocusIndicatorStyle,
  getTextContrastRatios,
  getTopWithinEditor,
  gotoCreatePost,
  gotoFirstPost,
  gotoPostsList,
  hasRenderedFocusIndicator,
  inContrastThemes,
  insertTextBlockWithKeyboard,
  openAccessibilityTestPage,
  openAPIKeyDialog,
  openBlockDatePicker,
  openBulkEditFieldSelect,
  openBulkUploadDialog,
  openCopyToLocaleDrawer,
  openDashboardEditor,
  openDragReorderField,
  openDrawerFilters,
  openEditImageDialog,
  openFirstBlockActions,
  openFolderCreationLocation,
  openGlobalAPI,
  openLivePreview,
  openLLMInstructions,
  openLocaleOptions,
  openNavigation,
  openNavigationFolders,
  openPopupWithKeyboard,
  openPostsFilter,
  openRelationshipCreationDrawer,
  openRichTextRelationshipDrawer,
  openRichTextUploadDrawer,
  openTableColumns,
  openTableVersionHistory,
  openVersionComparison,
  openVersionsList,
  openWidgetDrawer,
  prepareSignInPage,
  prepareWorkflowPage,
  readBorderStyles,
  tabToWorkflowControl,
  waitForFocusRestoration,
  waitForKeyboardDragActivation,
  withWorkflowPost,
  withWorkflowPosts,
} from './helpers.js'

const openNavigationForUserMenu = async ({ page }: { page: Page }): Promise<void> => {
  await openNavigation({ page })
  await expect(page.locator('.user-menu__trigger')).toBeVisible()
}

test.describe('WCAG 2.2 Level AA', () => {
  let page: Page
  let postsURL: AdminUrlUtil
  let serverURL: string
  let preferenceCookies: Cookie[] = []
  const preferenceCookieNames = /^(payload-theme|payload-high-contrast-mode)$/
  const dashboardCleanup: Array<() => Promise<void>> = []

  test.beforeAll(async ({ browser }, testInfo) => {
    ;({ page, postsURL, serverURL } = await openAccessibilityTestPage({
      browser,
      testInfo,
    }))
  })

  test.beforeEach(async () => {
    preferenceCookies = (await page.context().cookies()).filter(({ name }) =>
      preferenceCookieNames.test(name),
    )
  })

  test.afterEach(async () => {
    try {
      const restore = dashboardCleanup.splice(0).reverse()

      for (const cleanup of restore) {
        await cleanup()
      }
      await cleanupModalMedia({ page })
      await cleanupWorkflowUsers({ serverURL })
    } finally {
      await page.context().clearCookies({ name: preferenceCookieNames })
      await page.context().addCookies(preferenceCookies)
      await cleanupWorkflowUsers({ serverURL })
    }
  })

  test.afterAll(async () => {
    await page.context().close()
  })

  test.describe('1.1.1 Non-text Content (A)', () => {
    test(
      'should expose the default login logo as an image named Payload',
      { tag: ['@sign-in', '@auth'] },
      async ({ browser }) => {
        // PYLD-3609: expose the static logo without adding a keyboard Tab stop.
        const loginPage = await browser.newPage({
          extraHTTPHeaders: { DisableAutologin: 'true' },
        })

        try {
          await loginPage.goto(formatAdminURL({ adminRoute: '/admin', path: '/login', serverURL }))
          const logo = loginPage.getByRole('img', { name: 'Payload', exact: true })

          await expect(logo).toBeVisible()
          expect(await logo.evaluate((element) => element.tabIndex)).toBe(-1)
        } finally {
          await loginPage.close()
        }
      },
    )
  })

  test.describe('1.3.1 Info and Relationships (A)', () => {
    test('should expose a translated deletion cue beside removed version text', async () => {
      // PYLD-3722: deletion meaning must be available without seeing strikethrough styling.
      await openVersionComparison({ page, postsURL, serverURL, versionIndex: 0 })
      const removed = page.locator('.text-diff [data-match-type="delete"]').first()

      await expect(removed).toBeVisible()
      await expect(removed).toHaveCSS('text-decoration-line', 'line-through')
      await expect(removed.locator('.sr-only')).toHaveText([
        ' Deleted text: ',
        '. End deleted text. ',
      ])
      const snapshot = await removed.ariaSnapshot()

      expect(snapshot).toContain('Deleted text:')
      expect(snapshot).toContain('End deleted text.')
      const deletedText = await removed.evaluate((element) =>
        Array.from(element.childNodes)
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent)
          .join(''),
      )

      expect(deletedText.trim()).not.toBe('')
    })

    test('should keep sort commands out of version data-cell names', async () => {
      // PYLD-3596: version-table names; exact NVDA speech remains a manual check.
      await openTableVersionHistory({ kind: 'collection', page, postsURL, serverURL })
      const cells = page.locator('main.versions tbody td')

      expect(await cells.count()).toBeGreaterThan(0)
      for (const cell of await cells.all()) {
        await expect(cell).not.toHaveAccessibleName(
          /ascending.*descending|descending.*ascending|sort by|\{\{label\}\}/i,
        )
      }
    })

    test('should preserve comparison file-card wrappers at mobile and desktop widths', async () => {
      const viewport = page.viewportSize()!
      try {
        await page.goto(`${postsURL.admin}/status-messages`)
        const comparison = page.locator('.version-file-comparison')
        const sides = comparison.locator('.field-diff-content > [role="group"]')
        await expect(sides).toHaveCount(2)
        for (const width of [390, 1024]) {
          await page.setViewportSize({ width, height: 844 })
          for (const side of await sides.all()) {
            await expect(side).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
            await expect(side).toHaveCSS('min-height', 'auto')
            await expect(side).toHaveCSS('overflow', 'visible')
            await expect(side).toHaveCSS('padding-top', '0px')
          }
          await expect(sides.first()).toHaveCSS('padding-inline-end', width < 768 ? '0px' : '12px')
          await expect(sides.last()).toHaveCSS('padding-inline-start', width < 768 ? '0px' : '12px')
          await expect(sides.first()).toHaveAccessibleName('Comparing against')
          await expect(sides.last()).toHaveAccessibleName('Currently viewing')
        }
      } finally {
        await page.setViewportSize(viewport)
      }
    })

    test('should preserve custom sort-header names without abbreviating them to field keys', async () => {
      await page.goto(`${postsURL.admin}/status-messages`)
      const table = page.getByRole('table', { name: 'Sort header regressions' })
      const custom = table.getByRole('columnheader', { name: 'Invoice total', exact: true })
      await expect(custom).toBeVisible()
      await expect(custom).not.toHaveAttribute('abbr')
      await expect(custom).toHaveAttribute('aria-labelledby', /.+/)
      await expect(
        table.getByRole('columnheader', { name: 'Plain label', exact: true }),
      ).toHaveAttribute('abbr', 'Plain label')
    })

    test('should associate duplicate locale checkboxes with their visible labels', async () => {
      // PYLD-3671: native association and operation; one VoiceOver browse stop needs manual verification.
      await gotoFirstPost({ page, postsURL, serverURL })
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await page.getByRole('menuitem', { name: /duplicate selected locales/i }).click()
      const drawer = page.locator('.select-locales-drawer')

      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('checkbox')).toHaveCount(4)
      for (const name of ['English', 'Spanish', 'French']) {
        const checkbox = drawer.getByRole('checkbox', { name, exact: true })
        const id = await checkbox.getAttribute('id')

        expect(id).toBeTruthy()
        expect(
          await checkbox.evaluate((input: HTMLInputElement) =>
            Array.from(input.labels || []).map((label) => label.textContent?.trim()),
          ),
        ).toEqual([name])
        await expect(page.locator(`[id="${id}"]`)).toHaveCount(1)
        await drawer.locator(`label[for="${id}"]`).click()
        await expect(checkbox).toBeChecked()
        await checkbox.focus()
        await checkbox.press('Space')
        await expect(checkbox).not.toBeChecked()
      }
    })

    test('should name the live preview frame by its purpose', async () => {
      // pyld-3807
      await openLivePreview({ page, postsURL, serverURL })
      await expect(page.locator('#live-preview-iframe')).toHaveAttribute('title', 'Live Preview')
      await toggleLivePreview(page, { targetState: 'off' })
    })

    test('should associate version values with their field and comparison side', async () => {
      // pyld-3717
      await openVersionComparison({ page, postsURL, serverURL })
      const field = page
        .locator('.text-diff')
        .filter({ has: page.locator('.field-diff-label', { hasText: /Title/ }) })
        .first()

      await expect(field).toHaveRole('group')
      await expect(field).toHaveAccessibleName(/Title/)
      await expect(
        field.getByRole('group', { name: 'Comparing against', exact: true }),
      ).toContainText(/Example post/)
      await expect(field.getByRole('group', { name: 'Version', exact: true })).toContainText(
        /Example post/,
      )
    })

    test('should associate relationship pill removal with each selected document', async () => {
      // pyld-3654
      const response = await page.request.get(
        formatAdminURL({ apiRoute: '/api', path: '/posts?limit=2', serverURL }),
      )
      const { docs } = await response.json()
      const titles = docs.map((doc: { title: string }) => doc.title)

      await gotoCreatePost({ page, postsURL })
      const field = page.locator('#field-relatedPosts')
      await selectInput({
        multiSelect: true,
        options: titles,
        page,
        selectLocator: field,
        selectType: 'relationship',
      })
      for (const title of titles) {
        const remove = field.getByRole('button', { name: `Remove ${title}`, exact: true })

        await expect(remove).toBeVisible()
        await remove.press('Enter')
        await expect(remove).toHaveCount(0)
      }
    })

    test('should identify the folder location and its selected value when creating a folder', async () => {
      // pyld-3649
      await openFolderCreationLocation({ page, serverURL })
      await page.keyboard.press('Escape')
      const location = page.locator('.drawer__content button.hierarchy-button')

      await expect(location).toHaveAccessibleName(/^Folder location: None$/)
      await location.press('Enter')
      const modal = page.locator('.hierarchy-modal')

      await modal
        .locator('.hierarchy-column-item')
        .filter({ hasText: /^Accessibility folder$/ })
        .getByRole('checkbox')
        .click()
      await modal.getByRole('button', { name: 'Confirm', exact: true }).click()
      await expect(location).toHaveAccessibleName('Folder location: Accessibility folder')
      await expect(location).toHaveAttribute('aria-haspopup', 'menu')
      await location.press('Enter')
      await expect(page.getByRole('menuitem', { name: 'Move to...', exact: true })).toBeVisible()
      await expect(
        page.getByRole('menuitem', { name: 'Remove from Folder', exact: true }),
      ).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(location).toBeFocused()
    })

    test('should group the Featured Image controls under their field label in the creation panel', async () => {
      // pyld-3651
      const drawer = await openRelationshipCreationDrawer({ page, postsURL })
      const field = drawer.getByRole('group', { name: 'Featured Image', exact: true })

      await expect(field).toBeVisible()
      await expect(field.getByRole('button', { name: /existing/i })).toBeVisible()
      await expect(field.getByRole('button', { name: 'Create New', exact: true })).toBeVisible()
      const label = field.locator('.field-label')
      const referenceLabel = drawer.locator('label.field-label').first()

      for (const property of ['font-weight', 'letter-spacing', 'color', 'display']) {
        await expect(label).toHaveCSS(
          property,
          await referenceLabel.evaluate(
            (element, property) => getComputedStyle(element).getPropertyValue(property),
            property,
          ),
        )
      }
    })

    for (const { name, path, title } of [
      { name: 'dashboard', path: '', title: /^Welcome, / },
      { name: 'collection list', path: '/collections/posts', title: 'Posts' },
      { name: 'collection creation', path: '/collections/posts/create', title: 'Untitled' },
      { name: 'global edit', path: '/globals/menu', title: 'Menu' },
    ]) {
      test(`should expose the ${name} main page title as a level-one heading`, async () => {
        // PYLD-3640
        await page.goto(formatAdminURL({ adminRoute: '/admin', path, serverURL }))
        if (path.endsWith('/create') || path.startsWith('/globals/')) {
          await waitForFormReady(page)
        }

        await expect(
          page.getByRole('heading', { name: title, exact: true, level: 1 }),
        ).toBeVisible()
      })
    }

    test('should expose the existing document main page title as a level-one heading', async () => {
      // Additional coverage for PYLD-3640.
      await gotoFirstPost({ page, postsURL, serverURL })

      await expect(
        page.getByRole('heading', {
          name: 'Example post one, third version',
          exact: true,
          level: 1,
        }),
      ).toBeVisible()
    })

    test('should expose the empty search result title as a heading in a versioned field collection', async () => {
      // PYLD-3691, PYLD-3706
      await gotoPostsList({ page, postsURL })
      await expect(page.locator('tbody tr').first()).toBeVisible()
      await page.locator('#search-filter-input').fill('heading-label-no-matching-post')
      const title = page.locator('.no-results__title')

      await expect(title).toHaveText('No Results.')
      await expect(page.locator('tbody tr')).toHaveCount(0)
      await expect(title).toHaveRole('heading')
      await expect(title).toHaveAccessibleName('No Results.')
    })

    test('should expose one banner or distinguish repeated banners on the field collection', async () => {
      // PYLD-3698
      await gotoPostsList({ page, postsURL })
      await openNavigation({ page })
      await expect(page.locator('.app-header')).toBeVisible()
      const banners = page.getByRole('banner')
      const count = await banners.count()

      expect(count).toBeGreaterThan(0)
      if (count > 1) {
        const names: string[] = []

        for (const banner of await banners.all()) {
          await expect(banner).toHaveAccessibleName(/\S/)
          const snapshot = await banner.ariaSnapshot()
          const name = snapshot.match(/^- banner "(.+?)"(?::|$)/m)?.[1]

          expect(name).toBeTruthy()
          names.push(name!)
        }
        expect(new Set(names).size).toBe(count)
      }
    })

    test('should expose SEO preview metadata without actionable links or a page heading', async () => {
      // PYLD-3832
      await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/globals/menu', serverURL }))
      await waitForFormReady(page)
      await page.locator('#field-meta').scrollIntoViewIfNeeded()
      await page.locator('#field-meta__title').fill('Accessibility search preview title')
      await page
        .locator('#field-meta__description')
        .fill('Accessibility search preview description')
      const preview = page
        .locator('p')
        .filter({ hasText: /^Accessibility search preview description$/ })
        .locator('..')

      await expect(preview).toHaveCount(1)
      await expect(
        preview.getByText('https://example.com/accessibility-post', { exact: true }),
      ).toBeVisible()
      await expect(
        preview.getByText('Accessibility search preview title', { exact: true }),
      ).toBeVisible()
      await expect(
        preview.getByText('Accessibility search preview description', { exact: true }),
      ).toBeVisible()
      await expect.soft(preview.getByRole('link')).toHaveCount(0)
      await expect
        .soft(
          preview.getByRole('heading', { name: 'Accessibility search preview title', exact: true }),
        )
        .toHaveCount(0)
    })

    for (const kind of ['Array', 'Blocks'] as const) {
      test(`should identify the ${kind} row on its drag control`, async ({
        browser: _browser,
      }, testInfo) => {
        // Additional coverage for PYLD-3628
        const { firstRowLabel, handle } = await openDragReorderField({ kind, page, postsURL })

        await expect(handle).toHaveAccessibleName(new RegExp(firstRowLabel, 'i'))
        const scan = await runAxeScan({
          include: [
            kind === 'Array'
              ? '#field-items .collapsible__drag'
              : '#field-layout .collapsible__drag',
          ],
          page,
          testInfo,
        })

        expect(scan.violations).toEqual([])
      })

      test(`should describe pickup movement drop and cancellation for ${kind} dragging`, async () => {
        // Additional coverage for PYLD-3627
        const { handle } = await openDragReorderField({ kind, page, postsURL })

        await expect.soft(handle).toHaveAccessibleDescription(/space|enter/i)
        await expect.soft(handle).toHaveAccessibleDescription(/arrow/i)
        await expect.soft(handle).toHaveAccessibleDescription(/voiceover.*command.*arrow/i)
        await expect.soft(handle).toHaveAccessibleDescription(/drop/i)
        await expect(handle).toHaveAccessibleDescription(/escape|cancel/i)
      })
    }
    test(
      'should expose named required sign-in fields without relying on placeholders',
      { tag: ['@a11y-workflow', '@sign-in', '@auth'] },
      async ({ page: signInPage }) => {
        await prepareSignInPage({ page: signInPage, serverURL })
        const email = signInPage.getByLabel('Email')
        const password = signInPage.getByLabel('Password', { exact: true })

        await expect(email).toBeVisible()
        await expect(email).toHaveAccessibleName('Email')
        await expect(email).toHaveAttribute('type', 'email')
        await expect(email).toHaveAttribute('autocomplete', 'email')
        await expectRequiredState({ input: email })
        await expect(password).toBeVisible()
        await expect(password).toHaveAttribute('type', 'password')
        await expectRequiredState({ input: password })
        await expect(signInPage.getByRole('button', { name: 'Login', exact: true })).toBeEnabled()
      },
    )

    test(
      'should name field collection breadcrumb navigation',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3728
        await gotoPostsList({ page, postsURL })
        const breadcrumb = page.locator('nav.step-nav')

        await expect(breadcrumb).toHaveAccessibleName(/breadcrumb/i)
        await gotoCreatePost({ page, postsURL })
        await expect(breadcrumb).toHaveAccessibleName(/breadcrumb/i)
        await expect(breadcrumb.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible()
      },
    )

    test(
      'should name versioned collection breadcrumb navigation',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3729
        await openVersionsList({ page, postsURL, serverURL })
        const breadcrumb = page.locator('nav.step-nav')
        const viewport = page.viewportSize()!

        try {
          await expect(breadcrumb).toHaveAccessibleName(/breadcrumb/i)
          await page.setViewportSize({ height: 800, width: 400 })
          await expect(breadcrumb.getByRole('button', { name: 'More options' })).toBeVisible()
          await expect(breadcrumb).toHaveAccessibleName(/breadcrumb/i)
        } finally {
          await page.setViewportSize(viewport)
        }
      },
    )

    test(
      'should expose the field collection current breadcrumb page',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3702
        await gotoPostsList({ page, postsURL })
        const breadcrumb = page.locator('nav.step-nav')
        const currentPage = breadcrumb.locator('[aria-current="page"]')

        await expect(currentPage).toHaveCount(1)
        await expect(currentPage).toHaveText('Posts')
        await gotoCreatePost({ page, postsURL })
        await expect(currentPage).toHaveCount(1)
        await expect(currentPage).toHaveText('Create New')
        await expect(
          breadcrumb.getByRole('link', { name: 'Posts', exact: true }),
        ).not.toHaveAttribute('aria-current', 'page')

        await page.goto(
          formatAdminURL({
            adminRoute: '/admin',
            path: '/collections/payload-folders?view=hierarchy',
            serverURL,
          }),
        )
        const hierarchy = page.locator('.hierarchy-list')

        await expect(hierarchy).toBeVisible()
        await expect(currentPage).toHaveCount(1)
        for (const name of ['Accessibility folder', 'Accessibility child folder']) {
          const link = hierarchy.getByRole('link', { name, exact: true })

          await expect(link).toHaveAttribute('href')
          const { search } = new URL((await link.getAttribute('href'))!, serverURL)

          await page.goto(
            formatAdminURL({
              adminRoute: '/admin',
              path: `/collections/payload-folders${search}`,
              serverURL,
            }),
          )
          await expect(hierarchy.getByRole('heading', { name, exact: true })).toBeVisible()
          await expect(currentPage).toHaveCount(1)
          await expect(currentPage).toHaveText(name)
        }
        await expect(
          breadcrumb.getByRole('link', { name: 'Accessibility folder', exact: true }),
        ).toBeVisible()
        await expect(currentPage).toHaveCount(1)
        await expect(currentPage).toHaveText('Accessibility child folder')
      },
    )

    test(
      'should expose the versioned collection current breadcrumb page',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3703
        await openVersionsList({ page, postsURL, serverURL })
        const breadcrumb = page.locator('nav.step-nav')
        const currentPage = breadcrumb.locator('[aria-current="page"]')
        const viewport = page.viewportSize()!

        try {
          await expect(currentPage).toHaveCount(1)
          await expect(currentPage).toHaveText('Versions')
          await page.setViewportSize({ height: 800, width: 400 })
          const moreOptions = breadcrumb.getByRole('button', { name: 'More options' })

          await expect(moreOptions).toBeVisible()
          await expect(currentPage).toHaveCount(1)
          await expect(currentPage).toHaveText('Versions')
          await moreOptions.press('Enter')
          const posts = page.getByRole('menuitem', { name: 'Posts', exact: true })

          await expect(posts).toBeVisible()
          await expect(posts).not.toHaveAttribute('aria-current', 'page')
          await page.keyboard.press('Escape')
          await expect(moreOptions).toBeFocused()
          await expect(currentPage).toHaveText('Versions')

          await page.setViewportSize(viewport)
          await page.goto(
            formatAdminURL({ adminRoute: '/admin', path: '/breadcrumb-current-page', serverURL }),
          )
          await expect(currentPage).toHaveCount(1)
          await expect(currentPage).toHaveText('Current breadcrumb example')
          await expect(moreOptions).toBeHidden()
          await page.setViewportSize({ height: 800, width: 400 })
          await moreOptions.press('Enter')
          const currentMenuItem = page.getByRole('menuitem', {
            name: 'Current breadcrumb example',
            exact: true,
          })

          await expect(currentMenuItem).toBeVisible()
          await expect(currentMenuItem).toHaveAttribute('aria-current', 'page')
          await expect(
            page.getByRole('menuitem', { name: 'Parent section of breadcrumb example' }),
          ).not.toHaveAttribute('aria-current', 'page')
          await page.keyboard.press('Escape')
          await expect(moreOptions).toBeFocused()
          await page.setViewportSize(viewport)
          await expect(currentPage).toHaveCount(1)
          await expect(currentPage).toHaveText('Current breadcrumb example')
        } finally {
          await page.setViewportSize(viewport)
        }
      },
    )

    test(
      'should identify which pending upload each remove button removes',
      { tag: ['@media'] },
      async () => {
        // PYLD-3604
        const dialog = await openPendingLabelUploads({ page, serverURL })
        const rows = dialog.locator('.file-selections__fileRowContainer')

        await expect(rows).toHaveCount(2)
        for (const filename of ['image.png', 'test-image.png']) {
          const row = rows.filter({ has: page.getByText(filename, { exact: true }) })
          const remove = row.locator('button.file-selections__remove')

          await expect(remove).toBeVisible()
          await expect.soft(remove).toHaveAccessibleName(`Remove: ${filename}`)
        }
      },
    )

    test('should distinguish crop reset from focal-point reset', { tag: ['@media'] }, async () => {
      // PYLD-3600
      const dialog = await openEditImageDialog({ page, serverURL })
      const sections = dialog.locator('.edit-upload__section')
      const cropReset = sections
        .filter({ has: page.getByRole('heading', { name: 'Crop', exact: true }) })
        .getByRole('button')
      const focalReset = sections
        .filter({ has: page.getByRole('heading', { name: 'Focal Point', exact: true }) })
        .getByRole('button')

      await expect(cropReset).toBeVisible()
      await expect(focalReset).toBeVisible()
      await expect.soft(cropReset).toHaveAccessibleName(/reset.*crop/i)
      await expect.soft(focalReset).toHaveAccessibleName(/reset.*focal point/i)
    })

    test(
      'should associate top-level, array, and block date-picker labels with their inputs',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3819
        test.setTimeout(60000)
        await prepareBlockDateField({ page, postsURL })
        await page.locator('#field-items .array-field__add-row').click()
        const fields = page.locator('.date-time-field')

        await expect(fields).toHaveCount(3)
        for (const field of await fields.all()) {
          const label = field.locator('label.field-label').first()
          const input = field.getByRole('textbox')

          await expect(input).toBeVisible()
          expect
            .soft(await label.evaluate((element: HTMLLabelElement) => element.control?.tagName))
            .toBe('INPUT')
          await label.click()
          await expect.soft(input).toBeFocused()
          await page.keyboard.press('Escape')
        }
      },
    )

    test(
      'should expose the rich-text callout first toggle state through collapse and return',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3667
        test.slow()
        await gotoCreatePost({ page, postsURL })
        const callout = getCallouts({ container: page.locator('main') }).first()
        const toggle = callout.locator('.collapsible__toggle')
        const content = callout.locator('.collapsible__content')

        await expect(content).toBeVisible()
        await toggle.focus()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'true')
        await toggle.press('Enter')
        await expect(content).toBeHidden()
        await toggle.press('Tab')
        await page.keyboard.press('Shift+Tab')
        await expect(toggle).toBeFocused()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Space')
        await expect(content).toBeVisible()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'true')
      },
    )

    test(
      'should associate bulk collapse and show commands with their Array and Blocks labels',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3629
        test.slow()
        await addTextBlock({ page, postsURL })
        await page.locator('#field-items .array-field__add-row').click()

        for (const [selector, name] of [
          ['#field-items', /items/i],
          ['#field-layout', /layout/i],
        ] as const) {
          const field = page.locator(selector)

          for (const command of [/collapse all/i, /show all/i]) {
            const button = field.getByRole('button', { name: command })

            await expect(button).toBeVisible()
            await expect.soft(button).toHaveAccessibleName(name)
          }
        }
      },
    )

    test(
      'should identify the navigation create-folder action before opening it',
      { tag: ['@admin-navigation'] },
      async () => {
        const sidebar = await openNavigationFolders({ page, serverURL })
        const create = sidebar.locator('.tree__create-button')

        await expect(create).toHaveAccessibleName(/create.*folder/i)
        await create.press('Enter')
        await expect(page.locator('dialog[id^="tree-create-"]')).toBeVisible()
      },
    )

    test(
      'should expose folder names and hierarchy during keyboard navigation',
      { tag: ['@admin-navigation'] },
      async () => {
        const sidebar = await openNavigationFolders({ page, serverURL })
        const parent = sidebar.getByRole('treeitem', { name: 'Accessibility folder', exact: true })
        const toggle = parent.locator(':scope > .tree-node__content-wrapper .tree-node__toggle')

        await expect(parent).toHaveAccessibleName('Accessibility folder')
        await expect(toggle).toHaveAccessibleName(/accessibility folder/i)
        await parent.focus()
        await parent.press('ArrowRight')
        const children = parent.getByRole('group').getByRole('treeitem')

        await expect(parent).toHaveAttribute('aria-level', '1')
        await expect(parent).toHaveAttribute('aria-expanded', 'true')
        await expect(parent).toHaveAccessibleName('Accessibility folder')
        await expect(toggle).toHaveAccessibleName(/accessibility folder/i)
        await expect(children).toHaveCount(2)
        await expect(children.first()).toHaveAttribute('aria-level', '2')
        await expect(children.first()).toHaveAccessibleName('Accessibility child folder')
        for (const child of await children.all()) {
          await page.keyboard.press('ArrowDown')
          await expect(child).toBeFocused()
        }
        await page.keyboard.press('ArrowDown')
        await expect(children.last()).toBeFocused()
        await page.keyboard.press('ArrowUp')
        await expect(children.first()).toBeFocused()
        await page.keyboard.press('ArrowUp')
        await expect(parent).toBeFocused()
        await children.first().focus()
        await expect(children.first()).toBeFocused()
        await toggle.click()
        await expect(children).toHaveCount(0)
        await expect(sidebar.locator('[role=treeitem][tabindex="0"]')).toHaveCount(1)
        await sidebar.locator('.tree__create-button').focus()
        await page.keyboard.press('Shift+Tab')
        const all = sidebar.getByRole('treeitem', { name: /all.*folders/i })

        await expect(all).toBeFocused()
        await all.press('ArrowDown')
        await expect(parent).toBeFocused()
        await parent.press('ArrowRight')
        await expect(children).toHaveCount(2)
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(children.last()).toHaveAttribute('aria-selected', 'true')
        await expect(page).toHaveURL(/_h_payload-folders=/)
        await expect(
          page.getByRole('heading', { name: 'Accessibility final child folder', exact: true }),
        ).toBeVisible()
      },
    )

    test(
      'should expose column editor headings and named toggles',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async () => {
        test.setTimeout(60000)
        const columns = await openTableColumns({ page, postsURL })

        await test.step('should expose table column editor titles as headings', async () => {
          // PYLD-3749

          for (const name of ['Edit Columns', 'Shown in table', 'Not shown in table']) {
            await expect
              .soft(columns.getByRole('heading', { name: new RegExp(`^${name}$`, 'i') }))
              .toBeVisible()
          }
        })

        await test.step('should name each table column toggle after its visible column label', async () => {
          // PYLD-3748
          const items = columns.locator('.column-selector__item')

          await expect(items.first()).toBeVisible()
          for (const item of await items.all()) {
            const label = await item.locator('.column-selector__item-label').evaluate((element) =>
              Array.from(element.childNodes)
                .map((node) =>
                  node instanceof HTMLElement &&
                  node.classList.contains('column-selector__separator')
                    ? ' > '
                    : node.textContent,
                )
                .join('')
                .trim(),
            )

            expect.soft(label).toMatch(/\S/)
            await expect.soft(item.getByRole('checkbox')).toHaveAccessibleName(label)
          }
        })
      },
    )

    test(
      'should give collection and version counts context',
      { tag: ['@admin-navigation'] },
      async () => {
        test.setTimeout(120000)
        await test.step('should give table item counts document context', async () => {
          // PYLD-3693
          await gotoPostsList({ page, postsURL })
          const count = page.locator('.page-controls__page-info')

          await expect(count).toBeVisible()
          await expect(count).toContainText(/items/i)
          expect(await count.ariaSnapshot()).toMatch(/^- text:.*items"?$/i)
        })

        await test.step('should give version table counts version context', async () => {
          // PYLD-3711
          for (const kind of ['collection', 'global'] as const) {
            const view = await openTableVersionHistory({ kind, page, postsURL, serverURL })
            const count = view.locator('.page-controls__page-info')

            await expect(count).toBeVisible()
            expect.soft(await count.ariaSnapshot(), kind).toMatch(/- text:.*versions/i)
          }
        })
      },
    )

    test(
      'should associate table page input and total with their table',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3694
        test.setTimeout(60000)
        try {
          await page.goto(`${postsURL.list}?limit=1`)
          const table = page.locator('table').first()
          const paginator = page.locator('.paginator')
          const input = paginator.getByRole('textbox')

          await expect(table.locator('tbody tr')).toHaveCount(1)
          await expect(input).toHaveAccessibleName('Go to table page')
          await expect(table).toHaveAttribute('id', /\S/)
          const tableID = await table.getAttribute('id')

          await expect(input).toHaveAttribute('aria-controls', tableID!)
          await expect(input).toHaveAccessibleDescription('Enter a page number from 1 to 3.')
          expect(await paginator.ariaSnapshot()).not.toMatch(
            /- text: (?:Enter a page number|of 3)/i,
          )
        } finally {
          await page.goto(`${postsURL.list}?limit=10`)
        }
      },
    )

    test('should distinguish disabled and enabled page inputs while preserving contrast', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          const paginator = page.locator('.paginator')
          const input = paginator.getByRole('textbox', { name: 'Go to table page', exact: true })

          await page.goto(`${postsURL.list}?limit=100`)
          await expect(input).toBeVisible()
          await expect(input).toBeDisabled()
          await expect(input).toHaveValue('1')
          await expect(input).toHaveCSS('opacity', '1')
          await expect(input).toHaveCSS('border-top-style', 'solid')
          const disabledBackground = await input.evaluate(
            (element) => getComputedStyle(element).backgroundColor,
          )
          await expectTextContrast({ targets: input })
          await expect(
            paginator.getByRole('button', { name: 'Previous table page' }),
          ).toBeDisabled()
          await expect(paginator.getByRole('button', { name: 'Next table page' })).toBeDisabled()
          await expect(
            paginator.locator('input:not([disabled]), button:not([disabled])'),
          ).toHaveCount(0)

          await page.goto(`${postsURL.list}?limit=1`)
          await expect(input).toBeEnabled()
          await expect(input).toHaveCSS('border-top-style', 'solid')
          expect(
            await input.evaluate((element) => getComputedStyle(element).backgroundColor),
          ).not.toBe(disabledBackground)
          await input.fill('2')
          await input.press('Enter')
          await expect(input).toHaveValue('2')
          await expect(paginator.getByRole('button', { name: 'Previous table page' })).toBeEnabled()
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test(
      'should keep rich-text drawer table header names free of sort commands',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3659
        test.setTimeout(60000)
        for (const openDrawer of [openRichTextRelationshipDrawer, openRichTextUploadDrawer]) {
          if (openDrawer === openRichTextUploadDrawer) {
            await openEditImageDialog({ page, serverURL })
          }
          const drawer = await openDrawer({ page, postsURL })
          const headers = drawer.locator('th:has(.sort-column__button)')

          await expect(drawer.getByRole('main')).toHaveCount(0)

          await expect(headers.first()).toBeVisible()
          for (const header of await headers.all()) {
            const label = (await header.locator('.sort-column__label').innerText()).trim()

            await expect.soft(header).toHaveAccessibleName(label)
            await expect.soft(header).toHaveAttribute('abbr', label)
          }
        }
      },
    )

    test(
      'should associate coordinate labels with their inputs',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3824, PYLD-3607
        await gotoCreatePost({ page, postsURL })
        for (const coordinate of ['Longitude', 'Latitude']) {
          const label = page.locator('.point label').filter({ hasText: `Location - ${coordinate}` })
          const input = page.locator(`input[name="location.${coordinate.toLowerCase()}"]`)

          await expect(label).toBeVisible()
          await expect(input).toBeVisible()
          await expect.soft(input).toHaveAccessibleName(new RegExp(`Location.*${coordinate}`, 'i'))
          await label.click()
          await expect.soft(input).toBeFocused()
          expect
            .soft(await label.evaluate((element: HTMLLabelElement) => element.control?.id))
            .toBe(await input.getAttribute('id'))
        }
      },
    )

    test(
      'should associate JSON and Code labels with their editors',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3822
        test.setTimeout(60000)
        await gotoCreatePost({ page, postsURL })
        for (const [field, labelText] of [
          ['settings', 'Settings'],
          ['source', 'Source'],
        ] as const) {
          const wrapper = page.locator(`#field-${field}`)
          const input = wrapper.getByRole('textbox')
          const label = page
            .locator('.field-label')
            .filter({ hasText: new RegExp(`^${labelText}$`) })

          await wrapper.scrollIntoViewIfNeeded()
          await expect(input).toBeAttached()
          await label.click()
          await expect.soft(input).toBeFocused()
          await expect.soft(input).toHaveAccessibleName(new RegExp(labelText, 'i'))
        }
        for (const field of ['unlabelledSettings', 'unlabelledSource']) {
          const wrapper = page.locator(`#field-${field}`)

          await wrapper.scrollIntoViewIfNeeded()
          await expect.soft(wrapper.getByRole('textbox')).toHaveAccessibleName('Editor content')
        }
      },
    )

    test(
      'should focus select inputs when their labels are clicked',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3814
        await gotoCreatePost({ page, postsURL })
        for (const name of ['Accessibility Select', 'Required Tags']) {
          const label = page.locator('label').filter({ hasText: name })
          const field = page.locator('.field-type').filter({ has: label })
          const input = field.getByRole('combobox')

          await expect(input).toHaveAccessibleName(name)
          await label.click()
          await expect(input).toBeFocused()
          expect(await label.evaluate((element: HTMLLabelElement) => element.control?.id)).toBe(
            await input.getAttribute('id'),
          )
        }
      },
    )

    test(
      'should associate rich-text toolbars with their fields',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3788, PYLD-3780, PYLD-3742
        await addTextBlock({ page, postsURL })
        for (const [selector, name] of [
          ['[data-field-path="content"]', 'Content'],
          ['[data-field-path="layout.0.body"]', 'Body'],
        ] as const) {
          const field = page.locator(selector)
          const toolbar = field.locator('.fixed-toolbar')
          const editor = field.locator('[contenteditable="true"]').first()

          await expect(editor).toBeVisible()
          await expect(editor).toHaveAccessibleName(name)

          await expect(toolbar).toBeVisible()
          await expect(toolbar.getByRole('button').first()).toBeVisible()
          const namedContainer = page
            .getByRole('group', { name: new RegExp(name, 'i') })
            .or(page.getByRole('toolbar', { name: new RegExp(name, 'i') }))
            .or(page.getByRole('region', { name: new RegExp(name, 'i') }))

          for (const button of await toolbar.getByRole('button').all()) {
            await expect.soft(namedContainer.getByRole('button').and(button)).toHaveCount(1)
          }
        }
      },
    )

    test(
      'should name and operate collection and version sort controls',
      { tag: ['@admin-navigation'] },
      async () => {
        test.setTimeout(120000)
        await test.step('should name table sort controls with the column and direction', async () => {
          // PYLD-3597
          await page.goto(`${postsURL.list}?sort=-updatedAt`)
          const headers = page.locator('th:has(.sort-column__button)')

          await expect(headers.first()).toBeVisible()
          for (const header of await headers.all()) {
            const label = (await header.locator('.sort-column__label').innerText()).trim()

            await expect(header.locator('.sort-column__button')).toHaveCount(2)
            for (const direction of ['ascending', 'descending']) {
              const button = header.getByRole('button', { name: new RegExp(direction, 'i') })

              await expect(button).toHaveAccessibleName(
                new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
              )
            }
          }

          const header = page.locator('#heading-title')
          const descending = header.getByRole('button', { name: /descending/i })
          const ascending = header.getByRole('button', { name: /ascending/i })

          await page.getByRole('grid').locator('thead').getByRole('checkbox').focus()
          await page.keyboard.press('ArrowRight')
          await expect(descending).toBeFocused()
          await expect(header).toHaveRole('columnheader')
          await expect(header.getByRole('button')).toHaveCount(2)
          await page.keyboard.press('ArrowRight')
          await expect(ascending).toBeFocused()
          await page.keyboard.press('ArrowRight')
          await expect(
            page
              .locator('#heading-accessibilitySelect')
              .getByRole('button', { name: /descending/i }),
          ).toBeFocused()
          await page.keyboard.press('ArrowLeft')
          await expect(ascending).toBeFocused()
          const titles = page.getByRole('grid').locator('tbody .cell-title')

          await expect(titles).toHaveCount(3)
          const ascendingTitles = (await titles.allTextContents()).toSorted()

          expect(ascendingTitles.length).toBeGreaterThan(1)
          await page.keyboard.press('Enter')
          await expect(header).toHaveAttribute('aria-sort', 'ascending')
          await expect(ascending).toBeFocused()
          await expect(titles).toHaveText(ascendingTitles)
          await page.keyboard.press('ArrowLeft')
          await expect(descending).toBeFocused()
          await page.keyboard.press('Enter')
          await expect(header).toHaveAttribute('aria-sort', 'descending')
          await expect(descending).toBeFocused()
          await expect(titles).toHaveText(ascendingTitles.toReversed())
          await page.keyboard.press('Escape')
          await expect(descending).toBeFocused()
          await page.keyboard.press('ArrowDown')
          await expect(
            page.getByRole('grid').locator('tbody tr').first().locator('.cell-title'),
          ).toBeFocused()
          await page.keyboard.press('ArrowUp')
          await expect(descending).toBeFocused()
          await page.keyboard.press('ArrowRight')
          await expect(ascending).toBeFocused()
          await page.keyboard.press('Tab')
          await expect
            .poll(() =>
              page.getByRole('grid').evaluate((grid) => grid.contains(document.activeElement)),
            )
            .toBe(false)
        })

        await test.step('should resolve version table sort labels before any sort selection', async () => {
          // PYLD-3709
          for (const kind of ['collection', 'global'] as const) {
            const view = await openTableVersionHistory({ kind, page, postsURL, serverURL })
            const headers = view.locator('th:has(.sort-column__button)')

            await expect(headers.first()).toBeVisible()
            for (const header of await headers.all()) {
              const label = (await header.locator('.sort-column__label').innerText()).trim()

              for (const button of await header.getByRole('button').all()) {
                const snapshot = await button.ariaSnapshot()

                expect.soft(snapshot).not.toMatch(/\{\{|undefined|object Object/i)
                expect.soft(snapshot).toContain(label)
              }
            }
          }
        })
      },
    )

    test('should expose image-edit section titles as headings', { tag: ['@media'] }, async () => {
      // PYLD-3576
      const dialog = await openEditImageDialog({ page, serverURL })

      await expect.soft(dialog.getByRole('heading', { name: 'Crop', exact: true })).toBeVisible()
      await expect
        .soft(dialog.getByRole('heading', { name: 'Focal Point', exact: true }))
        .toBeVisible()
    })

    test(
      'should preserve image-edit title typography when changing spans to headings',
      { tag: ['@media'] },
      async () => {
        const dialog = await openEditImageDialog({ page, serverURL })

        await page.evaluate(() => document.fonts.ready)
        for (const name of ['Crop', 'Focal Point']) {
          const heading = dialog.getByRole('heading', { name, exact: true })

          await expect(heading).toBeVisible()
          const comparison = await compareHeadingWithOriginalSpan({
            heading,
            originalStyle: `
            font-size: var(--text-body-medium-bold-font-size);
            font-weight: var(--text-body-medium-bold-font-weight);
            line-height: var(--text-body-medium-bold-line-height);
            color: var(--color-text);
          `,
          })

          await test.info().attach(`${name}-typography-before-after`, {
            body: JSON.stringify(comparison, null, 2),
            contentType: 'application/json',
          })
          expect.soft(comparison.after, name).toEqual(comparison.before)
        }
      },
    )

    test('should expose the folder location column title as a heading', async () => {
      // PYLD-3586
      const modal = await openFolderCreationLocation({ page, serverURL })

      await expect(modal.getByRole('heading', { name: 'All', exact: true })).toBeVisible()
    })

    test('should preserve folder column title typography when changing span to heading', async () => {
      const modal = await openFolderCreationLocation({ page, serverURL })
      const heading = modal.getByRole('heading', { name: 'All', exact: true })

      await expect(heading).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      const comparison = await compareHeadingWithOriginalSpan({
        heading,
        originalStyle: `
          display: flex; align-items: center; gap: var(--spacer-2);
          font-weight: 500; color: var(--color-text); white-space: nowrap;
          overflow: hidden; text-overflow: ellipsis;
        `,
      })

      await test.info().attach('title-typography-before-after', {
        body: JSON.stringify(comparison, null, 2),
        contentType: 'application/json',
      })
      expect(comparison.after).toEqual(comparison.before)
    })

    test(
      'should preserve the meaning and semantic emphasis of API-key replacement warnings',
      { tag: ['@auth'] },
      async () => {
        // PYLD-3616
        const dialog = await openAPIKeyDialog({ page, serverURL })

        // The current UI emphasizes the affected key suffix, rather than the word "invalidate".
        await expect(dialog).toContainText(/invalidate.*1234/i)
        await expect(dialog.locator('strong')).toHaveText('1234')
        // Spoken emphasis depends on screen-reader verbosity; confirm manually with VoiceOver.
      },
    )

    test('should expose the add-widget title as a heading', async () => {
      // PYLD-3648
      const { drawer, trigger } = await openWidgetDrawer({ page, serverURL })

      await trigger.press('Enter')
      await expect(drawer.getByRole('heading', { name: /add widget/i })).toBeVisible()
    })

    test(
      'should expose the relationship creation panel title as a heading',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3653
        const drawer = await openRelationshipCreationDrawer({ page, postsURL })

        await expect(drawer.getByRole('heading', { name: /creating new post/i })).toBeVisible()
      },
    )

    test(
      'should give the Copy to locale combobox an accessible name',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3687
        const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
        const combobox = drawer.locator('#field-toLocale input[role="combobox"]')

        await expect(combobox).toHaveAccessibleName(/copy to/i)
      },
    )

    test(
      'should associate the per-page control with the related table',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3692
        await gotoPostsList({ page, postsURL })
        const perPageButton = page.locator('.per-page .popup__trigger-wrap button')

        await expect(perPageButton).toHaveAccessibleName(/per page/i)
        await expect(perPageButton).toHaveAttribute('aria-haspopup', /true|menu/)
        const controlledIds = (await perPageButton.getAttribute('aria-controls'))?.split(' ') || []
        const tableId = controlledIds.find((controlledId) =>
          controlledId.startsWith('payload-table-'),
        )

        expect(tableId).toBeTruthy()
        await expect(page.locator(`#${tableId}`)).toHaveCount(1)
      },
    )

    test(
      'should give every grouped table a unique ID and group-specific name',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3692.
        await gotoPostsList({ page, postsURL })
        await addGroupBy(page, {
          fieldLabel: 'Accessibility Select',
          fieldPath: 'accessibilitySelect',
        })
        try {
          await expect
            .poll(() => page.locator('table[id^="payload-table-"]').count())
            .toBeGreaterThan(1)
          const tableIds = await page
            .locator('table[id^="payload-table-"]')
            .evaluateAll((tables) => tables.map((table) => table.id))

          expect(tableIds.length).toBeGreaterThan(1)
          expect(new Set(tableIds).size).toBe(tableIds.length)
          await expect(
            page.getByRole('grid', { name: 'Posts: Value One', exact: true }),
          ).toBeVisible()
          await expect(
            page.getByRole('grid', { name: 'Posts: Value Two', exact: true }),
          ).toBeVisible()
        } finally {
          await clearGroupBy(page)
          await expect(page.locator('table')).toHaveCount(1)
        }
      },
    )

    test(
      'should expose the active sort direction on relationship table headers and buttons',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // Additional coverage for PYLD-3660.
        const drawer = await openRichTextRelationshipDrawer({ page, postsURL })
        const header = drawer.locator('th:has(.sort-column)').first()
        const label = (await header.locator('.sort-column__label').innerText()).trim()
        const ascendingButton = header.locator('.sort-column__asc')
        const descendingButton = header.locator('.sort-column__desc')

        await expect(header).not.toHaveAttribute('aria-sort', /.+/)

        await ascendingButton.click()
        await expect(header).toHaveAccessibleName(label)
        await expect(header).toHaveAttribute('aria-sort', 'ascending')
        await expect(ascendingButton).toHaveAttribute('aria-pressed', 'true')
        await expect(descendingButton).toHaveAttribute('aria-pressed', 'false')

        await descendingButton.click()
        await expect(header).toHaveAttribute('aria-sort', 'descending')
        await expect(ascendingButton).toHaveAttribute('aria-pressed', 'false')
        await expect(descendingButton).toHaveAttribute('aria-pressed', 'true')
      },
    )

    test('should give the Copy to locale dialog a concise accessible name without repeating its contents', async () => {
      // PYLD-3689: guard against announcing the entire dialog as its name or description.
      // Confirm the opening announcement separately with NVDA; DOM checks cannot prove speech frequency.
      const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })

      await expect(drawer).toHaveRole('dialog')
      await expect(drawer).toHaveAccessibleName('Copy to locale')
      await expect(drawer).toHaveAccessibleDescription('')
      await expect(drawer.getByRole('combobox', { name: 'Copy to', exact: true })).toBeVisible()
      await expect(
        drawer.getByRole('checkbox', { name: 'Overwrite existing field data', exact: true }),
      ).toBeVisible()
    })

    test('should expose real count text once while visually clipping only the item noun', async () => {
      await gotoPostsList({ page, postsURL })
      const count = page.locator('.page-controls__page-info')

      await expect(count).toContainText(/items$/i)
      expect(await count.ariaSnapshot()).toMatch(/^- text:.*items"?$/i)
      await expectCountNounClipped({ count })
      const href = await page.locator('tbody tr .cell-title a').first().getAttribute('href')
      const id = href!.split('/').at(-1)!
      const url = new URL(postsURL.list)

      url.searchParams.set('where[id][equals]', id)
      await page.goto(url.toString())
      await expect(count).toHaveText(/^1-1 of 1 item$/i)
      expect(await count.ariaSnapshot()).toMatch(/^- text:.*1-1 of 1 item"?$/i)
      await expectCountNounClipped({ count })
      await count.screenshot({ path: test.info().outputPath('count-clipped.png') })
      const originalDirection = await page.evaluate(() => document.documentElement.dir)

      try {
        await page.evaluate(() => {
          document.documentElement.dir = 'rtl'
        })
        await expectCountNounClipped({ count })
      } finally {
        await page.evaluate((direction) => {
          document.documentElement.dir = direction
        }, originalDirection)
      }
    })

    test('should expose the selected relationship edit action without duplicate value text', async () => {
      await page.goto(`${postsURL.create}?locale=en`)
      await waitForFormReady(page)
      const field = page.locator('#field-relatedPost')
      const combobox = field.getByRole('combobox')

      await combobox.click()
      const option = page.getByRole('option').first()
      const selectedLabel = (await option.innerText()).trim()

      await option.click()
      const edit = field.locator('.relationship--single-value button')
      const editName = (await edit.getAttribute('aria-label'))!

      await expect(field.getByRole('button', { name: editName, exact: true })).toBeVisible()
      await expect(combobox).toHaveAccessibleDescription(selectedLabel)
      expect(
        await edit.evaluate((element) => Boolean(element.closest('[aria-hidden="true"]'))),
      ).toBe(false)
      await edit.focus()
      await expect(edit).toBeFocused()
      await edit.press('Enter')
      await expect(page.locator('dialog.doc-drawer')).toBeVisible()
    })

    test('should expose a selected locale through its combobox without duplicate text or decorative images', async () => {
      // PYLD-3680: selected text and the clear icon must not be separate browse stops.
      const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
      const field = drawer.locator('#field-toLocale')
      const combobox = field.getByRole('combobox')

      await combobox.focus()
      await combobox.press('ArrowDown')
      await combobox.press('Enter')
      await expect(combobox).toHaveAccessibleName('Copy to')
      await expect(combobox).toHaveAccessibleDescription(/Spanish/)
      expect(await field.ariaSnapshot()).not.toMatch(/- (?:text|generic): Spanish/)
      const clear = field.getByRole('button', { name: 'Clear', exact: true })

      await expect(clear).toBeVisible()
      await expect(clear.getByRole('img')).toHaveCount(0)
      await clear.focus()
      await clear.press('Enter')
      await expect(field.locator('.rs__single-value')).toHaveCount(0)
    })

    test('should expose the Copy to locale placeholder only as the combobox description', async () => {
      // PYLD-3680: the visible placeholder must not create another browse stop.
      const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
      const field = drawer.locator('#field-toLocale')
      const combobox = field.getByRole('combobox')

      await expect(combobox).toHaveAccessibleName('Copy to')
      await expect(combobox).toHaveAccessibleDescription('Select a value')
      expect(await field.ariaSnapshot()).not.toMatch(/- (?:text|generic): Select a value/)
    })

    test('should expose deleted comparison text beyond strikethrough styling', async () => {
      // PYLD-3722: speech still requires VoiceOver/NVDA verification.
      await openVersionComparison({ page, postsURL, serverURL, versionIndex: 0 })
      const removed = page.locator('.text-diff [data-match-type="delete"]').first()

      await expect(removed).toBeVisible()
      const boundaries = removed.locator(':scope > .sr-only')

      await expect(boundaries).toHaveCount(2)
      await expect(boundaries.first()).toHaveText('Deleted text:')
      await expect(boundaries.last()).toHaveText('. End deleted text.')
      expect(await removed.ariaSnapshot()).toMatch(/Deleted text:.*End deleted text/s)
      await expect(page.locator('.html-diff__diff-new .sr-only')).toHaveCount(0)
      await expect(
        page.getByText('This previous value contains deleted content.', { exact: true }),
      ).toHaveCount(0)
      await expect(removed).toHaveCSS('text-decoration-line', 'line-through')
      await expect(boundaries.first()).toHaveClass('sr-only')
      await expect(boundaries.last()).toHaveClass('sr-only')
      await page
        .locator('.view-version')
        .screenshot({ path: test.info().outputPath('deletion-boundaries.png') })
    })

    test('should associate each comparison field with its previous and current values', async () => {
      // PYLD-3717
      await openVersionComparison({ page, postsURL, serverURL, versionIndex: 0 })
      const field = page.locator('.field-diff-container.text-diff').first()
      const label = (await field.locator('.field-diff-label').innerText()).trim()

      await expect(field).toHaveRole('group')
      await expect(field).toHaveAccessibleName(label)
      await expect(
        field.getByRole('group', { name: 'Comparing against', exact: true }),
      ).toBeVisible()
      await expect(
        field.getByRole('group', { name: 'Currently viewing', exact: true }),
      ).toBeVisible()
    })

    test('should preserve nested comparison field groups when expanding and collapsing them', async () => {
      // PYLD-3717
      await openVersionComparison({ page, postsURL, serverURL, versionIndex: 0 })
      await page.getByRole('checkbox', { name: 'Modified only', exact: true }).uncheck()
      const group = page.locator('.diff-collapser').first()
      const label = (await group.locator('.diff-collapser__label').first().innerText()).trim()
      const toggle = group.locator('.diff-collapser__toggle-button').first()

      await expect(group).toHaveRole('group')
      await expect(group).toHaveAccessibleName(label)
      await expect(toggle).toHaveAccessibleName(label)
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    })

    test('should name comparison collapse controls when the config omits a visible label', async () => {
      // PYLD-3717: custom-label/label-less containers still need an operable toggle name.
      await openVersionComparison({ page, postsURL, serverURL, versionIndex: 0 })
      await page.getByRole('checkbox', { name: 'Modified only', exact: true }).uncheck()
      const group = page
        .locator('.diff-collapser:has(> .field-diff-label .diff-collapser__label:empty)')
        .first()
      const toggle = group.locator('.diff-collapser__toggle-button').first()

      await expect(toggle).toHaveAccessibleName('Collapse')
      await toggle.click()
      await expect(toggle).toHaveAccessibleName('Expand')
    })

    test('should expose the permanent deletion checkbox label only once while keeping it clickable', async () => {
      // PYLD-3678
      await gotoFirstPost({ page, postsURL, serverURL })
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: /confirm deletion/i })
      const checkbox = dialog.getByRole('checkbox', {
        name: 'Skip trash and delete permanently',
        exact: true,
      })
      const field = dialog.locator('.checkbox-input').filter({
        has: page.getByRole('checkbox', {
          name: 'Skip trash and delete permanently',
          exact: true,
        }),
      })

      expect((await field.ariaSnapshot()).match(/Skip trash and delete permanently/g)).toHaveLength(
        1,
      )
      await field.locator('label').click()
      await expect(checkbox).toBeChecked()
    })

    test('should expose duplicate locale checkbox labels only once while keeping them clickable', async () => {
      // PYLD-3671
      await gotoFirstPost({ page, postsURL, serverURL })
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await page.getByRole('menuitem', { name: /duplicate selected locales/i }).click()
      const drawer = page.locator('.select-locales-drawer')
      const checkbox = drawer.getByRole('checkbox', { name: 'English', exact: true })
      const field = drawer
        .locator('.checkbox-input')
        .filter({ has: page.getByRole('checkbox', { name: 'English', exact: true }) })

      expect((await field.ariaSnapshot()).match(/English/g)).toHaveLength(1)
      await field.locator('label').click()
      await expect(checkbox).toBeChecked()
    })
  })

  test.describe('1.4.3 Contrast (Minimum) (AA)', () => {
    test(
      'should keep dashboard document labels readable in both themes',
      { tag: ['@admin-navigation'] },
      async () => {
        const preference = await (
          await page.request.get(`${serverURL}/api/payload-preferences/recently-viewed`)
        ).json()
        const documents = (await (await page.request.get(`${serverURL}/api/posts?limit=3`)).json())
          .docs
        const originalTheme = await page.locator('html').getAttribute('data-theme')

        dashboardCleanup.push(async () => {
          await page.locator('html').evaluate((element, value) => {
            if (value) {
              element.setAttribute('data-theme', value)
            }
          }, originalTheme)
          await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
            data: { value: preference?.value ?? { items: [] } },
          })
        })

        await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
          data: {
            value: {
              items: documents.map((doc) => ({
                id: doc.id,
                collectionSlug: 'posts',
                viewedAt: new Date().toISOString(),
              })),
            },
          },
        })
        await page.goto(`${serverURL}/admin`)
        const widget = page.locator('.activity-widget')

        for (const theme of ['light', 'dark']) {
          await page
            .locator('html')
            .evaluate((element, value) => element.setAttribute('data-theme', value), theme)
          await widget.getByRole('button', { name: 'Recently viewed' }).click()
          await expect(widget.locator('.activity-widget__meta').first()).toBeVisible()
          // Card metadata uses the Figma secondary text color, which reaches AA in enhanced contrast.
          const ratios = await getTextContrastRatios({
            container: widget,
            selectors: [
              '.activity-widget__tab',
              '.activity-status-pill',
              '.activity-widget__pagination button:not(:disabled)',
              '.activity-widget__pagination span',
            ],
          })

          expect(ratios.length).toBeGreaterThan(3)
          for (const { ratio, selector } of ratios) {
            expect(ratio, `${theme}: ${selector}`).toBeGreaterThanOrEqual(4.5)
          }
        }
      },
    )

    test('should give dashboard document metadata and empty states enhanced contrast', async () => {
      const [recentlyViewed, pinnedDocuments] = await Promise.all(
        ['recently-viewed', 'pinned-documents'].map(async (key) =>
          (await page.request.get(`${serverURL}/api/payload-preferences/${key}`)).json(),
        ),
      )
      const documents = (await (await page.request.get(`${serverURL}/api/posts?limit=3`)).json())
        .docs

      dashboardCleanup.push(async () => {
        await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
          data: { value: recentlyViewed?.value ?? { items: [] } },
        })
        await page.request.post(`${serverURL}/api/payload-preferences/pinned-documents`, {
          data: { value: pinnedDocuments?.value ?? { items: [] } },
        })
      })
      await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
        data: {
          value: {
            items: documents.map((doc) => ({
              id: doc.id,
              collectionSlug: 'posts',
              viewedAt: new Date().toISOString(),
            })),
          },
        },
      })
      await page.request.post(`${serverURL}/api/payload-preferences/pinned-documents`, {
        data: { value: { items: [] } },
      })
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(`${serverURL}/admin`)
          const widget = page.locator('.activity-widget')

          await widget.getByRole('button', { name: 'Recently viewed' }).click()
          await expectTextContrast({ targets: widget.locator('.activity-widget__meta') })
          await widget.getByRole('button', { name: 'Pinned', exact: true }).click()
          await expectTextContrast({
            targets: widget.locator('.activity-empty-state__description'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test(
      'should give an empty rich-text editor placeholder sufficient contrast',
      { tag: ['@document-editing'] },
      async ({ browser: _browser }, testInfo) => {
        await gotoCreatePost({ page, postsURL })
        const field = page.locator('[data-field-path="content"]')
        const editor = field.locator('[contenteditable="true"]')

        await editor.press('ControlOrMeta+a')
        await editor.press('Backspace')
        await expect(field.locator('.LexicalEditorTheme__placeholder')).toBeVisible()

        const scan = await runAxeScan({
          include: ['[data-field-path="content"] .LexicalEditorTheme__placeholder'],
          page,
          testInfo,
        })

        expect(scan.violations).toEqual([])
      },
    )

    for (const theme of ['light', 'dark'] as const) {
      test(`should apply enhanced contrast only while enabled in ${theme} mode`, async () => {
        await page.context().addCookies([
          { name: 'payload-theme', url: serverURL, value: theme },
          { name: 'payload-high-contrast-mode', url: serverURL, value: 'false' },
        ])
        await page.goto(postsURL.account)
        await page.locator('#field-email').fill('contrast-toggle@example.com')
        const toggle = page.locator('#field-highContrastMode')
        const save = page.getByRole('button', { name: 'Save', exact: true })
        await expect(toggle).not.toBeChecked()
        await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
        await page.mouse.move(0, 0)
        await expect(save).toHaveCSS('background-color', 'rgb(13, 153, 255)')

        await toggle.check()
        await expect(page.locator('html')).toHaveAttribute('data-enhanced-contrast', '')
        await expect(save).toHaveCSS('background-color', 'rgb(7, 104, 207)')
        await expectTextContrast({ targets: save })
        await page.reload()
        await page.locator('#field-email').fill('contrast-toggle@example.com')
        await expect(toggle).toBeChecked()
        await expect(page.locator('html')).toHaveAttribute('data-enhanced-contrast', '')
        await expect(save).toHaveCSS('background-color', 'rgb(7, 104, 207)')

        await toggle.uncheck()
        await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
        await expect(save).toHaveCSS('background-color', 'rgb(13, 153, 255)')
        await page.reload()
        await page.locator('#field-email').fill('contrast-toggle@example.com')
        await expect(toggle).not.toBeChecked()
        await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
        await expect(save).toHaveCSS('background-color', 'rgb(13, 153, 255)')
      })
    }

    for (const theme of ['light', 'dark'] as const) {
      test(`should restore nested dark menu paint after toggling contrast in ${theme} mode`, async () => {
        await page.context().addCookies([
          { name: 'payload-theme', url: serverURL, value: theme },
          { name: 'payload-high-contrast-mode', url: serverURL, value: 'false' },
        ])
        const menu = await openFirstBlockActions({ page, postsURL })
        const buttons = menu.locator('.popup-button-list__button:not(:disabled)')

        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await expect(menu).toHaveAttribute('data-theme', 'dark')
        await buttons.first().hover()
        const readPaint = () =>
          buttons.evaluateAll((elements) =>
            elements.map((element) => {
              const style = getComputedStyle(element)

              return { background: style.backgroundColor, color: style.color }
            }),
          )
        const normalPaint = await readPaint()

        try {
          await page
            .locator('html')
            .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
          await expectTextContrast({ targets: buttons })
          await expect(buttons.first()).toHaveCSS('background-color', 'rgb(7, 104, 207)')
        } finally {
          await page
            .locator('html')
            .evaluate((element) => element.removeAttribute('data-enhanced-contrast'))
        }

        expect(await readPaint()).toEqual(normalPaint)
      })
    }

    test('should provide contrast for authentication field errors and error toast text', async () => {
      // PYLD-3608
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(postsURL.account)
          await page.locator('#field-email').fill('')
          await page.getByRole('button', { name: 'Save', exact: true }).click()
          await expect(page.locator('.field-error').first()).toBeVisible()
          const toast = page.locator('[data-sonner-toast][data-type="error"]').first()
          await expect(toast).toBeVisible()
          await toast.hover()
          await expect(toast).toHaveCSS('opacity', '1')
          await expect(toast).toHaveCSS('filter', /^(none|blur\(0px\))$/)
          await expectTextContrast({
            targets: page.locator('.field-error, [data-sonner-toast][data-type="error"]'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for hovered locale menu text', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          const options = await openLocaleOptions({ page, postsURL })
          await options.first().hover()
          await expectTextContrast({ targets: options.first() })
          await page.mouse.move(0, 0)
          await options.first().focus()
          await expectTextContrast({ targets: options.first() })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for selected calendar day text', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await openBlockDatePicker({ page, postsURL })
          await page
            .locator(
              '.react-datepicker__day:not(.react-datepicker__day--outside-month):not(.react-datepicker__day--disabled)',
            )
            .nth(10)
            .click()
          await page.locator('#field-layout__0__date input').click()
          await page.mouse.move(0, 0)
          const selected = page.locator('.react-datepicker__day--selected')
          await expectTextContrast({ targets: selected })
          await selected.hover()
          await expectTextContrast({ targets: selected })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the Forgot password link', async () => {
      // PYLD-3610
      await inContrastThemes({
        page,
        run: async () => {
          const loginPage = await page
            .context()
            .browser()!
            .newPage({ extraHTTPHeaders: { DisableAutologin: 'true' } })
          try {
            const cookies = await page.context().cookies()
            await loginPage
              .context()
              .addCookies(
                cookies.filter(({ name }) =>
                  ['payload-high-contrast-mode', 'payload-theme'].includes(name),
                ),
              )
            await loginPage.goto(postsURL.login)
            await expectTextContrast({ targets: loginPage.getByRole('link', { name: /forgot/i }) })
          } finally {
            await loginPage.context().close()
          }
          await gotoPostsList({ page, postsURL })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the navigation folder search placeholder', async () => {
      // PYLD-3646
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await openNav(page)
          await page.getByRole('tab', { name: 'Folders', exact: true }).click()
          await expectTextContrast({
            placeholder: true,
            targets: page.getByPlaceholder('Search folders'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the Collection Query error banner text', async () => {
      // PYLD-3647
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(postsURL.admin)
          await expectTextContrast({
            targets: page.locator('.collection-query-widget--error'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the enabled Copy to locale button', async () => {
      // PYLD-3674
      await inContrastThemes({
        page,
        run: async () => {
          const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
          await selectInput({
            multiSelect: false,
            option: 'Spanish',
            page,
            selectLocator: drawer.locator('#field-toLocale'),
          })
          const button = drawer.getByRole('button', { name: 'Copy', exact: true })
          await expect(button).toBeEnabled()
          await expectTextContrast({ targets: button })
          await button.hover()
          await expectTextContrast({ targets: button })
          await page.mouse.move(0, 0)
          await button.focus()
          await expect(button).toBeFocused()
          await expectTextContrast({ targets: button })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the unavailable Copy button', async () => {
      // PYLD-3681, PYLD-3683
      await inContrastThemes({
        page,
        run: async () => {
          const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
          const button = drawer.getByRole('button', { name: 'Copy', exact: true })
          await expect(button).toBeDisabled()
          // Reported readability expectation; inactive controls are exempt from WCAG 1.4.3.
          await expectTextContrast({ targets: button })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for Copy from and Copy to field content', async () => {
      // PYLD-3684, PYLD-3685
      await inContrastThemes({
        page,
        run: async () => {
          const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
          await expectTextContrast({
            targets: drawer.locator(
              '#field-fromLocale .rs__single-value, #field-toLocale .rs__placeholder',
            ),
          })
          await selectInput({
            multiSelect: false,
            option: 'Spanish',
            page,
            selectLocator: drawer.locator('#field-toLocale'),
          })
          await expectTextContrast({ targets: drawer.locator('#field-toLocale .rs__single-value') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for an added block name', async () => {
      // PYLD-3757
      await inContrastThemes({
        page,
        run: async () => {
          await addTextBlock({ page, postsURL })
          await expectTextContrast({ targets: page.locator('.blocks-field__block-pill') })
          const blockName = page.locator('.blocks-field__row .section-title__input')
          await expectTextContrast({ placeholder: true, targets: blockName })
          await blockName.fill('Contrast block name')
          await expectTextContrast({ targets: blockName })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the selected Filters button text', async () => {
      // PYLD-3758
      await inContrastThemes({
        page,
        run: async () => {
          await openPostsFilter({ page, postsURL })
          await expectTextContrast({
            targets: page.locator('.list-controls').getByRole('button', { name: /filters/i }),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the list Create New button text', async () => {
      // PYLD-3760
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await expectTextContrast({ targets: page.locator('.list-controls__create-new') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for authentication submit buttons', async () => {
      // Additional coverage for PYLD-3760.
      await inContrastThemes({
        page,
        run: async () => {
          const loginPage = await page
            .context()
            .browser()!
            .newPage({ extraHTTPHeaders: { DisableAutologin: 'true' } })
          try {
            const cookies = await page.context().cookies()
            await loginPage
              .context()
              .addCookies(
                cookies.filter(({ name }) =>
                  ['payload-high-contrast-mode', 'payload-theme'].includes(name),
                ),
              )
            await loginPage.goto(postsURL.login)
            await expectTextContrast({ targets: loginPage.locator('button[type="submit"]') })
            await loginPage.getByRole('link', { name: /forgot/i }).click()
            await expect(loginPage.locator('.forgot-password__form')).toBeVisible()
            await expectTextContrast({ targets: loginPage.locator('button[type="submit"]') })
          } finally {
            await loginPage.context().close()
          }
          await gotoPostsList({ page, postsURL })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for trash and restore confirmation buttons', async () => {
      // Additional coverage for PYLD-3760.
      await inContrastThemes({
        page,
        run: async () => {
          await gotoFirstPost({ page, postsURL, serverURL })
          await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
          await page.locator('#action-delete').click()
          const confirmation = page.locator('[data-dialog-action="confirm"]:visible')
          await expectTextContrast({ targets: confirmation })
          await page.locator('#delete-forever').check()
          await expectTextContrast({ targets: confirmation })
          await page.locator('[data-dialog-action="cancel"]:visible').click()
          await page.goto(postsURL.trash)
          await page.getByRole('link', { name: 'Contrast trashed post', exact: true }).click()
          await page.locator('#action-restore').click()
          await expectTextContrast({
            targets: page.locator('[data-dialog-action="confirm"]:visible'),
          })
          await page.locator('[data-dialog-action="cancel"]:visible').click()
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for navigation text while creating a document', async () => {
      // PYLD-3761
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await openNav(page)
          await page.getByRole('tab', { name: 'Collections', exact: true }).click()
          await expectTextContrast({
            targets: page.locator(
              '.nav a:visible, .step-nav button:visible, .step-nav a:visible, .step-nav span:visible',
            ),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for pagination text', async () => {
      // PYLD-3762
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(`${postsURL.list}?limit=1`)
          await expect(page.locator('tbody tr').first()).toBeVisible()
          await expect(page.locator('.paginator__page-input')).toBeEnabled()
          await expectTextContrast({
            targets: page.locator('.paginator, .per-page, .list-controls__page-info'),
          })
          await page.goto(`${postsURL.list}?limit=100`)
          await expect(page.locator('.paginator__page-input')).toBeDisabled()
          await expectTextContrast({
            targets: page.locator('.paginator, .per-page, .list-controls__page-info'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the collection search hint', async () => {
      // PYLD-3766
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await expectTextContrast({
            placeholder: true,
            targets: page.getByRole('textbox', { name: 'Search', exact: true }),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for table text', async () => {
      // PYLD-3767
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await expectTextContrast({ targets: page.locator('table') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the locale picker text', async () => {
      // PYLD-3804
      await inContrastThemes({
        page,
        run: async () => {
          await openLocaleOptions({ page, postsURL })
          await expectTextContrast({
            targets: page.locator('.localizer, .popup__content .popup-button-list__button'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the document time ago timestamp', async () => {
      // PYLD-3805
      await inContrastThemes({
        page,
        run: async () => {
          await gotoFirstPost({ page, postsURL, serverURL })
          await expectTextContrast({
            targets: page.locator('.doc-controls__value-wrap .doc-controls__value'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the currently viewing version metadata', async () => {
      // PYLD-3806
      await inContrastThemes({
        page,
        run: async () => {
          await openVersionComparison({ page, postsURL, serverURL })
          await expectTextContrast({ targets: page.locator('.view-version__version-to-labels') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for hovered version option dates', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await openVersionComparison({ page, postsURL, serverURL })
          await page.locator('.view-version__version-from .rs__control').click()
          const option = page.locator('.rs__option').first()

          await expect(option).toBeVisible()
          await option.hover()
          await expect(option).toHaveClass(/rs__option--is-focused/)
          await expectTextContrast({ targets: option.locator('.version-pill-label-date') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should measure filled textarea text contrast', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          const textarea = page.locator('#field-contrastSEO__description')

          await textarea.fill('Visible textarea text')
          // The current value can differ from the default text node in an uncontrolled textarea.
          await expect(async () => {
            await textarea.evaluate((element: HTMLTextAreaElement) => {
              element.defaultValue = ''
            })
            await expect(textarea).toHaveValue('Visible textarea text')
            await expect(textarea).toHaveText('')
          }).toPass()
          await expectTextContrast({ targets: textarea })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for version diff text', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await openVersionComparison({ page, postsURL, serverURL })
          await expect(page.locator('.html-diff [data-match-type="delete"]').first()).toBeVisible()
          await expectTextContrast({ targets: page.locator('.html-diff') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for a field description', async () => {
      // PYLD-3808
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectTextContrast({ targets: page.locator('.field-description-subtitle') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for read-only hasMany select values', async () => {
      // PYLD-3809
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          const field = page.locator('#field-contrastDisabledSelect')
          await expect(field.locator('input[role="combobox"]')).toBeDisabled()
          // Preserve the report's readability requirement separately from the inactive-control exception.
          await expectTextContrast({ targets: field.locator('.multi-value-label__text') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the Array add row button', async () => {
      // PYLD-3815
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectTextContrast({ targets: page.locator('#field-items .array-field__add-row') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the Blocks add block button', async () => {
      // PYLD-3816
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectTextContrast({
            targets: page.locator('#field-layout .blocks-field__drawer-toggler'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for the date timezone label', async () => {
      // PYLD-3820
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectTextContrast({
            targets: page.locator('#field-contrastDate .timezone-picker__label'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for a group field description', async () => {
      // PYLD-3821
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectTextContrast({
            targets: page.locator('#field-contrastGroup .field-description'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for upload helper and metadata text', async () => {
      // PYLD-3825
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectTextContrast({ targets: page.locator('#field-contrastUpload') })
          await page.locator('#field-contrastUpload .upload__createNewToggler').click()
          const drawer = page.locator('[id^="doc-drawer_media_"]').last()
          await expect(drawer).toBeVisible()
          await drawer
            .locator('input[type="file"]')
            .setInputFiles(fileURLToPath(new URL('../uploads/test-image.png', import.meta.url)))
          await expect(drawer.getByRole('textbox', { name: 'File Name', exact: true })).toHaveValue(
            'test-image.png',
          )
          await expect(drawer.locator('.drawer__fade-in')).toHaveCSS('opacity', '1')
          await expectTextContrast({ targets: drawer.locator('.file-manager__selected-meta') })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for unselected tab labels', async () => {
      // PYLD-3826
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          const tab = page.getByRole('tab', { name: 'Contrast second tab', exact: true })
          await expect(tab).toHaveAttribute('aria-selected', 'false')
          await expectTextContrast({ targets: tab })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for SEO length warnings and descriptions', async () => {
      // PYLD-3831
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          const field = page.locator('#field-contrastSEO')

          for (const { descriptionLength, label, titleLength } of [
            { descriptionLength: 0, label: 'Missing', titleLength: 0 },
            { descriptionLength: 5, label: 'Too short', titleLength: 5 },
            { descriptionLength: 95, label: 'Almost there', titleLength: 46 },
            { descriptionLength: 120, label: 'Good', titleLength: 55 },
            { descriptionLength: 151, label: 'Too long', titleLength: 61 },
          ]) {
            await page.locator('#field-contrastSEO__title').fill('a'.repeat(titleLength))
            await page
              .locator('#field-contrastSEO__description')
              .fill('a'.repeat(descriptionLength))
            await expect(
              field.locator('small').filter({ hasText: new RegExp(`^${label}$`) }),
            ).toHaveCount(2)
            await expectTextContrast({ targets: field })
          }
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })
  })

  test.describe('1.4.10 Reflow (AA)', () => {
    test(
      'should keep instruction tabs visible with required-fields help at 320px',
      { tag: ['@document-editing'] },
      async () => {
        const viewport = page.viewportSize()!

        try {
          await page.setViewportSize({ height: 900, width: 320 })

          const field = await openLLMInstructions({ page, serverURL })
          const additionalTab = field.getByRole('tab', {
            name: 'Additional instructions',
            exact: true,
          })
          const systemTab = field.getByRole('tab', {
            name: 'System instructions (read-only)',
            exact: true,
          })
          await expect(page.locator('.required-fields-info')).toBeVisible()

          for (const tab of [additionalTab, systemTab]) {
            const bounds = await tab.boundingBox()

            expect(bounds).not.toBeNull()
            expect(bounds!.x).toBeGreaterThanOrEqual(0)
            expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320)
            const helpBounds = await page.locator('.required-fields-info').boundingBox()

            expect(helpBounds).not.toBeNull()
            expect(
              helpBounds!.y + helpBounds!.height <= bounds!.y ||
                bounds!.y + bounds!.height <= helpBounds!.y ||
                helpBounds!.x + helpBounds!.width <= bounds!.x ||
                bounds!.x + bounds!.width <= helpBounds!.x,
            ).toBe(true)
            await tab.click({ trial: true })
          }

          await additionalTab.focus()
          await page.keyboard.press('ArrowRight')
          await expect(systemTab).toBeFocused()
          await page.keyboard.press('Enter')
          await expect(field.getByRole('textbox')).toHaveAccessibleName(
            'System instructions (read-only)',
          )
        } finally {
          await page.setViewportSize(viewport)
        }
      },
    )

    test(
      'should truncate a long account label without obscuring the menu icon',
      { tag: ['@admin-navigation'] },
      async () => {
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })

        const navHeader = page.locator('.nav__header')
        const trigger = page.locator('.user-menu__trigger')
        const label = trigger.locator('.btn__label')
        const icon = trigger.locator('.btn__icon')

        await label.evaluate((element) => {
          element.textContent = 'devthisismynameandiloveit@payloadcms.com'
        })

        const [headerBox, triggerBox, labelBox, iconBox] = await Promise.all([
          navHeader.boundingBox(),
          trigger.boundingBox(),
          label.boundingBox(),
          icon.boundingBox(),
        ])
        const labelMetrics = await label.evaluate((element) => ({
          clientWidth: element.clientWidth,
          overflow: getComputedStyle(element).overflow,
          scrollWidth: element.scrollWidth,
          textOverflow: getComputedStyle(element).textOverflow,
        }))

        expect(headerBox).not.toBeNull()
        expect(triggerBox).not.toBeNull()
        expect(labelBox).not.toBeNull()
        expect(iconBox).not.toBeNull()
        expect(triggerBox!.x + triggerBox!.width).toBeLessThanOrEqual(
          headerBox!.x + headerBox!.width,
        )
        expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(iconBox!.x)
        expect(iconBox!.x + iconBox!.width).toBeLessThanOrEqual(triggerBox!.x + triggerBox!.width)
        expect(labelMetrics).toMatchObject({
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        })
        expect(labelMetrics.scrollWidth).toBeGreaterThan(labelMetrics.clientWidth)
      },
    )

    test(
      'should keep collection cards within a 320px viewport',
      { tag: ['@admin-navigation'] },
      async () => {
        const previousViewport = page.viewportSize()

        try {
          await page.setViewportSize({ height: 720, width: 320 })
          await page.goto(`${serverURL}/admin`)

          const cards = page.locator('.collections__card-list .card')

          expect(await cards.count()).toBeGreaterThan(0)
          for (const card of await cards.all()) {
            const box = await card.boundingBox()

            expect(box).not.toBeNull()
            expect(box!.x).toBeGreaterThanOrEqual(0)
            expect(box!.x + box!.width).toBeLessThanOrEqual(320)
          }
        } finally {
          if (previousViewport) {
            await page.setViewportSize(previousViewport)
          }
        }
      },
    )

    test('should ellipsize long selected values without obscuring their remove control', async () => {
      // Additional coverage for PYLD-3811.
      const fieldSelect = await openBulkEditFieldSelect({ page, postsURL })
      await selectInput({
        multiSelect: false,
        option: 'Accessibility Sortable Select',
        page,
        selectLocator: fieldSelect,
      })
      const selectedValue = fieldSelect
        .locator('.rs__multi-value')
        .filter({ hasText: 'Accessibility Sortable Select' })
      const labelWrapper = selectedValue.locator('.multi-value-label')
      const label = selectedValue.locator('.multi-value-label__text')
      const renderedLabel = label.locator(':scope > span')
      const removeButton = selectedValue.locator('.multi-value-remove')
      const [labelWrapperBox, labelBox, removeButtonBox] = await Promise.all([
        labelWrapper.boundingBox(),
        label.boundingBox(),
        removeButton.boundingBox(),
      ])

      expect(labelWrapperBox).not.toBeNull()
      expect(labelBox).not.toBeNull()
      expect(removeButtonBox).not.toBeNull()
      expect(labelBox!.width).toBeLessThanOrEqual(labelWrapperBox!.width)
      expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(removeButtonBox!.x)
      const labelMetrics = await label.evaluate((element) => ({
        overflow: getComputedStyle(element).overflow,
        textOverflow: getComputedStyle(element).textOverflow,
      }))
      const wrapperOverflow = await labelWrapper.evaluate(
        (element) => getComputedStyle(element).overflow,
      )
      const renderedLabelMetrics = await renderedLabel.evaluate((element) => ({
        clientWidth: element.clientWidth,
        overflow: getComputedStyle(element).overflow,
        scrollWidth: element.scrollWidth,
        textOverflow: getComputedStyle(element).textOverflow,
      }))

      expect(labelMetrics).toMatchObject({
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      })
      expect(wrapperOverflow).toBe('hidden')
      expect(renderedLabelMetrics).toMatchObject({
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      })
      expect(renderedLabelMetrics.scrollWidth).toBeGreaterThan(renderedLabelMetrics.clientWidth)
      const centers = await selectedValue.evaluate((element) => {
        const chipRect = element.getBoundingClientRect()
        const centerY = (selector: string) => {
          const target = element.querySelector(selector)
          if (!target) {
            return null
          }
          const { height, y } = target.getBoundingClientRect()
          return y + height / 2
        }

        return {
          chip: chipRect.y + chipRect.height / 2,
          icon: centerY('.multi-value-remove__icon'),
          text: centerY('.multi-value-label__text > span'),
        }
      })

      if (centers.icon === null || centers.text === null) {
        throw new Error('Expected the multi-value chip to contain its icon and text')
      }
      expect(Math.abs(centers.text - centers.chip)).toBeLessThanOrEqual(0.5)
      expect(Math.abs(centers.icon - centers.chip)).toBeLessThanOrEqual(0.5)
      await expect(removeButton).toBeVisible()
    })
  })

  test.describe('1.4.11 Non-text Contrast (AA)', () => {
    test('should give the dashboard pin icon enhanced contrast', async () => {
      const pinnedDocuments = await (
        await page.request.get(`${serverURL}/api/payload-preferences/pinned-documents`)
      ).json()
      const document = (await (await page.request.get(`${serverURL}/api/posts?limit=1`)).json())
        .docs[0]

      dashboardCleanup.push(async () => {
        await page.request.post(`${serverURL}/api/payload-preferences/pinned-documents`, {
          data: { value: pinnedDocuments?.value ?? { items: [] } },
        })
      })
      await page.request.post(`${serverURL}/api/payload-preferences/pinned-documents`, {
        data: { value: { items: [{ id: document.id, collectionSlug: 'posts' }] } },
      })
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(`${serverURL}/admin`)
          const widget = page.locator('.activity-widget')

          await widget.getByRole('button', { name: 'Pinned', exact: true }).click()
          await widget.locator('.document-card__title').first().hover()
          await expect(widget.locator('.activity-widget__pin')).toHaveCSS('opacity', '1')
          await expectPaintContrast({
            minimum: 3,
            property: 'fill',
            targets: widget.locator('.activity-widget__pin-filled path'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should box navigation group headers and inset the selected row border in enhanced contrast', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await openNav(page)
          await page.getByRole('tab', { name: 'Collections', exact: true }).click()
          const header = page.locator('.nav-group__toggle').first()
          const selected = page.locator('.nav__link--selected').first()

          await selected.scrollIntoViewIfNeeded()
          await page.mouse.move(0, 0)
          await expect(header).toHaveCSS('border-top-style', 'solid')
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: header,
          })
          await expect(selected).toHaveCSS('outline-style', 'none')
          expect(
            await selected.evaluate((element) => {
              const style = getComputedStyle(element, '::before')
              const surface = document.createElement('div')

              surface.style.background = 'var(--color-bg-secondary)'
              element.append(surface)
              const neutralBackground = getComputedStyle(surface).backgroundColor
              surface.remove()

              return {
                borderStyle: style.borderTopStyle,
                hasNeutralBackground: style.backgroundColor === neutralBackground,
                hasRoundedCorners: Number.parseFloat(style.borderRadius) > 0,
                isInset: Number.parseFloat(style.insetInlineStart) > 0,
              }
            }),
          ).toEqual({
            borderStyle: 'solid',
            hasNeutralBackground: true,
            hasRoundedCorners: true,
            isInset: true,
          })
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            pseudo: '::before',
            targets: selected,
          })
          await expectTextContrast({ targets: selected })

          const isExpanded = await header.getAttribute('aria-expanded')

          await header.click()
          await expect(header).toHaveAttribute('aria-expanded', String(isExpanded !== 'true'))
          await expect(header).toHaveCSS('border-top-style', 'solid')
          await header.click()
          await expect(header).toHaveAttribute('aria-expanded', isExpanded!)
          await page.mouse.move(0, 0)
          await page.locator('.nav').screenshot({
            path: test
              .info()
              .outputPath(
                `navigation-${await page.locator('html').getAttribute('data-theme')}.png`,
              ),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should strengthen both secondary split-button boundaries only in enhanced contrast', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(`${serverURL}/admin/focus-indicators`)
          const splitButton = page.locator('.btn--withPopup.btn--style-secondary')
          const segments = splitButton.getByRole('button')
          const previousDirection = await page.locator('html').getAttribute('dir')

          await expect(segments).toHaveCount(2)
          try {
            for (const direction of ['LTR', 'RTL']) {
              await page.locator('html').evaluate((element, dir) => {
                element.setAttribute('dir', dir)
                element.removeAttribute('data-enhanced-contrast')
              }, direction)
              const normalBorders = await readBorderStyles({ targets: segments })

              await page
                .locator('html')
                .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
              await expectPaintContrast({
                againstParent: true,
                minimum: 3,
                property: 'borderTopColor',
                targets: segments,
              })
              await page
                .locator('html')
                .evaluate((element) => element.removeAttribute('data-enhanced-contrast'))
              expect(await readBorderStyles({ targets: segments })).toEqual(normalBorders)
            }
          } finally {
            await page.locator('html').evaluate((element, direction) => {
              if (direction === null) {
                element.removeAttribute('dir')
              } else {
                element.setAttribute('dir', direction)
              }
              element.setAttribute('data-enhanced-contrast', '')
            }, previousDirection)
          }
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    for (const theme of ['light', 'dark'] as const) {
      test(`should strengthen UI dividers only in enhanced ${theme} mode`, async () => {
        test.setTimeout(90_000)
        await page.context().addCookies([
          { name: 'payload-theme', url: serverURL, value: theme },
          { name: 'payload-high-contrast-mode', url: serverURL, value: 'false' },
        ])
        await gotoPostsList({ page, postsURL })
        await expect(page.locator('html')).not.toHaveAttribute('data-enhanced-contrast')
        await expectEnhancedDividerContrast({
          page,
          property: 'borderBottomColor',
          targets: page.locator('.list-controls'),
        })
        await expectEnhancedDividerContrast({
          page,
          property: 'borderTopColor',
          targets: page.locator('.table tbody tr'),
        })
        await openListColumns(page)
        await expectEnhancedDividerContrast({
          page,
          property: 'borderBottomColor',
          targets: page.locator('.column-selector__header, .column-selector__search'),
        })
        await gotoCreatePost({ page, postsURL })
        await expectEnhancedDividerContrast({
          page,
          property: 'borderBottomColor',
          targets: page.locator('.doc-controls'),
        })
        await expectEnhancedDividerContrast({
          page,
          property: 'backgroundColor',
          targets: page.locator('.fixed-toolbar .divider'),
        })
        const editor = page.locator('.rich-text-lexical').first()

        await editor.locator('[contenteditable="true"] p').last().click()
        await editor.locator('.toolbar-popup__dropdown-add').click()
        await page.locator('.toolbar-popup__dropdown-item[data-item-key="table"]').click()
        await page.getByRole('button', { name: '2 columns, 2 rows', exact: true }).click()
        await editor.locator('[contenteditable="true"] table').locator('th, td').first().click()
        await page.locator('.table-cell-action-button').click()
        await expectEnhancedDividerContrast({
          page,
          property: 'backgroundColor',
          targets: page.locator('.table-action-menu-dropdown hr'),
        })
        await page.goto(postsURL.account)
        await expectEnhancedDividerContrast({
          page,
          property: 'backgroundColor',
          pseudo: '::after',
          targets: page.locator('.payload-settings'),
        })
        const modifier = await page.evaluate(() =>
          navigator.userAgent.includes('Mac OS X') ? 'Meta' : 'Control',
        )

        await page.keyboard.press(`${modifier}+k`)
        await expectEnhancedDividerContrast({
          page,
          property: 'borderBottomColor',
          targets: page.locator('.cmd-palette__input'),
        })
      })
    }

    for (const theme of ['light', 'dark'] as const) {
      test(`should strengthen chips, dropdowns and sidebar borders only in enhanced ${theme} mode`, async () => {
        test.setTimeout(90_000)
        await page.context().addCookies([
          { name: 'payload-theme', url: serverURL, value: theme },
          { name: 'payload-high-contrast-mode', url: serverURL, value: 'false' },
        ])
        await gotoCreatePost({ page, postsURL })
        await selectInput({
          multiSelect: true,
          options: ['Example post one, third version'],
          page,
          selectLocator: page.locator('#field-contrastRelationships'),
          selectType: 'relationship',
        })
        const chips = page.locator(
          '#field-contrastRelationships .rs__multi-value, #field-accessibilitySortableSelect .rs__multi-value',
        )
        await expect(chips).toHaveCount(3)
        const normalChips = await readBorderStyles({ targets: chips })
        await page
          .locator('html')
          .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
        await expectPaintContrast({ minimum: 3, property: 'borderTopColor', targets: chips })
        await page
          .locator('html')
          .evaluate((element) => element.removeAttribute('data-enhanced-contrast'))
        expect(await readBorderStyles({ targets: chips })).toEqual(normalChips)

        await gotoPostsList({ page, postsURL })
        await openNav(page)
        await page.getByRole('tab', { name: 'Collections', exact: true }).click()
        const buttons = page.locator('.list-controls .btn--style-secondary')
        await expect(buttons).toHaveCount(3)
        const groupHeaders = page.locator('.nav-group__toggle')
        const selected = page.locator('.nav__link--selected').first()
        await selected.scrollIntoViewIfNeeded()
        await page.mouse.move(0, 0)
        const targets = page.locator(
          '.list-controls .btn--style-secondary, .nav, .nav-group__toggle, .nav__link--selected',
        )
        const normalControls = await readBorderStyles({ targets })
        await page
          .locator('html')
          .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
        await expectPaintContrast({
          againstParent: true,
          minimum: 3,
          property: 'borderTopColor',
          targets: buttons,
        })
        await buttons.first().hover()
        await expectPaintContrast({
          againstParent: true,
          minimum: 3,
          property: 'borderTopColor',
          targets: buttons.first(),
        })
        await page.mouse.move(0, 0)
        await expectPaintContrast({
          againstParent: true,
          minimum: 3,
          property: 'borderTopColor',
          targets: groupHeaders,
        })
        await expect(selected).toHaveCSS('outline-style', 'none')
        await expectPaintContrast({
          againstParent: true,
          minimum: 3,
          property: 'borderTopColor',
          pseudo: '::before',
          targets: selected,
        })
        await page
          .locator('html')
          .evaluate((element) => element.removeAttribute('data-enhanced-contrast'))
        expect(await readBorderStyles({ targets })).toEqual(normalControls)
      })
    }

    test('should preserve contrast for the calendar today indicator when brand colors change', async () => {
      // Additional coverage for PYLD-3674.
      await inContrastThemes({
        page,
        run: async () => {
          await openBlockDatePicker({ page, postsURL })
          const today = page.locator('.react-datepicker__day--today:visible')

          await expect(today).not.toHaveClass(/react-datepicker__day--selected/)
          await expectPaintContrast({
            minimum: 3,
            property: 'backgroundColor',
            pseudo: '::after',
            targets: today,
          })
          await today.press(Number(await today.textContent()) === 1 ? 'ArrowRight' : 'ArrowLeft')
          await expect(today).not.toHaveClass(/react-datepicker__day--keyboard-selected/)
          await expectPaintContrast({
            minimum: 3,
            property: 'backgroundColor',
            pseudo: '::after',
            targets: today,
          })
          await today.hover()
          await expectPaintContrast({
            minimum: 3,
            property: 'backgroundColor',
            pseudo: '::after',
            targets: today,
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    for (const { name, selector } of [
      { name: 'text input', selector: '#field-title' },
      { name: 'textarea', selector: '#field-contrastSEO__description' },
      { name: 'select', selector: '#field-accessibilitySelect .rs__control' },
    ]) {
      test(`should provide enhanced contrast for ${name} boundaries`, async () => {
        await inContrastThemes({
          page,
          run: async () => {
            await gotoCreatePost({ page, postsURL })
            const control = page.locator(selector)

            await control.scrollIntoViewIfNeeded()
            await expect(control).not.toBeFocused()
            await expect(control.locator(':focus')).toHaveCount(0)
            await page.mouse.move(0, 0)
            await expectPaintContrast({
              againstParent: true,
              minimum: 3,
              property: 'borderTopColor',
              targets: control,
            })
            await control.hover()
            await expectPaintContrast({
              againstParent: true,
              minimum: 3,
              property: 'borderTopColor',
              targets: control,
            })
          },
          serverURL,
          themes: ['light', 'dark'],
        })
      })
    }

    test('should provide enhanced contrast for upload drawer input boundaries', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await page.locator('#field-contrastUpload .upload__createNewToggler').click()
          const drawer = page.locator('[id^="doc-drawer_media_"]').last()
          await drawer
            .locator('input[type="file"]')
            .setInputFiles(fileURLToPath(new URL('../uploads/test-image.png', import.meta.url)))
          const filename = drawer.getByRole('textbox', { name: 'File Name', exact: true })
          await expect(filename).toHaveValue('test-image.png')
          await expect(drawer.locator('.drawer__fade-in')).toHaveCSS('opacity', '1')
          await page.mouse.move(0, 0)
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: filename,
          })
          await filename.hover()
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: filename,
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for the column search boundary', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          const { columnContainer } = await openListColumns(page, {})
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'backgroundColor',
            targets: columnContainer.locator('.column-selector__search-bar'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for editable block title boundaries', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await addTextBlock({ page, postsURL })
          const title = page.locator('.blocks-field__row .section-title__input')
          await page.mouse.move(0, 0)
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: title,
          })
          await title.hover()
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: title,
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide enhanced contrast for the rich-text editor boundary', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await gotoCreatePost({ page, postsURL })
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: page.locator('.rich-text-lexical .editor-container'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for an off column switch', async () => {
      // PYLD-3759
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          const { columnContainer } = await openListColumns(page, {})
          const row = columnContainer.locator('.column-selector__item--inactive').first()
          await expect(row.locator('input')).not.toBeChecked()
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'backgroundColor',
            targets: row.locator('.switch__track'),
          })
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'backgroundColor',
            targets: row.locator('.switch__knob'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for enabled pagination controls', async () => {
      // PYLD-3763
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(`${postsURL.list}?limit=1`)
          const next = page.locator('.clickable-arrow--right')
          await expect(next).toBeEnabled()
          await expectPaintContrast({
            minimum: 3,
            property: 'fill',
            targets: next.locator('svg path'),
          })
          const pageInput = page.getByRole('textbox', { name: 'Go to table page', exact: true })

          await expect(pageInput).toBeEnabled()
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'backgroundColor',
            targets: pageInput,
          })
          await pageInput.focus()
          await expect(pageInput).toBeFocused()
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'backgroundColor',
            targets: pageInput,
          })
          await next.click()
          await expect(pageInput).toHaveValue('2')
          const previous = page.locator('.clickable-arrow--left')

          await expect(previous).toBeEnabled()
          await expectPaintContrast({
            minimum: 3,
            property: 'fill',
            targets: previous.locator('svg path'),
          })
          await page.goto(`${postsURL.list}?limit=10`)
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should keep disabled pagination arrows distinguishable in enhanced contrast', async () => {
      // PYLD-3763: improve inactive-control visibility beyond the WCAG exemption.
      await inContrastThemes({
        page,
        run: async () => {
          await page.goto(`${postsURL.list}?limit=100`)
          const arrows = page.locator('.clickable-arrow')

          await expect(arrows).toHaveCount(2)
          await expect(arrows.nth(0)).toBeDisabled()
          await expect(arrows.nth(1)).toBeDisabled()
          await expectPaintContrast({
            minimum: 3,
            property: 'fill',
            targets: arrows.locator('svg path'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for unchecked table checkbox boundaries', async () => {
      // PYLD-3764
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await expect(page.locator('tbody tr .cell-_select input').first()).not.toBeChecked()
          await expectPaintContrast({
            againstParent: true,
            minimum: 3,
            property: 'borderTopColor',
            targets: page.locator('tbody tr .cell-_select .checkbox-input__visuals'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test('should provide contrast for table sort arrows', async () => {
      // PYLD-3765
      await inContrastThemes({
        page,
        run: async () => {
          await gotoPostsList({ page, postsURL })
          await page.mouse.move(0, 0)
          await expectPaintContrast({
            minimum: 3,
            property: 'fill',
            targets: page.locator('.sort-column__button svg path'),
          })
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })
  })

  test.describe('1.4.13 Content on Hover or Focus (AA)', () => {
    test('should keep a User submenu open during slow diagonal pointer movement', async () => {
      await page.goto(`${serverURL}/admin`)
      await openNavigationForUserMenu({ page })
      await page.locator('.user-menu__trigger').click()

      const theme = page.getByRole('menuitem', { name: /theme/i })
      const language = page.getByRole('menuitem', { name: /language/i })

      await theme.hover()
      await expect(theme).toHaveAttribute('aria-expanded', 'true')

      const submenu = page.locator(`[id="${await theme.getAttribute('aria-controls')}"]`)
      const triggerBox = (await theme.boundingBox())!
      const siblingBox = (await language.boundingBox())!
      const submenuBox = (await submenu.boundingBox())!
      const startX = triggerBox.x + triggerBox.width / 2
      const edgeX = submenuBox.x > startX ? submenuBox.x : submenuBox.x + submenuBox.width

      const startY = triggerBox.y + triggerBox.height / 2
      const targetX = startX + (edgeX - startX) * 0.85
      const targetY = siblingBox.y + siblingBox.height / 2

      for (let step = 1; step <= 40; step++) {
        await page.mouse.move(
          startX + ((targetX - startX) * step) / 40,
          startY + ((targetY - startY) * step) / 40,
        )
        await page.waitForTimeout(20)
      }
      await expect(theme).toHaveAttribute('aria-expanded', 'true')
      await expect(language).toHaveAttribute('aria-expanded', 'false')

      await submenu.getByRole('menuitemradio').last().hover()
      await page.waitForTimeout(400)
      await expect(submenu).toBeVisible()

      const optionBox = (await submenu.getByRole('menuitemradio').last().boundingBox())!
      const returnX = optionBox.x + optionBox.width / 2
      const returnY = optionBox.y + optionBox.height / 2

      for (let step = 1; step <= 40; step++) {
        await page.mouse.move(
          returnX + ((startX - returnX) * step) / 40,
          returnY + ((startY - returnY) * step) / 40,
        )
        await page.waitForTimeout(20)
        await expect(theme).toHaveAttribute('aria-expanded', 'true')
      }
      await language.hover()
      await expect(language).toHaveAttribute('aria-expanded', 'true')
      await expect(theme).toHaveAttribute('aria-expanded', 'false')
    })

    test('should switch User submenus after pausing over another item', async () => {
      await page.goto(`${serverURL}/admin`)
      await openNavigationForUserMenu({ page })
      await page.locator('.user-menu__trigger').click()

      const theme = page.getByRole('menuitem', { name: /theme/i })
      const language = page.getByRole('menuitem', { name: /language/i })

      await theme.hover()
      await expect(theme).toHaveAttribute('aria-expanded', 'true')

      const submenu = page.locator(`[id="${await theme.getAttribute('aria-controls')}"]`)
      const triggerBox = (await theme.boundingBox())!
      const siblingBox = (await language.boundingBox())!
      const submenuBox = (await submenu.boundingBox())!
      const startX = triggerBox.x + triggerBox.width / 2
      const edgeX = submenuBox.x > startX ? submenuBox.x : submenuBox.x + submenuBox.width

      const point = { x: startX + (edgeX - startX) * 0.85, y: siblingBox.y + siblingBox.height / 2 }

      await page.mouse.move(point.x, point.y)
      await expect(language).toHaveAttribute('aria-expanded', 'true')
      await expect(theme).toHaveAttribute('aria-expanded', 'false')
    })
  })

  test.describe('2.1.1 Keyboard (A)', () => {
    test('should open draft restoration by keyboard in enhanced contrast themes and return focus after cancellation', async () => {
      await inContrastThemes({
        page,
        run: async () => {
          await openVersionComparison({ page, postsURL, serverURL })

          const restore = page.getByRole('button', { name: 'Restore as draft', exact: true })

          await restore.focus()
          await restore.press('Enter')

          const dialog = page.getByRole('dialog', { name: 'Restore as draft', exact: true })

          await expect(dialog).toBeVisible()
          await expectFocusInside({ container: dialog, page })

          const scan = await runAxeScan({
            include: ['[data-payload-modal-slug="restore-version"]'],
            page,
            testInfo: test.info(),
          })

          expect(scan.violations).toEqual([])

          await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus()
          await page.keyboard.press('Enter')
          await expect(dialog).toBeHidden()
          await expect(restore).toBeFocused()

          await restore.press('Space')
          await expect(dialog).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(dialog).toBeHidden()
          await expect(restore).toBeFocused()
        },
        serverURL,
        themes: ['light', 'dark'],
      })
    })

    test(
      'should apply and remove a collection filter using the keyboard',
      { tag: ['@a11y-workflow', '@admin-navigation', '@collection-navigation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await workflowPage.goto(postsURL.list)
        const filters = workflowPage.getByRole('button', { name: 'Filters', exact: true })
        await tabToWorkflowControl({ control: filters, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(filters).toHaveAttribute('aria-expanded', 'true')
        const condition = workflowPage.locator('.where-builder .condition').first()
        const field = condition.locator('.condition__field').getByRole('combobox')
        await tabToWorkflowControl({ control: field, page: workflowPage })
        await workflowPage.keyboard.type('Title')
        await expect(workflowPage.getByRole('option', { name: 'Title', exact: true })).toBeVisible()
        await workflowPage.keyboard.press('Enter')
        const operator = condition.locator('.condition__operator').getByRole('combobox')
        await tabToWorkflowControl({ control: operator, page: workflowPage })
        await workflowPage.keyboard.press('ArrowDown')
        await workflowPage.keyboard.press('Enter')
        const value = condition.locator('.condition__value input')
        await tabToWorkflowControl({ control: value, page: workflowPage })
        await workflowPage.keyboard.type('Example post two')
        const grid = workflowPage.getByRole('grid', { name: 'Posts', exact: true })
        await expect(grid.locator('tbody tr')).toHaveCount(1)
        await expect(grid.locator('tbody .cell-title')).toHaveText('Example post two')
        await expect(value).toBeFocused()
        const remove = condition.locator('.condition__actions-remove')
        await expect.soft(remove).toHaveAccessibleName(/remove/i)
        await tabToWorkflowControl({ control: remove, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(grid.locator('tbody tr')).toHaveCount(3)
      },
    )

    test('should isolate nested rich-text move menu keys and mouse dragging from the enclosing editor', async () => {
      await gotoCreatePost({ page, postsURL })
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const outer = richText.locator('[data-lexical-editor="true"]').first()

      await outer.fill('Outer paragraph')
      await outer.press('End')
      await outer.press('Enter')
      await richText.locator('.toolbar-popup__dropdown-blocks').click()
      await page
        .locator('.toolbar-popup__dropdown-item[data-item-key="block-nestedRichText"]')
        .click()
      const nestedField = richText.locator('.rich-text-lexical')
      const nested = nestedField.getByRole('textbox', { name: 'Body', exact: true })

      await nested.fill('First nested paragraph')
      await nested.press('End')
      await nested.press('Enter')
      await page.keyboard.type('Second nested paragraph')
      await outer.locator(':scope > p').first().click()
      await page.keyboard.press('End')
      await nested.locator('p').first().hover()
      const handle = nestedField.getByRole('button', { name: 'Drag to move', exact: true })
      const before = await outer.locator(':scope > p').allTextContents()

      await handle.focus()
      await handle.press('Enter')
      await expect(page.getByRole('menuitem', { name: 'Move Up', exact: true })).toBeFocused()
      await expect(outer.locator(':scope > p')).toHaveText(before)
      await page.keyboard.press('ArrowDown')
      await expect(page.getByRole('menuitem', { name: 'Move Down', exact: true })).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(nested.locator('p').first()).toHaveText('Second nested paragraph')
      await expect(outer.locator(':scope > p')).toHaveText(before)
      await expect(handle).toBeFocused()
      await handle.press('Space')
      await page.keyboard.press('Escape')
      await expect(handle).toBeFocused()
      await expect(outer.locator(':scope > p')).toHaveText(before)

      await nested.locator('p').last().click()
      await nested.press('End')
      await nested.press('Enter')
      await nestedField.locator('.toolbar-popup__dropdown-blocks').click()
      await page.locator('.toolbar-popup__dropdown-item[data-item-key="block-callout"]').click()
      const callout = nestedField.locator('.collapsible').first()

      await callout.locator('.section-title__input').fill('Nested callout')
      await callout.locator('input[name="text"]').fill('Keep this value')
      const outerOrder = await outer
        .locator(':scope > *')
        .evaluateAll((nodes) => nodes.map((node) => node.tagName))
      const drag = callout.locator('.collapsible__drag')

      await drag.hover()
      const source = (await drag.boundingBox())!
      const target = (await nested.locator('p').first().boundingBox())!

      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
      await page.mouse.down()
      await page.mouse.move(target.x + 40, target.y + 2, { steps: 10 })
      await page.mouse.move(target.x + 40, target.y + 2)
      await page.mouse.up()
      await expect(
        nested.locator(':scope > :not([data-lexical-decorator-boundary])').first(),
      ).toContainText('Callout')
      await expect(nested.locator(':scope > p')).toHaveText([
        'Second nested paragraph',
        'First nested paragraph',
        '',
      ])
      await expect(callout.locator('.section-title__input')).toHaveValue('Nested callout')
      await expect(callout.locator('input[name="text"]')).toHaveValue('Keep this value')
      await expect(outer.locator(':scope > p')).toHaveText(before)
      expect(
        await outer.locator(':scope > *').evaluateAll((nodes) => nodes.map((node) => node.tagName)),
      ).toEqual(outerOrder)
    })

    for (const kind of ['Array', 'Blocks'] as const) {
      test(`should drop a keyboard-dragged ${kind} row at its new position`, async () => {
        // PYLD-3628

        // Additional coverage for PYLD-3625
        const { firstRowLabel, handle, rows, values } = await openDragReorderField({
          kind,
          page,
          postsURL,
          rowCount: 3,
        })

        const label = kind === 'Blocks' ? `01 ${firstRowLabel}` : firstRowLabel
        const status = page.getByRole('status')

        await handle.focus()
        await page.keyboard.press('Space')
        await expect(handle).toHaveAttribute('aria-pressed', 'true')
        await expect(status.filter({ hasText: /picked up/i })).toHaveText(
          `${label} picked up. Position 1 of 3.`,
        )
        const overlay = page.locator('.drag-overlay-preview')

        await expect(overlay).toBeVisible()
        expect(await overlay.ariaSnapshot()).toBe('')
        await waitForKeyboardDragActivation({ page })
        await overlay.locator('.collapsible__drag').focus()
        await expect(handle).toBeFocused()
        for (const [key, direction, position] of [
          ['ArrowDown', 'Move Down', 2],
          ['ArrowDown', 'Move Down', 3],
          ['ArrowDown', 'Move Down', 3],
          ['ArrowUp', 'Move Up', 2],
        ] as const) {
          await page.keyboard.press(key)
          await expect(status.filter({ hasText: label })).toHaveText(
            `${label}: ${direction}. Position ${position} of 3.`,
          )
        }
        await page.keyboard.press('Space')
        await expect(status.filter({ hasText: /dropped/i })).toHaveText(
          `${label} dropped. Position 2 of 3.`,
        )
        await expect(values.nth(0)).toHaveValue('Second drag row')
        await expect(values.nth(1)).toHaveValue('First drag row')
        await expect(values.nth(2)).toHaveValue('Third drag row')
        const movedHandle = rows.nth(1).getByRole('button', { name: /drag to reorder/i })
        const movedLabel = (await rows.nth(1).locator('.collapsible__header-wrap').innerText())
          .trim()
          .replace(/\s+/g, ' ')

        await expect(movedHandle).toBeFocused()
        await expect(overlay).toHaveCount(0)
        await page.keyboard.press('Space')
        await expect(status.filter({ hasText: /picked up/i })).toHaveText(
          `${movedLabel} picked up. Position 2 of 3.`,
        )
        await waitForKeyboardDragActivation({ page })
        await page.keyboard.press('ArrowUp')
        await expect(status.filter({ hasText: /move up/i })).toHaveText(
          `${movedLabel}: Move Up. Position 1 of 3.`,
        )
        await page.keyboard.press('Space')
        await expect(status.filter({ hasText: /dropped/i })).toHaveText(
          `${movedLabel} dropped. Position 1 of 3.`,
        )
        await expect(values.nth(0)).toHaveValue('First drag row')
        await expect(values.nth(1)).toHaveValue('Second drag row')
        await expect(values.nth(2)).toHaveValue('Third drag row')
        await expect(handle).toBeFocused()
        await expect(page.locator('body')).not.toHaveClass(/is-dragging/)
      })

      test(`should cancel ${kind} keyboard dragging after moving in both directions`, async () => {
        // Additional coverage for PYLD-3625 and PYLD-3626
        const { handle, values } = await openDragReorderField({ kind, page, postsURL })
        const status = page.getByRole('status')

        await handle.focus()
        await page.keyboard.press('Enter')
        await expect(handle).toHaveAttribute('aria-pressed', 'true')
        await waitForKeyboardDragActivation({ page })
        await page.keyboard.press('Meta+ArrowDown')
        await expect(status.filter({ hasText: /position 2 of 2/i })).toContainText(/move down/i)
        await page.keyboard.press('Meta+ArrowUp')
        await expect(status.filter({ hasText: /position 1 of 2/i })).toContainText(/move up/i)
        await page.keyboard.press('Escape')
        await expect(status.filter({ hasText: /cancelled/i })).toBeVisible()
        await expect(values.nth(0)).toHaveValue('First drag row')
        await expect(values.nth(1)).toHaveValue('Second drag row')
        await expect(handle).toBeFocused()
        await expect(handle).not.toHaveAttribute('aria-pressed', 'true')
        await expect(page.locator('body')).not.toHaveClass(/is-dragging/)
      })

      test(`should retain pointer dragging for ${kind} rows`, async () => {
        // Additional coverage for the shared drag controls
        const { handle, rows, values } = await openDragReorderField({ kind, page, postsURL })
        await handle.scrollIntoViewIfNeeded()
        const source = (await handle.boundingBox())!
        const target = (await rows.nth(1).boundingBox())!

        await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
        await page.mouse.down()
        await page.mouse.move(source.x + source.width / 2, target.y + target.height / 2, {
          steps: 10,
        })
        await expect(
          page.getByRole('status').filter({ hasText: /position 2 of 2/i }),
        ).toContainText(/move down/i)
        await page.mouse.up()
        await expect(values.nth(0)).toHaveValue('Second drag row')
        await expect(values.nth(1)).toHaveValue('First drag row')
        await expect(page.locator('body')).not.toHaveClass(/is-dragging/)
      })
    }
    test(
      'should retain layout control focus after saving each keyboard selection',
      { tag: ['@admin-navigation'] },
      async () => {
        await page.goto(postsURL.list)

        const table = page.getByRole('radio', { name: 'Table', exact: true })
        const grid = page.getByRole('radio', { name: 'Grid', exact: true })
        const serverProvider = page.locator('.custom-provider-server')

        await expect(table).toBeVisible()

        const resetLayout = async () => {
          if (await table.isChecked()) {
            return
          }

          const renderID = await serverProvider.getAttribute('data-render-id')
          const saved = page.waitForResponse(
            (response) =>
              response.url().includes('/payload-preferences/collection-posts') &&
              response.request().method() === 'POST',
          )

          await table.check()
          await saved
          await expect(serverProvider).not.toHaveAttribute('data-render-id', renderID!)
        }

        await resetLayout()
        await expect(page.locator('.custom-provider')).toHaveCount(1)
        await expect(page.locator('.custom-provider-server')).toContainText('payload: true')
        const originalTable = await table.elementHandle()
        const originalGroup = await page.getByRole('radiogroup', { name: 'Layout' }).elementHandle()
        const originalNavigation = await page.locator('.nav').elementHandle()

        try {
          await table.focus()

          for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowLeft']) {
            const selected = key === 'ArrowRight' ? grid : table
            const renderID = await serverProvider.getAttribute('data-render-id')
            const saved = page.waitForResponse(
              (response) =>
                response.url().includes('/payload-preferences/collection-posts') &&
                response.request().method() === 'POST',
            )

            await page.keyboard.press(key)
            await saved
            // Selection is optimistic; focus must survive the subsequent server refresh too.
            await expect(serverProvider).not.toHaveAttribute('data-render-id', renderID!)
            await expect(selected).toBeChecked()
            await expect(selected).toBeFocused()
            await expect
              .poll(() => originalTable.evaluate((element) => element.isConnected))
              .toBe(true)
            await expect
              .poll(() => originalGroup.evaluate((element) => element.isConnected))
              .toBe(true)
            await expect
              .poll(() => originalNavigation.evaluate((element) => element.isConnected))
              .toBe(true)
          }

          await table.press('Tab')
          await expect(table).not.toBeFocused()
        } finally {
          await originalTable.dispose()
          await originalGroup.dispose()
          await originalNavigation.dispose()
          await resetLayout()
        }
      },
    )

    test(
      'should recover from an empty collection search using the keyboard',
      { tag: ['@a11y-workflow', '@admin-navigation', '@collection-navigation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPosts({
          action: async (posts) => {
            const query = new URLSearchParams({
              sort: 'title',
              'where[id][in]': posts.map(({ id }) => id).join(','),
            })
            await workflowPage.goto(postsURL.list + '?' + query.toString())
            const grid = workflowPage.getByRole('grid', { name: 'Posts', exact: true })
            await expect(grid.locator('tbody .cell-title')).toHaveText(
              posts.map(({ title }) => title),
            )
            const search = workflowPage.getByRole('textbox', { name: 'Search', exact: true })
            await tabToWorkflowControl({ control: search, page: workflowPage })
            await workflowPage.keyboard.type('no-result-' + randomUUID())
            await expect(workflowPage.locator('.no-results__title')).toHaveText('No Results.')
            await expect(search).toBeFocused()
            await workflowPage.keyboard.press('ControlOrMeta+A')
            await workflowPage.keyboard.press('Backspace')
            await expect(grid.locator('tbody tr')).toHaveCount(posts.length)
            await expect(grid.locator('tbody .cell-title')).toHaveText(
              posts.map(({ title }) => title),
            )
            await expect(search).toBeFocused()
            await expect(workflowPage.locator('.no-results__title')).toBeHidden()
          },
          labels: ['Alpha', 'Bravo'],
          page: workflowPage,
          serverURL,
        })
      },
    )

    test(
      'should sort and paginate collection results using the keyboard',
      { tag: ['@a11y-workflow', '@admin-navigation', '@collection-navigation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPosts({
          action: async (posts) => {
            const query = new URLSearchParams({
              limit: '1',
              sort: '-title',
              'where[id][in]': posts.map(({ id }) => id).join(','),
            })
            await workflowPage.goto(postsURL.list + '?' + query.toString())
            const grid = workflowPage.getByRole('grid', { name: 'Posts', exact: true })
            await expect(grid.locator('tbody .cell-title')).toHaveText(posts[2].title)
            await enterWorkflowGrid({ grid, page: workflowPage })
            const ascending = grid
              .locator('#heading-title')
              .getByRole('button', { name: /ascending/i })
            await arrowToWorkflowItem({ item: ascending, key: 'ArrowRight', page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(grid.locator('#heading-title')).toHaveAttribute('aria-sort', 'ascending')
            await expect(grid.locator('tbody .cell-title')).toHaveText(posts[0].title)
            const next = workflowPage.getByRole('button', { name: 'Next table page', exact: true })
            await tabToWorkflowControl({ control: next, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(grid.locator('tbody .cell-title')).toHaveText(posts[1].title)
            await expect(
              workflowPage.getByRole('textbox', { name: 'Go to table page', exact: true }),
            ).toHaveValue('2')
            const previous = workflowPage.getByRole('button', {
              name: 'Previous table page',
              exact: true,
            })
            await tabToWorkflowControl({ control: previous, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(grid.locator('tbody .cell-title')).toHaveText(posts[0].title)
            await expect(previous).toBeDisabled()
          },
          labels: ['Alpha', 'Bravo', 'Charlie'],
          page: workflowPage,
          serverURL,
        })
      },
    )

    test(
      'should save a global using the keyboard and retain it after reload',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        const endpoint = `${serverURL}/api/globals/workflow-menu`
        const original = await workflowPage.request.get(endpoint)
        await expect(original).toBeOK()
        const { globalText } = await original.json()
        const value = `Accessibility workflow global ${randomUUID()}`
        try {
          await workflowPage.goto(`${serverURL}/admin/globals/workflow-menu`)
          await waitForFormReady(workflowPage)
          const input = workflowPage.getByRole('textbox', { name: 'Global Text', exact: true })
          await tabToWorkflowControl({ control: input, page: workflowPage })
          await workflowPage.keyboard.press('ControlOrMeta+A')
          await workflowPage.keyboard.type(value)
          const save = workflowPage.getByRole('button', { name: 'Save', exact: true })
          await tabToWorkflowControl({ control: save, direction: 'Shift+Tab', page: workflowPage })
          await workflowPage.keyboard.press('Enter')
          await expect
            .poll(async () => (await (await workflowPage.request.get(endpoint)).json()).globalText)
            .toBe(value)
          await workflowPage.reload()
          await expect(input).toHaveValue(value)
        } finally {
          await expect(
            await workflowPage.request.post(endpoint, { data: { globalText: globalText ?? '' } }),
          ).toBeOK()
        }
      },
    )

    test(
      'should persist array row changes made using the keyboard',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id }) => {
            const add = workflowPage.locator('#field-items .array-field__add-row')
            await expect(add).toHaveAccessibleName(/add/i)
            for (const label of ['Keep this item', 'Remove this item']) {
              await tabToWorkflowControl({ control: add, page: workflowPage })
              await workflowPage.keyboard.press('Enter')
              const row = workflowPage.locator('#field-items .array-field__row').last()
              await expectFocusInside({ container: row, page: workflowPage })
              const input = row.getByRole('textbox', { name: 'Label', exact: true })
              await tabToWorkflowControl({ control: input, page: workflowPage })
              await workflowPage.keyboard.type(label)
            }
            const second = workflowPage.locator('#field-items .array-field__row').nth(1)
            const actions = second.locator('.array-actions__button')
            await tabToWorkflowControl({
              control: actions,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            const remove = workflowPage.getByRole('menuitem', { name: 'Remove', exact: true })
            await arrowToWorkflowItem({ item: remove, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(workflowPage.locator('#field-items .array-field__row')).toHaveCount(1)
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })
            await tabToWorkflowControl({
              control: publish,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expect
              .poll(async () =>
                (
                  await (await workflowPage.request.get(`${serverURL}/api/posts/${id}`)).json()
                ).items?.map((item: { label: string }) => item.label),
              )
              .toEqual(['Keep this item'])
            await workflowPage.reload()
            await expect(workflowPage.locator('#field-items .array-field__row')).toHaveCount(1)
            await expect(
              workflowPage
                .locator('#field-items')
                .getByRole('textbox', { name: 'Label', exact: true }),
            ).toHaveValue('Keep this item')
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should select and remove an existing image using the keyboard and persist both changes',
      { tag: ['@a11y-workflow', '@media', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        const media = await createMediaFixture({ page: workflowPage, serverURL })
        try {
          await withWorkflowPost({
            action: async ({ id }) => {
              const field = workflowPage.locator('#field-featuredImage')
              const choose = field.getByRole('button', {
                name: 'Choose from existing',
                exact: true,
              })
              await tabToWorkflowControl({ control: choose, page: workflowPage })
              await workflowPage.keyboard.press('Enter')
              const drawer = workflowPage.locator('.list-drawer:visible')
              await expectFocusInside({ container: drawer, page: workflowPage })
              const image = drawer.getByRole('button', {
                name: new RegExp(media.filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
              })
              await tabToWorkflowControl({ control: image, page: workflowPage })
              await workflowPage.keyboard.press('Enter')
              await expect(drawer).toBeHidden()
              await expect(field).toContainText(media.filename)
              const publish = workflowPage.getByRole('button', {
                name: /^Publish(?: in English)?$/,
              })
              await tabToWorkflowControl({
                control: publish,
                direction: 'Shift+Tab',
                page: workflowPage,
              })
              await workflowPage.keyboard.press('Enter')
              await expect
                .poll(
                  async () =>
                    (
                      await (
                        await workflowPage.request.get(`${serverURL}/api/posts/${id}?depth=0`)
                      ).json()
                    ).featuredImage,
                )
                .toBe(media.id)
              await workflowPage.reload()
              await expect(field).toContainText(media.filename)
              const remove = field.getByRole('button', { name: /remove/i })
              await tabToWorkflowControl({ control: remove, page: workflowPage })
              await workflowPage.keyboard.press('Enter')
              await expect(field).not.toContainText(media.filename)
              await tabToWorkflowControl({
                control: publish,
                direction: 'Shift+Tab',
                page: workflowPage,
              })
              await workflowPage.keyboard.press('Enter')
              await expect
                .poll(
                  async () =>
                    (
                      await (
                        await workflowPage.request.get(`${serverURL}/api/posts/${id}?depth=0`)
                      ).json()
                    ).featuredImage,
                )
                .toBeNull()
              await workflowPage.reload()
              await expect(choose).toBeVisible()
            },
            page: workflowPage,
            postsURL,
            serverURL,
          })
        } finally {
          await cleanupModalMedia({ page: workflowPage })
        }
      },
    )

    test(
      'should cancel bulk deletion using the keyboard without changing either document',
      { tag: ['@a11y-workflow', '@trash', '@dialogs'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id: first }) => {
            await withWorkflowPost({
              action: async ({ id: second }) => {
                await openWorkflowBulkAction({
                  name: 'Delete',
                  ids: [first, second],
                  page: workflowPage,
                  postsURL,
                })
                const dialog = workflowPage.getByRole('dialog', { name: /confirm deletion/i })
                await expectFocusInside({ container: dialog, page: workflowPage })
                await expect(dialog).toContainText('2 Posts')
                const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
                await tabToWorkflowControl({ control: cancel, page: workflowPage })
                await workflowPage.keyboard.press('Enter')
                await expect(dialog).toBeHidden()
                await expect(
                  workflowPage
                    .locator('.list-selection')
                    .getByRole('button', { name: 'Delete', exact: true }),
                ).toBeFocused()
                for (const id of [first, second]) {
                  const response = await workflowPage.request.get(`${serverURL}/api/posts/${id}`)
                  await expect(response).toBeOK()
                  expect((await response.json()).deletedAt ?? null).toBeNull()
                }
              },
              page: workflowPage,
              postsURL,
              serverURL,
            })
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should bulk trash and restore documents using the keyboard',
      { tag: ['@a11y-workflow', '@trash', '@dialogs'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id: first }) => {
            await withWorkflowPost({
              action: async ({ id: second }) => {
                const ids = [first, second]
                await openWorkflowBulkAction({ name: 'Delete', ids, page: workflowPage, postsURL })
                const dialog = workflowPage.getByRole('dialog', { name: /confirm deletion/i })
                await expectFocusInside({ container: dialog, page: workflowPage })
                await expect(
                  dialog.getByRole('checkbox', { name: 'Skip trash and delete permanently' }),
                ).not.toBeChecked()
                await tabToWorkflowControl({
                  control: dialog.getByRole('button', { name: 'Confirm', exact: true }),
                  page: workflowPage,
                })
                await workflowPage.keyboard.press('Enter')
                await expect(dialog).toBeHidden()
                for (const id of ids) {
                  await expect
                    .poll(
                      async () =>
                        (
                          await (
                            await workflowPage.request.get(
                              `${serverURL}/api/posts/${id}?trash=true`,
                            )
                          ).json()
                        ).deletedAt,
                    )
                    .toEqual(expect.any(String))
                }
                await openWorkflowBulkAction({
                  name: 'Restore',
                  ids,
                  page: workflowPage,
                  postsURL,
                  trash: true,
                })
                const restoration = workflowPage.getByRole('dialog', {
                  name: 'Confirm restoration',
                  exact: true,
                })
                await expectFocusInside({ container: restoration, page: workflowPage })
                await expect(restoration).toContainText('2 Posts')
                await tabToWorkflowControl({
                  control: restoration.getByRole('button', { name: 'Confirm', exact: true }),
                  page: workflowPage,
                })
                await workflowPage.keyboard.press('Enter')
                await expect(restoration).toBeHidden()
                for (const id of ids) {
                  await expect
                    .poll(async () => {
                      const response = await workflowPage.request.get(
                        `${serverURL}/api/posts/${id}?draft=true`,
                      )
                      await expect(response).toBeOK()
                      const doc = await response.json()
                      return { deletedAt: doc.deletedAt, status: doc._status }
                    })
                    .toEqual({ deletedAt: null, status: 'draft' })
                }
                await workflowPage.goto(`${postsURL.list}?where[id][in]=${ids.join(',')}`)
                await expect(
                  workflowPage
                    .getByRole('grid', { name: 'Posts', exact: true })
                    .locator('tbody tr'),
                ).toHaveCount(2)
              },
              page: workflowPage,
              postsURL,
              serverURL,
            })
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should permanently delete a document only after keyboard confirmation and explicit opt-in',
      { tag: ['@a11y-workflow', '@trash', '@dialogs'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPosts({
          action: async ([sentinel, doc]) => {
            await workflowPage.goto(postsURL.edit(doc.id))
            await waitForFormReady(workflowPage)
            const { dialog } = await openWorkflowDeleteDialog({ page: workflowPage })
            const permanent = dialog.getByRole('checkbox', {
              name: 'Skip trash and delete permanently',
            })
            await expect(permanent).not.toBeChecked()
            await tabToWorkflowControl({ control: permanent, page: workflowPage })
            await workflowPage.keyboard.press('Space')
            await expect(permanent).toBeChecked()
            await expect(
              await workflowPage.request.get(`${serverURL}/api/posts/${doc.id}`),
            ).toBeOK()
            await tabToWorkflowControl({
              control: dialog.getByRole('button', { name: 'Confirm', exact: true }),
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expect(dialog).toBeHidden()
            await expect
              .poll(async () =>
                (
                  await workflowPage.request.get(`${serverURL}/api/posts/${doc.id}?trash=true`)
                ).status(),
              )
              .toBe(404)
            await expect(
              await workflowPage.request.get(`${serverURL}/api/posts/${sentinel.id}`),
            ).toBeOK()
          },
          labels: ['Sentinel', 'Delete'],
          page: workflowPage,
          serverURL,
        })
      },
    )

    test(
      'should persist keyboard changes to a select and rich-text field',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const select = workflowPage.locator('#field-accessibilitySelect')
            const input = select.getByRole('combobox')
            const text = `${title} rich text`

            await tabToWorkflowControl({ control: input, page: workflowPage })
            await workflowPage.keyboard.type('Value Two')
            await expect(
              workflowPage.getByRole('option', { name: 'Value Two', exact: true }),
            ).toBeVisible()
            await workflowPage.keyboard.press('ArrowDown')
            await workflowPage.keyboard.press('Enter')
            await expect(select.locator('.rs__single-value')).toHaveText('Value Two')
            const editor = workflowPage.locator(
              '[data-field-path="content"] [contenteditable="true"]',
            )

            await tabToWorkflowControl({ control: editor, page: workflowPage })
            await workflowPage.keyboard.press('ControlOrMeta+A')
            await workflowPage.keyboard.type(text)
            await expect(editor).toContainText(text)
            await expect(editor).toHaveAccessibleDescription(/Press Escape, then Tab or Shift\+Tab/)
            await workflowPage.keyboard.press('Escape')
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })

            await tabToWorkflowControl({
              control: publish,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expect
              .poll(async () => {
                const response = await workflowPage.request.get(
                  `${serverURL}/api/posts/${id}?depth=0`,
                )
                const doc = await response.json()

                return {
                  containsText: JSON.stringify(doc.content).includes(text),
                  select: doc.accessibilitySelect,
                }
              })
              .toEqual({ containsText: true, select: 'two' })
            await workflowPage.reload()
            await expect(select.locator('.rs__single-value')).toHaveText('Value Two')
            await expect(editor).toContainText(text)
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should log out using the keyboard and protect document routes afterward',
      { tag: ['@a11y-workflow', '@auth'] },
      async ({ page: workflowPage }) => {
        await disableWorkflowAutoLogin({ page: workflowPage, serverURL })
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin`)
        const account = workflowPage.locator('.user-menu__trigger')

        await tabToWorkflowControl({ control: account, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        const logout = workflowPage.getByRole('menuitem', { name: 'Log out', exact: true })

        await arrowToWorkflowItem({ item: logout, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage).toHaveURL(`${serverURL}/admin/login`)
        await expect(workflowPage.getByLabel('Email')).toBeVisible()
        await expect
          .poll(async () => {
            const session = await workflowPage.request.get(`${serverURL}/api/users/me`, {
              headers: { DisableAutologin: 'true' },
            })

            return (await session.json()).user
          })
          .toBeNull()
        await workflowPage.goto(postsURL.create)
        await expect(workflowPage).toHaveURL(/\/admin\/login(?:\?|$)/)
        await expect(workflowPage.getByLabel('Password', { exact: true })).toBeVisible()
        await expect(workflowPage.locator('#field-title')).toHaveCount(0)
      },
    )

    test(
      'should navigate from the sidebar to a collection using only the keyboard',
      { tag: ['@a11y-workflow', '@admin-navigation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin`)
        const navigation = workflowPage.locator('aside.nav')
        const collections = navigation.getByRole('tab', { name: 'Collections', exact: true })
        const activeTab = navigation.getByRole('tab', { selected: true })
        const folders = navigation.getByRole('tab', { name: 'Folders', exact: true })

        await tabToWorkflowControl({ control: activeTab, page: workflowPage })
        await arrowToWorkflowItem({ item: folders, key: 'ArrowRight', page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(folders).toHaveAttribute('aria-selected', 'true')
        await arrowToWorkflowItem({ item: collections, key: 'ArrowLeft', page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(collections).toHaveAttribute('aria-selected', 'true')
        const posts = workflowPage.locator('#nav-posts')

        // Sidebar disclosure is a persisted user preference.
        if (!(await posts.isVisible())) {
          const group = navigation.getByRole('button', { name: 'Collections', exact: true })

          await tabToWorkflowControl({ control: group, page: workflowPage })
          await workflowPage.keyboard.press('Enter')
        }
        await tabToWorkflowControl({ control: posts, page: workflowPage })
        await expect(posts).toHaveAccessibleName('Posts')
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage).toHaveURL(
          (url) => url.origin === serverURL && url.pathname === '/admin/collections/posts',
        )
        await expect(posts).toHaveAttribute('aria-current', 'page')
        await expect(workflowPage.getByRole('grid', { name: 'Posts', exact: true })).toBeVisible()
      },
    )

    test(
      'should create a draft through the keyboard and retain it after reload',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        const title = `Accessibility workflow create ${randomUUID()}`

        try {
          await workflowPage.goto(`${postsURL.list}?locale=en&search=`)
          const create = workflowPage.getByRole('link', { name: 'Create New', exact: true })

          await tabToWorkflowControl({ control: create, page: workflowPage })
          await workflowPage.keyboard.press('Enter')
          await expect(workflowPage).toHaveURL(/\/posts\/create(?:\?|$)/)
          await expect(workflowPage.locator('.collection-edit')).toBeVisible()
          await waitForFormReady(workflowPage)
          const input = workflowPage.getByRole('textbox', { name: /^Title\b/ })

          await tabToWorkflowControl({ control: input, page: workflowPage })
          await workflowPage.keyboard.type(title)
          const save = workflowPage.getByRole('button', { name: 'Save Draft', exact: true })

          await tabToWorkflowControl({ control: save, direction: 'Shift+Tab', page: workflowPage })
          const saved = workflowPage.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === '/api/posts' &&
              response.request().method() === 'POST',
          )

          await workflowPage.keyboard.press('Enter')
          const response = await saved

          await expect.poll(() => response.ok()).toBe(true)
          const { doc } = await response.json()

          await expect(workflowPage).toHaveURL(new RegExp(`/posts/${doc.id}(?:\\?|$)`))
          await expectPersistedWorkflowPost({
            id: doc.id,
            draft: true,
            page: workflowPage,
            serverURL,
            status: 'draft',
            title,
          })
          await workflowPage.reload()
          await expect(input).toHaveValue(title)
        } finally {
          await deleteWorkflowPostsByTitle({ page: workflowPage, serverURL, title })
        }
      },
    )

    test(
      'should publish an existing draft using the keyboard',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })

            await tabToWorkflowControl({ control: publish, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expectPersistedWorkflowPost({
              id,
              page: workflowPage,
              serverURL,
              status: 'published',
              title,
            })
            await workflowPage.reload()
            await expect(workflowPage.getByLabel(/^Title\b/)).toHaveValue(title)
          },
          initialStatus: 'draft',
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should select a related post by keyboard and persist the relationship',
      { tag: ['@a11y-workflow', '@document-editing', '@relationships'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPosts({
          action: async ([related, { id }]) => {
            await workflowPage.goto(postsURL.edit(id))
            await waitForFormReady(workflowPage)
            const field = workflowPage.locator('#field-relatedPost')
            const input = field.getByRole('combobox')

            await tabToWorkflowControl({ control: input, page: workflowPage })
            await expect(input).toHaveAccessibleName('Related Post')
            await workflowPage.keyboard.type(related.title)
            const option = workflowPage.getByRole('option', {
              name: related.title,
              exact: true,
            })

            await expect(option).toBeVisible()
            await workflowPage.keyboard.press('ArrowDown')
            await workflowPage.keyboard.press('Enter')
            await expect(field.locator('.rs__single-value')).toHaveText(related.title)
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })

            await tabToWorkflowControl({
              control: publish,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expect
              .poll(async () => {
                const response = await workflowPage.request.get(
                  `${serverURL}/api/posts/${id}?depth=1`,
                )
                const doc = await response.json()

                return doc.relatedPost?.title
              })
              .toBe(related.title)
            await workflowPage.reload()
            await expect(field.locator('.rs__single-value')).toHaveText(related.title)
          },
          labels: ['Related', 'Editor'],
          page: workflowPage,
          serverURL,
        })
      },
    )

    test(
      'should recover from required alternative text and save an image using the keyboard',
      { tag: ['@a11y-workflow', '@media', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        const alt = `Accessibility workflow media ${randomUUID()}`

        try {
          await workflowPage.goto(`${serverURL}/admin/collections/media/create`)
          await chooseWorkflowUpload({ page: workflowPage })
          const input = workflowPage.getByLabel(/^Alt\b/)

          await tabToWorkflowControl({ control: input, page: workflowPage })
          await workflowPage.keyboard.press('ControlOrMeta+A')
          await workflowPage.keyboard.press('Backspace')
          const save = workflowPage.getByRole('button', { name: 'Save', exact: true })

          await tabToWorkflowControl({ control: save, direction: 'Shift+Tab', page: workflowPage })
          await workflowPage.keyboard.press('Enter')
          const error = workflowPage
            .locator('.field-type')
            .filter({ has: input })
            .getByRole('tooltip')

          await expect(error).toBeVisible()
          await expect(error).toContainText(/required/i)
          await expect(input).toHaveAttribute('aria-invalid', 'true')
          await expect(input).toHaveAccessibleDescription((await error.innerText()).trim())
          await expect(workflowPage.locator('.file-manager__selected-preview')).toBeVisible()
          await tabToWorkflowControl({ control: input, page: workflowPage })
          await workflowPage.keyboard.type(alt)
          await tabToWorkflowControl({ control: save, direction: 'Shift+Tab', page: workflowPage })
          const saved = workflowPage.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === '/api/media' &&
              response.request().method() === 'POST',
          )

          await workflowPage.keyboard.press('Enter')
          const response = await saved

          await expect.poll(() => response.ok()).toBe(true)
          const { doc } = await response.json()

          await expect(workflowPage).toHaveURL(new RegExp(`/media/${doc.id}(?:\\?|$)`))
          await expect
            .poll(async () => {
              const result = await workflowPage.request.get(`${serverURL}/api/media/${doc.id}`)
              const data = await result.json()

              return { alt: data.alt, mimeType: data.mimeType }
            })
            .toEqual({ alt, mimeType: 'image/png' })
          await workflowPage.reload()
          await expect(input).toHaveValue(alt)
        } finally {
          const result = await workflowPage.request.get(`${serverURL}/api/media`, {
            params: { 'where[alt][equals]': alt },
          })

          for (const doc of (await result.json()).docs) {
            await expect(
              await workflowPage.request.delete(`${serverURL}/api/media/${doc.id}`),
            ).toBeOK()
          }
        }
      },
    )

    test(
      'should cancel a pending upload by keyboard and allow another selection',
      { tag: ['@a11y-workflow', '@media'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin/collections/media/create`)
        const requests: string[] = []

        workflowPage.on('request', (request) => {
          if (new URL(request.url()).pathname === '/api/media' && request.method() === 'POST') {
            requests.push(request.url())
          }
        })
        await chooseWorkflowUpload({ page: workflowPage })
        const cancel = workflowPage.locator('.file-manager__remove')

        await tabToWorkflowControl({ control: cancel, page: workflowPage })
        await expect(cancel).toHaveAccessibleName(/cancel|remove/i)
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage.locator('.file-manager__selected-preview')).toBeHidden()
        const select = workflowPage.getByRole('button', { name: /select.*file/i })

        await tabToWorkflowControl({ control: select, page: workflowPage })
        await expect(select).toBeFocused()
        await chooseWorkflowUpload({ page: workflowPage })
        await expect(workflowPage.locator('.file-manager__selected-preview')).toBeVisible()
        await tabToWorkflowControl({ control: cancel, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage.locator('.file-manager__selected-preview')).toBeHidden()
        await expect.poll(() => requests).toHaveLength(0)
      },
    )

    test(
      'should trash and restore a post using only the keyboard',
      { tag: ['@a11y-workflow', '@trash', '@dialogs'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const { dialog } = await openWorkflowDeleteDialog({ page: workflowPage })
            const confirm = dialog.getByRole('button', { name: 'Confirm', exact: true })

            await tabToWorkflowControl({ control: confirm, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(dialog).toBeHidden()
            await expect(workflowPage).toHaveURL(
              (url) => url.origin === serverURL && url.pathname === '/admin/collections/posts',
            )
            await expect
              .poll(async () => {
                const response = await workflowPage.request.get(
                  `${serverURL}/api/posts/${id}?trash=true`,
                )

                return (await response.json()).deletedAt
              })
              .toEqual(expect.any(String))
            await workflowPage.goto(postsURL.trashEdit(id))
            const restore = workflowPage.getByRole('button', { name: 'Restore', exact: true })

            await tabToWorkflowControl({ control: restore, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            const restoration = workflowPage.getByRole('dialog', {
              name: 'Confirm restoration',
              exact: true,
            })

            await expectFocusInside({ container: restoration, page: workflowPage })
            await expect(restoration).toContainText(title)
            await tabToWorkflowControl({
              control: restoration.getByRole('button', { name: 'Confirm', exact: true }),
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expect(restoration).toBeHidden()
            await expect(workflowPage.locator('.trash-banner')).toBeHidden()
            await expectPersistedWorkflowPost({
              id,
              draft: true,
              page: workflowPage,
              serverURL,
              status: 'draft',
              title,
            })
            await expect
              .poll(async () => {
                const response = await workflowPage.request.get(
                  `${serverURL}/api/posts/${id}?draft=true`,
                )

                return (await response.json()).deletedAt
              })
              .toBeNull()
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should complete sign-in using only the keyboard',
      { tag: ['@a11y-workflow', '@sign-in', '@auth'] },
      async ({ page: signInPage }) => {
        await prepareSignInPage({ page: signInPage, serverURL })
        const email = signInPage.getByRole('textbox', { name: 'Email', exact: true })
        const password = signInPage.getByLabel('Password', { exact: true })
        const submit = signInPage.getByRole('button', { name: 'Login', exact: true })

        await tabToSignInControl({ control: email, page: signInPage })
        await signInPage.keyboard.type(devUser.email)
        await signInPage.keyboard.press('Tab')
        await expect(password).toBeFocused()
        await signInPage.keyboard.type(devUser.password)
        await tabToSignInControl({ control: submit, page: signInPage })
        await signInPage.keyboard.press('Enter')

        await expect(signInPage).toHaveURL(formatAdminURL({ adminRoute: '/admin', serverURL }))
        await expect(signInPage.locator('.dashboard')).toBeVisible()
      },
    )

    test(
      'should search a collection and open a document using only the keyboard',
      {
        tag: ['@a11y-workflow', '@collection-navigation', '@admin-navigation'],
      },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            await workflowPage.goto(`${postsURL.list}?groupBy=&search=`)
            const search = workflowPage.getByRole('textbox', { name: 'Search', exact: true })

            await tabToWorkflowControl({ control: search, page: workflowPage })
            await workflowPage.keyboard.type(title)
            const grid = workflowPage.getByRole('grid', { name: 'Posts', exact: true })
            const result = grid.locator('tbody .cell--linked').first()

            await expect(grid.locator('tbody tr')).toHaveCount(1)
            await expect(result).toHaveText(title)
            await expect(search).toBeFocused()
            await tabToWorkflowControl({ control: result, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(workflowPage).toHaveURL(postsURL.edit(id))
            await expect(workflowPage.getByRole('textbox', { name: /^Title\b/ })).toHaveValue(title)
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should edit and save a document using only the keyboard',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const input = workflowPage.getByLabel(/^Title\b/)
            const updatedTitle = `${title} edited`

            await tabToWorkflowControl({ control: input, page: workflowPage })
            await workflowPage.keyboard.press('ControlOrMeta+A')
            await workflowPage.keyboard.type(updatedTitle)
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })

            await tabToWorkflowControl({
              control: publish,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expectPersistedWorkflowPost({
              id,
              page: workflowPage,
              serverURL,
              title: updatedTitle,
            })
            await workflowPage.reload()
            await expect(input).toHaveValue(updatedTitle)
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should increase and decrease Number and Point values with arrow keys',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3574
        await gotoCreatePost({ page, postsURL })
        for (const name of ['Quantity', 'Location - Longitude', 'Location - Latitude']) {
          const input = page.getByRole('spinbutton', { name, exact: true })

          await input.fill('10')
          await input.press('ArrowUp')
          await expect(input).toHaveValue('11')
          await input.press('ArrowDown')
          await expect(input).toHaveValue('10')
          await expect(input).toBeFocused()
          await input.press('Tab')
          await expect(input).not.toBeFocused()
        }
      },
    )
    test(
      'should navigate the whole rich-text toolbar with arrow keys and one Tab stop',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3829
        await gotoCreatePost({ page, postsURL })
        const field = page.locator('[data-field-path="content"]')
        const editor = field.locator('[contenteditable="true"]')

        await editor.fill('Toolbar navigation')
        for (const selector of ['.fixed-toolbar', '.inline-toolbar-popup']) {
          if (selector === '.inline-toolbar-popup') {
            await editor.fill('Toolbar navigation')
            await editor.press('ControlOrMeta+a')
          }

          const toolbar = field.locator(selector)
          const buttons = toolbar.locator('button:enabled')

          await expect(buttons.first()).toBeVisible()
          await expect(toolbar.locator('[data-button-key="indentDecrease"]')).toBeDisabled()
          const link = toolbar.locator('[data-button-key="link"]')

          if (selector === '.fixed-toolbar') {
            await expect(link).toBeDisabled()
          } else {
            await expect(link).toBeEnabled()
          }
          const count = await buttons.count()

          expect(count).toBeGreaterThan(2)
          await buttons.first().focus()
          for (let index = 1; index < count; index++) {
            await page.keyboard.press('ArrowRight')
            await expect(buttons.nth(index)).toBeFocused()
          }
          await page.keyboard.press('ArrowRight')
          await expect(buttons.first()).toBeFocused()
          await page.keyboard.press('ArrowLeft')
          await expect(buttons.last()).toBeFocused()
          await page.keyboard.press('Home')
          await expect(buttons.first()).toBeFocused()
          await page.keyboard.press('End')
          await expect(buttons.last()).toBeFocused()
          await expect(toolbar.locator('button[tabindex="0"]')).toHaveCount(1)
          await page.keyboard.press('Tab')
          await expect(toolbar.locator(':focus')).toHaveCount(0)
          if (selector === '.fixed-toolbar') {
            await page.keyboard.press('Escape')
            await page.keyboard.press('Shift+Tab')
            await expect(toolbar.locator(':focus')).toHaveCount(0)
            await expect(buttons.last()).toHaveAttribute('tabindex', '0')
            await page.keyboard.press('Tab')
            await expect(buttons.last()).toBeFocused()
          }
        }
      },
    )

    test(
      'should switch dashboard document tabs with keyboard and expose pressed states',
      { tag: ['@admin-navigation'] },
      async () => {
        await page.goto(`${serverURL}/admin`)
        const widget = page.locator('.activity-widget')
        const pinned = widget.getByRole('button', { name: 'Pinned', exact: true })
        const recents = widget.getByRole('button', { name: 'Recently viewed' })

        await pinned.focus()
        await pinned.press('Enter')
        await expect(pinned).toHaveAttribute('aria-pressed', 'true')
        await expect(widget.getByRole('button', { name: 'Recently viewed' })).toHaveAttribute(
          'aria-pressed',
          'false',
        )

        await recents.focus()
        await recents.press('Space')
        await expect(recents).toHaveAttribute('aria-pressed', 'true')
        await expect(widget.locator('.activity-widget__viewport')).toHaveAttribute(
          'aria-busy',
          'false',
        )
        await pinned.press('Enter')
        await expect(pinned).toHaveAttribute('aria-pressed', 'true')
        await expect(pinned).toBeFocused()
        await expectPaintedFocus({ page })
      },
    )

    test(
      'should open the dashboard pin picker by keyboard and restore focus after cancel or selection',
      { tag: ['@admin-navigation'] },
      async () => {
        test.slow()
        const testInfo = test.info()

        await page.goto(`${serverURL}/admin`)
        const widget = page.locator('.activity-widget')
        const opener = widget.getByRole('button', {
          name: 'Select Documents',
          exact: true,
          includeHidden: true,
        })
        const drawer = page.locator('.list-drawer.drawer--is-open')
        const document = (await (await page.request.get(`${serverURL}/api/posts?limit=1`)).json())
          .docs[0]
        const previousPins = await (
          await page.request.get(`${serverURL}/api/payload-preferences/pinned-documents`)
        ).json()

        dashboardCleanup.push(async () => {
          await page.request.post(`${serverURL}/api/payload-preferences/pinned-documents`, {
            data: { value: previousPins.value ?? { items: [] } },
          })
        })

        await widget.getByRole('button', { name: 'Pinned', exact: true }).click()
        await widget.locator('.activity-empty-state__icon').click()
        await expect(drawer).toHaveCount(0)
        await expect(opener).toHaveAttribute('aria-expanded', 'false')
        await expect(opener).toHaveAccessibleDescription(
          'No pinned documents Documents you pin will appear here',
        )
        const openerBox = await opener.boundingBox()

        expect(openerBox!.height).toBeGreaterThanOrEqual(24)
        expect(openerBox!.width).toBeGreaterThanOrEqual(24)
        await opener.focus()
        await expectPaintedFocus({ page })
        await opener.press('Enter')
        await expect(drawer).toBeVisible()
        await expect(opener).toHaveAttribute('aria-expanded', 'true')
        await expectFocusInside({ container: drawer, page })
        await page.keyboard.press('Shift+Tab')
        await expectFocusInside({ container: drawer, page })
        await page.keyboard.press('Tab')
        await expectFocusInside({ container: drawer, page })
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
        await expect(opener).toBeFocused()
        await expect(opener).toHaveAttribute('aria-expanded', 'false')
        await opener.press('Space')
        const collectionInput = drawer.locator('.list-header__select-collection input[type="text"]')

        await collectionInput.focus()
        await expect(collectionInput).toHaveAccessibleName('Select a Collection to Browse')
        await collectionInput.press('ArrowDown')
        await expect(
          getSelectMenu({ page }).getByText(
            /pinned documents|preferences|locked documents|LLM instructions/i,
          ),
        ).toHaveCount(0)
        await expect(getSelectMenu({ page }).getByRole('option', { name: /folder/i })).toHaveCount(
          0,
        )
        await collectionInput.fill('Post')
        await collectionInput.press('ArrowDown')
        await collectionInput.press('Enter')
        await expect(
          drawer.getByRole('button', { name: document.title, exact: true }),
        ).toBeVisible()
        const results = await runAxeScan({
          include: ['.list-drawer.drawer--is-open'],
          page,
          testInfo,
        })

        expect(results.violations).toEqual([])
        const selectDocument = drawer.getByRole('button', { name: document.title, exact: true })

        await selectDocument.focus()
        await expectPaintedFocus({ page })
        await selectDocument.press('Enter')
        await expect(drawer).toBeHidden()
        await expect(widget.getByRole('button', { name: 'Pinned', exact: true })).toBeFocused()
        await expect(widget.locator('.document-card__title')).toContainText(document.title)
        const pins = await (
          await page.request.get(`${serverURL}/api/payload-preferences/pinned-documents`)
        ).json()

        expect(pins.value.items).toContainEqual({ id: document.id, collectionSlug: 'posts' })
        // Card metadata reaches AA in enhanced contrast, which a 1.4.3 test checks.
        const widgetResults = await runAxeScan({
          exclude: ['.activity-widget__meta'],
          include: ['.activity-widget'],
          page,
          testInfo,
        })

        expect(widgetResults.violations).toEqual([])
      },
    )

    test(
      'should paginate and unpin dashboard documents with the keyboard while retaining focus',
      { tag: ['@admin-navigation'] },
      async () => {
        const previousViewport = page.viewportSize()
        const preference = await (
          await page.request.get(`${serverURL}/api/payload-preferences/recently-viewed`)
        ).json()
        const documents: Array<{ id: number | string; title: string }> = []

        const previousPins = await (
          await page.request.get(`${serverURL}/api/payload-preferences/pinned-documents`)
        ).json()

        dashboardCleanup.push(async () => {
          await page.request.post(`${serverURL}/api/payload-preferences/pinned-documents`, {
            data: { value: previousPins.value ?? { items: [] } },
          })
          await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
            data: { value: preference?.value ?? { items: [] } },
          })
          for (const document of documents) {
            const response = await page.request.delete(`${serverURL}/api/posts/${document.id}`)

            expect(response.ok()).toBe(true)
          }
          if (previousViewport) {
            await page.setViewportSize(previousViewport)
          }
        })

        for (let index = 0; index < 9; index++) {
          const response = await page.request.post(`${serverURL}/api/posts?draft=true`, {
            data: {
              accessibilitySelect: 'one',
              title: `Keyboard pagination document ${index + 1}`,
            },
          })

          expect(response.ok()).toBe(true)
          documents.push((await response.json()).doc)
        }

        const pinResponse = await page.request.post(
          `${serverURL}/api/payload-preferences/pinned-documents`,
          {
            data: { value: { items: [{ id: documents[0].id, collectionSlug: 'posts' }] } },
          },
        )

        expect(pinResponse.ok()).toBe(true)
        await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
          data: {
            value: {
              items: documents.map((doc) => ({
                id: doc.id,
                collectionSlug: 'posts',
                viewedAt: new Date().toISOString(),
              })),
            },
          },
        })
        await page.setViewportSize({ height: 900, width: 375 })
        await page.goto(`${serverURL}/admin`)
        const widget = page.locator('.activity-widget')
        const recents = widget.getByRole('button', { name: 'Recently viewed' })
        const next = widget.getByRole('button', { name: 'Next', exact: true })
        const previous = widget.getByRole('button', { name: 'Previous', exact: true })

        await recents.focus()
        await recents.press('Enter')
        await expect(
          widget.getByRole('group', { name: 'Document pagination', exact: true }),
        ).toBeVisible()

        await expect(widget.locator('.document-card__title')).toHaveCount(4)
        await expect(previous).toBeDisabled()
        await next.focus()
        await next.press('Space')
        await expect(widget.locator('.document-card__title')).toHaveText(
          documents.slice(4, 8).map(({ title }) => title),
        )
        await expect(next).toBeFocused()
        await expect(widget.locator('.activity-widget__pagination [aria-live]')).toContainText(
          '2 of 3',
        )
        // The server renders the first 8 documents, so only the last page is fetched.
        let shouldFail = true

        await page.route('**/*', async (route) => {
          if (
            shouldFail &&
            route.request().method() === 'POST' &&
            route.request().postData()?.includes('get-activity-widget-docs')
          ) {
            await route.abort('failed')
            return
          }
          await route.continue()
        })
        try {
          await next.press('Enter')
          const retry = widget.getByRole('button', { name: 'Retry', exact: true })

          await expect(retry).toBeVisible()
          await expect(widget.locator('.activity-widget__status')).toHaveText(
            'An unknown error has occurred.',
          )
          await retry.focus()
          await expectPaintedFocus({ page })
          shouldFail = false
          await retry.press('Enter')
          await expect(recents).toBeFocused()
          await expect(retry).toHaveCount(0)
          await expectPaintedFocus({ page })
        } finally {
          await page.unrouteAll({ behavior: 'wait' })
        }
        await expect(widget.locator('.document-card__title')).toHaveText([documents[8].title])
        await previous.press('Enter')
        await expect(widget.locator('.document-card__title')).toHaveText(
          documents.slice(4, 8).map(({ title }) => title),
        )
        await next.press('Enter')
        await expect(widget.locator('.document-card__title')).toHaveText([documents[8].title])
        await expect(previous).toBeFocused()
        await previous.press('Space')
        await expect(widget.locator('.activity-widget__pagination [aria-live]')).toContainText(
          '2 of 3',
        )
        await previous.focus()
        await previous.press('Enter')
        await expect(next).toBeFocused()
        await widget.locator('.document-card__title').first().focus()
        await expectPaintedFocus({ page })
        await expect(widget.locator('.activity-widget__pin')).toHaveCount(0)
        const pinned = widget.getByRole('button', { name: 'Pinned', exact: true })

        await pinned.focus()
        await pinned.press('Enter')
        const unpin = widget.getByRole('button', {
          name: `Unpin document: ${documents[0].title}`,
          exact: true,
        })

        await unpin.focus()
        await expect(unpin).toHaveCSS('opacity', '1')
        await unpin.press('Space')
        await expect(pinned).toBeFocused()
        await expect(widget.locator('.activity-empty-state__title')).toHaveText(
          'No pinned documents',
        )
        await expect
          .poll(() => widget.evaluate((element) => element.scrollWidth <= element.clientWidth))
          .toBe(true)
      },
    )

    test(
      'should choose a related document with the keyboard after saving grid layout',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        await page.goto(postsURL.list)

        const gridPreferenceSaved = page.waitForResponse(
          (response) =>
            response.url().includes('/payload-preferences/collection-posts') &&
            response.request().method() === 'POST',
        )

        await page.getByRole('radio', { name: 'Grid' }).check()
        await gridPreferenceSaved
        await expect(page.locator('.document-card').first()).toBeVisible()

        try {
          const drawer = await openRichTextRelationshipDrawer({ page, postsURL })

          const collectionSelect = drawer.locator('.list-drawer__select-collection-wrap')

          if (
            (await collectionSelect.locator('.rs__single-value').textContent())?.trim() !== 'Post'
          ) {
            await selectInput({
              multiSelect: false,
              option: 'Post',
              page,
              selectLocator: collectionSelect,
            })
          }
          await expect(drawer.locator('.document-card')).toHaveCount(0)

          const selectionButton = drawer.locator('button.default-cell__first-cell').first()

          await expect(selectionButton).toContainText('Example post')

          const title = (await selectionButton.textContent())!.trim()

          await selectionButton.focus()
          await selectionButton.press('Enter')
          await expect(drawer).toBeHidden()
          await expect(page.locator('.LexicalEditorTheme__relationship')).toContainText(title)
        } finally {
          await page.goto(postsURL.list)

          const tablePreferenceSaved = page.waitForResponse(
            (response) =>
              response.url().includes('/payload-preferences/collection-posts') &&
              response.request().method() === 'POST',
          )

          await page.getByRole('radio', { name: 'Table' }).check()
          await tablePreferenceSaved
        }
      },
    )

    test(
      'should open collection and global LLM instructions using the keyboard',
      { tag: ['@document-editing'] },
      async ({ browser: _browser }, testInfo) => {
        for (const [path, id, title] of [
          ['/collections/posts', 'collection-posts', 'posts'],
          ['/globals/menu', 'global-menu', 'menu'],
        ] as const) {
          await page.goto(formatAdminURL({ adminRoute: '/admin', path, serverURL }))

          const trigger = page.locator(
            path.startsWith('/globals')
              ? '.doc-controls__popup .popup__trigger-wrap button'
              : '.list-controls__popup .popup__trigger-wrap button',
          )
          const item = page.getByRole('menuitem', { name: 'Edit agent instructions', exact: true })

          await trigger.focus()
          await page.keyboard.press('Enter')
          await expect(page.getByRole('menuitem').first()).toBeFocused()
          await page.keyboard.press('End')
          await expect(item).toBeFocused()

          const scan = await runAxeScan({ include: ['[role="menu"]'], page, testInfo })

          expect(scan.violations).toEqual([])
          await page.keyboard.press('Escape')
          await expect(item).toBeHidden()
          await expect(trigger).toBeFocused()
          await page.keyboard.press('Space')
          await expect(page.getByRole('menuitem').first()).toBeFocused()
          await page.keyboard.press('End')
          await expect(item).toBeFocused()
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(
            formatAdminURL({
              adminRoute: '/admin',
              path: `/collections/${instructionsCollectionSlug}/${id}`,
              serverURL,
            }),
          )
          await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
        }
      },
    )

    test(
      'should edit and save LLM instructions using the keyboard',
      { tag: ['@document-editing'] },
      async () => {
        const field = await openLLMInstructions({ page, serverURL })
        const editor = field.getByRole('textbox', { name: 'Additional instructions', exact: true })
        const documentURL = formatAdminURL({
          apiRoute: '/api',
          path: `/${instructionsCollectionSlug}/collection-posts`,
          serverURL,
        })
        const originalResponse = await page.request.get(documentURL)

        await expect(originalResponse).toBeOK()

        const originalDocument = await originalResponse.json()
        const text = 'Write clear instructions using the keyboard.'

        try {
          await editor.focus()
          await page.keyboard.press('ControlOrMeta+a')
          await page.keyboard.press('Backspace')
          await page.keyboard.type(text)
          await expect(editor).toHaveText(text)

          const save = page.getByRole('button', { name: 'Save', exact: true })

          await expect(save).toBeEnabled()

          const [saved] = await Promise.all([
            page.waitForResponse(
              (response) =>
                response.request().method() === 'PATCH' &&
                new URL(response.url()).pathname === new URL(documentURL).pathname,
            ),
            save.press('Enter'),
          ])

          expect(saved.ok()).toBe(true)
          await saved.finished()
          await expect(save).toBeDisabled()
          await page.reload()
          await expect(editor).toHaveText(text)
        } finally {
          const restored = await page.request.patch(documentURL, {
            data: { additionalInstructions: originalDocument.additionalInstructions ?? null },
          })

          await expect(restored).toBeOK()
        }
      },
    )

    test(
      'should open the upload dropzone modal from its button with the keyboard',
      { tag: ['@media'] },
      async () => {
        // PYLD-4166
        await page.goto(`${serverURL}/admin`)

        const widget = page.locator('.upload-dropzone-widget')
        const button = widget.getByRole('button', { name: 'Upload files' })
        const dropzone = widget.locator('.upload-dropzone-widget__dropzone')

        await expect(button).toBeVisible()
        await expect(dropzone).not.toHaveAttribute('tabindex', '0')
        await button.focus()
        await expect(button).toBeFocused()
        await button.press('Enter')

        const modal = page.locator('#bulk-upload-modal-slug-1')
        await expect(modal).toBeVisible()
        await expect(modal.locator('.bulk-upload--add-files')).toBeVisible()
        await modal.getByRole('button', { name: 'Close' }).click()
        await expect(button).toBeFocused()
      },
    )

    test(
      'should choose the upload collection from the dropzone modal with the keyboard',
      { tag: ['@media'] },
      async () => {
        await page.goto(`${serverURL}/admin`)
        await page
          .locator('.upload-dropzone-widget')
          .getByRole('button', { name: 'Upload files' })
          .click()

        const modal = page.locator('#bulk-upload-modal-slug-1')
        const collection = modal.getByRole('combobox', { name: 'Collection' })
        await expect(collection).toBeVisible()
        await collection.focus()
        await collection.pressSequentially('Media Alt')
        await collection.press('Enter')

        await expect(modal.locator('.bulk-upload--add-files__collectionSelect')).toContainText(
          'Media Alt',
        )
      },
    )

    test(
      'should navigate and select collection grid rows without trapping keyboard focus',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async () => {
        await gotoPostsList({ page, postsURL })
        const grid = page.getByRole('grid', { name: 'Posts', exact: true })
        const rows = grid.locator('tbody tr')
        const originalDirection = await page.locator('html').getAttribute('dir')

        await expect(rows.nth(0)).toHaveAccessibleName('1')
        await rows.nth(0).locator('.cell-title').focus()
        await page.keyboard.press('ArrowDown')
        await expect(rows.nth(1).locator('.cell-title')).toBeFocused()
        await page.keyboard.press('ArrowRight')
        await expect(rows.nth(1).locator('.cell-accessibilitySelect')).toBeFocused()
        await page.keyboard.press('ArrowUp')
        await expect(rows.nth(0).locator('.cell-accessibilitySelect')).toBeFocused()
        await page.keyboard.press('Home')
        const checkbox = rows.nth(0).getByRole('checkbox')

        await expect(checkbox).toBeFocused()
        const title = await rows.nth(0).locator('.cell-title').innerText()

        await expect(checkbox).toHaveAccessibleName(`Select ${title}, Row 1`)
        await expect(checkbox).not.toBeChecked()
        await page.keyboard.press('Space')
        await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('Space')
        await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'false')
        await page.keyboard.press('End')
        await expect(rows.nth(0).locator('td').last()).toBeFocused()
        await page.keyboard.press('Tab')
        await expect
          .poll(() => grid.evaluate((element) => element.contains(document.activeElement)))
          .toBe(false)
        await page.keyboard.press('Shift+Tab')
        await expect(rows.nth(0).locator('td').last()).toBeFocused()

        try {
          await page.locator('html').evaluate((element) => element.setAttribute('dir', 'rtl'))
          await rows.nth(0).locator('.cell-title').focus()
          await page.keyboard.press('ArrowLeft')
          await expect(rows.nth(0).locator('.cell-accessibilitySelect')).toBeFocused()
          await page.keyboard.press('Control+Home')
          await expect(grid.locator('thead').getByRole('checkbox')).toBeFocused()
          await page.keyboard.press('ArrowUp')
          await expect(grid.locator('thead').getByRole('checkbox')).toBeFocused()
          await page.keyboard.press('Control+End')
          await expect(rows.last().locator('td').last()).toBeFocused()
          await page.keyboard.press('ArrowDown')
          await expect(rows.last().locator('td').last()).toBeFocused()
        } finally {
          await page.locator('html').evaluate((element, direction) => {
            if (direction === null) {
              element.removeAttribute('dir')
            } else {
              element.setAttribute('dir', direction)
            }
          }, originalDirection)
        }

        await grid
          .locator('#heading-title')
          .getByRole('button', { name: /ascending/i })
          .click()
        await rows.nth(0).getByRole('checkbox').click()
        await page.keyboard.press('ArrowDown')
        await expect(rows.nth(1).getByRole('checkbox')).toBeFocused()
        await rows.nth(0).getByRole('checkbox').uncheck()
      },
    )

    test(
      'should enter and leave custom collection grid controls while respecting their keys',
      { tag: ['@admin-navigation'] },
      async () => {
        const columns = encodeURIComponent(JSON.stringify(['title', 'subtitle']))

        try {
          await page.goto(`${postsURL.list}?columns=${columns}&limit=10`)
          const grid = page.getByRole('grid', { name: 'Posts', exact: true })
          const row = grid.locator('tbody tr').first()
          const cell = row.locator('.cell-subtitle')
          const input = cell.getByRole('textbox', { name: 'Cell note' })
          const listbox = cell.getByRole('listbox', { name: 'Cell choices' })

          await expect(listbox).toHaveAttribute('tabindex', '-1')
          await cell.focus()
          await page.keyboard.press('F2')
          await expect(input).toBeFocused()
          await input.evaluate((element: HTMLInputElement) => {
            element.disabled = true
          })
          await expect(cell).toBeFocused()
          await expect(cell).toHaveAttribute('tabindex', '0')
          await input.evaluate((element: HTMLInputElement) => {
            element.disabled = false
          })
          await cell.evaluate((element: HTMLElement) => {
            element.hidden = true
          })
          await expect(row.locator('.cell-title')).toBeFocused()
          await cell.evaluate((element: HTMLElement) => {
            element.hidden = false
          })
          await cell.focus()
          await page.keyboard.press('F2')
          await expect(input).toBeFocused()
          await page.keyboard.press('ArrowLeft')
          await expect(input).toBeFocused()
          await input.fill('Unsaved edit')
          await page.keyboard.press('Escape')
          await expect(input).toHaveValue('Example note')
          await expect(input).toBeFocused()
          await page.keyboard.press('Escape')
          await expect(cell).toBeFocused()
          await page.keyboard.press('Enter')
          await page.keyboard.press('Shift+Tab')
          await expect
            .poll(() => grid.evaluate((element) => element.contains(document.activeElement)))
            .toBe(false)
          await cell.focus()
          await page.keyboard.press('F2')
          await page.keyboard.press('Tab')
          await expect(cell.getByRole('button', { name: 'Clear note', exact: true })).toBeFocused()
          await page.keyboard.press('Enter')
          await expect(input).toHaveValue('')
          await page.keyboard.press('Tab')
          await expect(listbox).toBeFocused()
          await page.keyboard.press('Tab')
          const firstAction = cell.getByRole('button', { name: 'First action', exact: true })
          const secondAction = cell.getByRole('button', { name: 'Second action', exact: true })

          await expect(firstAction).toBeFocused()
          await page.keyboard.press('ArrowRight')
          await expect(secondAction).toBeFocused()
          await expect(firstAction).toHaveAttribute('tabindex', '-1')
          await expect(secondAction).toHaveAttribute('tabindex', '0')
          await page.keyboard.press('Escape')
          await expect(cell).toBeFocused()
          await page.keyboard.press('F2')
          await page.keyboard.press('Tab')
          await page.keyboard.press('Tab')
          await page.keyboard.press('Tab')
          await expect(secondAction).toBeFocused()
          await page.keyboard.press('Tab')
          await expect
            .poll(() => grid.evaluate((element) => element.contains(document.activeElement)))
            .toBe(false)
        } finally {
          const defaults = encodeURIComponent(
            JSON.stringify(['title', 'accessibilitySelect', 'updatedAt']),
          )

          await page.goto(`${postsURL.list}?columns=${defaults}&limit=10`)
        }
      },
    )

    test(
      'should reset grid entry after record navigation and retain it through column changes',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async () => {
        await gotoPostsList({ page, postsURL })
        const grid = page.getByRole('grid', { name: 'Posts', exact: true })
        // PYLD-3750: browser names/navigation complement the recorded manual speech check.
        const title = grid.getByRole('link', { name: 'Example post two', exact: true })
        const row = page.getByRole('row').filter({
          has: page.getByRole('link', { name: 'Example post two', exact: true }),
        })
        const checkbox = row.getByRole('checkbox')
        const defaults = encodeURIComponent(
          JSON.stringify(['title', 'accessibilitySelect', 'updatedAt']),
        )

        try {
          await expect(title).toHaveAccessibleName('Example post two')
          await expect(row.locator('.cell-title')).toHaveAccessibleName('Example post two')
          await expect(checkbox).toHaveCount(1)
          await expect(checkbox).toBeVisible()
          await page.getByRole('link', { name: 'Create New', exact: true }).focus()
          for (let index = 0; index < 8; index++) {
            await page.keyboard.press('Tab')
            if (await grid.evaluate((element) => element.contains(document.activeElement))) {
              break
            }
          }
          await expect(grid.locator('tbody .cell--linked').first()).toBeFocused()
          await page.keyboard.press('Home')
          const rowIndex = await row.evaluate((element) =>
            Array.from(element.parentElement!.children).indexOf(element),
          )

          for (let index = 0; index < rowIndex; index++) {
            await page.keyboard.press('ArrowDown')
          }
          await expect(checkbox).toBeFocused()
          await page.keyboard.press('ArrowRight')
          await expect(row.locator('.cell-title')).toBeFocused()
          await title.focus()
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(/\/posts\/[^/?]+$/)
          await expect(page.locator('#field-title')).toHaveValue('Example post two')
          await page.locator('.step-nav').getByRole('link', { name: 'Posts', exact: true }).click()
          const firstCell = grid.locator('tbody .cell--linked').first()

          await expect(firstCell).toHaveAttribute('tabindex', '0')
          await page.getByRole('link', { name: 'Create New', exact: true }).focus()
          await page.keyboard.press('Tab')
          await expect(
            page.getByRole('button', { name: 'More options', exact: true }),
          ).toBeFocused()
          await page.keyboard.press('Tab')
          await expect(firstCell).toBeFocused()
          const target = grid.locator('tbody tr').first().locator('.cell-updatedAt')

          await target.focus()
          await page.getByRole('button', { name: 'Columns', exact: true }).click()
          await page
            .locator('.column-selector')
            .getByRole('checkbox', { name: 'Title', exact: true })
            .uncheck()
          await expect(grid.locator('#heading-title')).toHaveCount(0)
          await page.keyboard.press('Escape')
          await page.getByRole('link', { name: 'Create New', exact: true }).focus()
          await page.keyboard.press('Tab')
          await expect(
            page.getByRole('button', { name: 'More options', exact: true }),
          ).toBeFocused()
          await page.keyboard.press('Tab')
          await expect(target).toBeFocused()
        } finally {
          await page.goto(`${postsURL.list}?columns=${defaults}&limit=10`)
        }
      },
    )

    test(
      'should toggle table columns off and on with the keyboard',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async () => {
        // PYLD-3772
        test.setTimeout(60000)
        const columns = await openTableColumns({ page, postsURL })
        await expect(columns.locator('[role="button"] input')).toHaveCount(0)
        const dragHandle = columns.getByRole('button', { name: /^Drag to reorder: Title$/i })

        await page.keyboard.press('Tab')
        await dragHandle.focus()
        await expect(dragHandle).toBeFocused()
        await expect(dragHandle).toHaveCSS('opacity', '1')
        await page.keyboard.press('Space')
        await expect(page.locator('body')).toHaveClass(/is-dragging/)
        await expect(dragHandle).toHaveAttribute('aria-pressed', 'true')
        await page.keyboard.press('Space')
        await expect(page.locator('body')).not.toHaveClass(/is-dragging/)
        await expect(dragHandle).toBeFocused()
        const toggle = columns
          .locator('.column-selector__item')
          .filter({
            has: page.locator('.column-selector__item-label', { hasText: /^Title$/ }),
          })
          .getByRole('checkbox')
        const titleHeader = page
          .locator('th')
          .filter({ has: page.locator('.sort-column__label', { hasText: /^Title$/ }) })

        await expect(toggle).toBeChecked()
        try {
          await toggle.focus()
          await toggle.press('Space')
          await expect(toggle).not.toBeChecked()
          await expect(titleHeader).toHaveCount(0)
          await toggle.press('Space')
          await expect(toggle).toBeChecked()
          await expect(titleHeader).toBeVisible()
        } finally {
          if (!(await toggle.isChecked())) {
            await toggle.check()
          }
        }
      },
    )

    test(
      'should move the focal-point handle with arrow keys and clamp it to the image',
      { tag: ['@media'] },
      async () => {
        const dialog = await openEditImageDialog({ page, serverURL })
        const handle = dialog.getByRole('button', { name: 'Set focal point', exact: true })
        const x = dialog.getByRole('spinbutton', { name: 'Focal Point X', exact: true })
        const y = dialog.getByRole('spinbutton', { name: 'Focal Point Y', exact: true })

        await handle.focus()
        await handle.press('ArrowRight')
        await expect(x).toHaveValue('51')
        await handle.press('ArrowDown')
        await expect(y).toHaveValue('51')
        await handle.press('ArrowLeft')
        await handle.press('ArrowUp')
        await expect(x).toHaveValue('50')
        await expect(y).toHaveValue('50')
        await expect(handle).toBeFocused()

        await x.fill('99')
        await y.fill('1')
        await handle.focus()
        await handle.press('Shift+ArrowRight')
        await handle.press('Shift+ArrowUp')
        await expect(x).toHaveValue('100')
        await expect(y).toHaveValue('0')
        await handle.press('ArrowRight')
        await handle.press('ArrowUp')
        await expect(x).toHaveValue('100')
        await expect(y).toHaveValue('0')
        await handle.press('Shift+ArrowLeft')
        await handle.press('Shift+ArrowDown')
        await expect(x).toHaveValue('90')
        await expect(y).toHaveValue('10')
        await expect(handle).toBeFocused()
        await handle.press('Tab')
        await expect(handle).not.toBeFocused()
      },
    )

    test(
      'should reorder rich-text callouts using the keyboard on the page and creation panel',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3666
        test.setTimeout(60000)
        for (const context of ['page', 'relationship panel'] as const) {
          await test.step(context, async () => {
            const container = await openRichTextContext({
              isDrawer: context === 'relationship panel',
              page,
              postsURL,
            })
            const callouts = getCallouts({ container })

            await expect(callouts).toHaveCount(2)
            const handle = callouts.first().getByRole('button', { name: /drag to reorder/i })

            const paragraph = container.locator('[contenteditable="true"] > p').last()

            await paragraph.click()
            await page.keyboard.press('Tab')
            await expect(paragraph).toHaveCSS('padding-inline-start', '40px')
            await page.keyboard.press('Shift+Tab')
            await expect(paragraph).toHaveCSS('padding-inline-start', '0px')
            await callouts.first().locator('.collapsible__toggle').focus()
            await page.keyboard.press('Tab')
            await expect(handle).toBeFocused()
            await page.keyboard.press('Shift+Tab')
            await expect(callouts.first().locator('.collapsible__toggle')).toBeFocused()
            await page.keyboard.press('Tab')
            await expect(handle).toBeFocused()
            const initialTop = (await callouts.first().boundingBox())!.y

            await page.keyboard.press('Space')
            await page.keyboard.press('ArrowDown')
            await expect
              .poll(async () => (await callouts.first().boundingBox())?.y)
              .toBeGreaterThan(initialTop)
            await expect(handle).toBeFocused()
            await page.keyboard.press('Space')
            await expect
              .soft(callouts.first().locator('input[value$="callout"]'))
              .toHaveValue('Second callout')
            await expect
              .soft(callouts.nth(1).locator('input[value$="callout"]'))
              .toHaveValue('First callout')
            await expect(paragraph).toHaveText('')
            await expect(paragraph).toHaveCSS('padding-inline-start', '0px')
            if (context === 'page') {
              await callouts
                .nth(1)
                .getByRole('button', { name: /drag to reorder/i })
                .focus()
              const modifier = await page.evaluate(() =>
                navigator.userAgent.includes('Mac OS X') ? 'Meta' : 'Control',
              )

              await page.keyboard.press(`${modifier}+k`)
              await expect(page.locator('#command-palette')).toBeVisible()
              await page.keyboard.press('Escape')
            }
          })
        }
      },
    )

    test(
      'should move rich-text lines with keyboard shortcuts in both editor contexts',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3666 beyond block-object handles.
        for (const isDrawer of [false, true]) {
          const container = await openRichTextContext({ isDrawer, page, postsURL })
          const editor = container.locator('[contenteditable="true"]').first()

          await editor.locator('p').last().click()
          await page.keyboard.insertText('First line')
          await page.keyboard.press('Enter')
          await page.keyboard.insertText('Second line')
          await page.keyboard.press('Alt+Shift+ArrowUp')
          await expect(editor.locator('p')).toHaveText(['Second line', 'First line'])
          await page.keyboard.press('Alt+Shift+ArrowDown')
          await expect(editor.locator('p')).toHaveText(['First line', 'Second line'])
        }
      },
    )

    test(
      'should cancel block reordering and retain focus at the first boundary',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3666.
        const drawer = await openRelationshipCreationDrawer({ page, postsURL })
        const callouts = getCallouts({ container: drawer })
        let handle = callouts.first().getByRole('button', { name: /drag to reorder/i })

        await expect(callouts.first()).toBeVisible()
        await handle.scrollIntoViewIfNeeded()
        await handle.focus()
        await expect(handle).toBeFocused()
        const initialTop = await getTopWithinEditor({ target: callouts.first() })

        await handle.press('Space')
        await page.keyboard.press('ArrowDown')
        await expect
          .poll(() => getTopWithinEditor({ target: callouts.first() }))
          .toBeGreaterThan(initialTop)
        await page.keyboard.press('ArrowUp')
        await expect.poll(() => getTopWithinEditor({ target: callouts.first() })).toBe(initialTop)
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Escape')
        await expect.poll(() => getTopWithinEditor({ target: callouts.first() })).toBe(initialTop)
        await expect(drawer).toBeVisible()
        await expect(callouts.first().locator('input[value$="callout"]')).toHaveValue(
          'First callout',
        )
        await expect(handle).toBeFocused()
        await handle.press('Space')
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Space')
        handle = callouts.first().getByRole('button', { name: /drag to reorder/i })
        await expect(handle).toBeFocused()
        await expect(callouts.first().locator('input[value$="callout"]')).toHaveValue(
          'First callout',
        )
      },
    )

    test(
      'should expose reorder feedback when a callout is collapsed',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3666 and 4.1.3 Status Messages (AA).
        await gotoCreatePost({ page, postsURL })
        const callout = page.locator('.rich-text-lexical .collapsible').first()
        await callout.getByRole('button', { name: 'Collapse', exact: true }).click()
        const handle = callout.getByRole('button', { name: /drag to reorder/i })

        await handle.focus()
        await handle.press('Space')
        await handle.press('ArrowDown')
        await expect(callout.getByRole('status')).toHaveText(/Order: 2/)
        await handle.press('Escape')
      },
    )

    test(
      'should operate callout menus and collapse controls with a pointer',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3666 and 2.5.7 Dragging Movements (AA).
        await gotoCreatePost({ page, postsURL })
        const callouts = getCallouts({ container: page.locator('main') })

        await callouts.first().locator('.section-title__input').fill('Edited block')
        const handle = callouts.first().getByRole('button', { name: /drag to reorder/i })

        await handle.focus()
        await handle.press('Space')
        await handle.press('ArrowDown')
        const collapse = callouts.first().getByRole('button', { name: 'Collapse', exact: true })
        const background = await collapse.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        )

        await collapse.hover()
        await expect(collapse).not.toHaveCSS('background-color', background)
        await collapse.click({ delay: 150 })
        await expect(callouts.first().locator('input[value="First callout"]')).toBeHidden()
        await callouts
          .first()
          .getByRole('button', { name: 'Expand', exact: true })
          .click({ delay: 150 })
        await expect(callouts.first().locator('input[value="First callout"]')).toBeVisible()
        await handle.focus()
        await handle.press('Space')
        await handle.press('ArrowDown')
        await callouts
          .first()
          .locator('.collapsible__actions .popup__trigger-wrap button')
          .click({ delay: 150 })
        await page.getByRole('menuitem', { name: 'Move Down', exact: true }).click({ delay: 150 })
        await expect(callouts.first().locator('input[value$="callout"]')).toHaveValue(
          'Second callout',
        )
        await callouts
          .nth(1)
          .locator('.collapsible__actions .popup__trigger-wrap button')
          .click({ delay: 150 })
        await page.getByRole('menuitem', { name: 'Move Up', exact: true }).click({ delay: 150 })
        await expect(callouts.first().locator('input[value$="callout"]')).toHaveValue(
          'First callout',
        )
        await callouts
          .first()
          .locator('.collapsible__actions .popup__trigger-wrap button')
          .click({ delay: 150 })
        await page.getByRole('menuitem', { name: 'Remove', exact: true }).click({ delay: 150 })
        await expect(callouts).toHaveCount(1)
        await expect(callouts.first().locator('input[value$="callout"]')).toHaveValue(
          'Second callout',
        )
      },
    )

    test(
      'should operate the Copy to locale select with the keyboard',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3688
        const drawer = await openCopyToLocaleDrawer({ page, postsURL, serverURL })
        const combobox = drawer.locator('#field-toLocale input[role="combobox"]')

        await combobox.focus()
        await combobox.press('ArrowDown')
        const activeOption = page.locator('.rs__option').first()
        await expect(activeOption).toHaveClass(/rs__option--is-focused/)
        await expect(combobox).toHaveAttribute(
          'aria-activedescendant',
          (await activeOption.getAttribute('id'))!,
        )
        await combobox.press('ArrowDown')
        const secondOption = page.getByRole('option', { name: 'French', exact: true })
        await expect(secondOption).toHaveClass(/rs__option--is-focused/)
        await expect(combobox).toHaveAttribute(
          'aria-activedescendant',
          (await secondOption.getAttribute('id'))!,
        )
        await combobox.press('Enter')
        await expect(drawer.locator('#field-toLocale .rs__single-value')).toHaveText('French')
      },
    )

    test(
      'should not activate or close disabled row-menu actions',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3743
        // PYLD-3745: disabled semantics/operation complement manual Array and Blocks checks.
        const menu = await openFirstBlockActions({ page, postsURL })
        const disabledAction = menu.getByRole('menuitem', { name: /replace row/i })
        const blockRows = page.locator('#field-layout .blocks-field__row')
        const initialBlockRowCount = await blockRows.count()

        await expect(disabledAction).toHaveAttribute('aria-disabled', 'true')
        for (const activate of [
          () => disabledAction.click({ force: true }),
          async () => {
            await disabledAction.focus()
            await disabledAction.press('Enter')
          },
          async () => {
            await disabledAction.focus()
            await disabledAction.press('Space')
          },
        ]) {
          await activate()
          await expect(blockRows).toHaveCount(initialBlockRowCount)
          await expect(menu).toBeVisible()
        }
      },
    )

    test('should expose only one menu item at a time in the tab order', async () => {
      // Additional coverage for PYLD-3745.
      const menu = await openFirstBlockActions({ page, postsURL })
      const menuItems = menu.getByRole('menuitem')
      const tabIndexes = await menuItems.evaluateAll((items) => items.map((item) => item.tabIndex))

      expect(tabIndexes.filter((tabIndex) => tabIndex === 0)).toHaveLength(1)
      expect(tabIndexes.filter((tabIndex) => tabIndex === -1)).toHaveLength(tabIndexes.length - 1)
    })

    test(
      'should position a popup against its trigger inside a transformed drawer',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // Additional coverage for PYLD-3697 and PYLD-3701.
        const drawer = await openRichTextRelationshipDrawer({ page, postsURL })
        await drawer.evaluate((element) => {
          element.style.transform = 'translateX(-40px)'
        })
        const trigger = drawer.locator('.per-page .popup__trigger-wrap button')

        await trigger.click()
        const popup = drawer.locator('.per-page .popup__content')
        const [triggerBox, popupBox] = await Promise.all([
          trigger.boundingBox(),
          popup.boundingBox(),
        ])

        expect(triggerBox).not.toBeNull()
        expect(popupBox).not.toBeNull()
        const triggerRight = triggerBox!.x + triggerBox!.width
        const popupRight = popupBox!.x + popupBox!.width
        const verticalGap = Math.min(
          Math.abs(popupBox!.y - (triggerBox!.y + triggerBox!.height)),
          Math.abs(triggerBox!.y - (popupBox!.y + popupBox!.height)),
        )

        expect(Math.abs(popupRight - triggerRight)).toBeLessThanOrEqual(1)
        expect(verticalGap).toBeLessThanOrEqual(8)
        await expect(drawer).not.toHaveCSS('transform', 'none')
        await expect(popup).toHaveCSS('position', 'fixed')
      },
    )

    test('should keep an oversized popup within the viewport', async () => {
      // Additional coverage for PYLD-3697 and PYLD-3701.
      try {
        await page.setViewportSize({ height: 180, width: 320 })
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })
        await page.locator('.user-menu__trigger').click()
        const popup = page.locator('.user-menu > .popup__content')
        const popupBox = await popup.boundingBox()

        expect(popupBox).not.toBeNull()
        expect(popupBox!.x).toBeGreaterThanOrEqual(0)
        expect(popupBox!.y).toBeGreaterThanOrEqual(0)
        expect(popupBox!.x + popupBox!.width).toBeLessThanOrEqual(320)
        expect(popupBox!.y + popupBox!.height).toBeLessThanOrEqual(180)
      } finally {
        await page.setViewportSize({ height: 720, width: 1280 })
      }
    })

    test('should keep a side submenu within the viewport', async () => {
      // Additional coverage for PYLD-3697 and PYLD-3701.
      try {
        await page.setViewportSize({ height: 720, width: 800 })
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })
        await page.locator('.user-menu__trigger').click()
        await page.getByRole('menuitem', { name: /theme/i }).click()
        const submenu = page.locator('.user-menu .popup__content').last()
        const submenuBox = await submenu.boundingBox()

        expect(submenuBox).not.toBeNull()
        expect(submenuBox!.x).toBeGreaterThanOrEqual(0)
        expect(submenuBox!.x + submenuBox!.width).toBeLessThanOrEqual(800)
      } finally {
        await page.setViewportSize({ height: 720, width: 1280 })
      }
    })

    test(
      'should keep a rich-text dropdown attached while its container scrolls',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3679.
        await gotoCreatePost({ page, postsURL })
        const trigger = page.locator('.rich-text-lexical .toolbar-popup__dropdown-add')

        await trigger.scrollIntoViewIfNeeded()
        await trigger.click()
        const menu = page.locator('.toolbar-popup__dropdown-items[data-dropdown-key="add"]')
        const beforeTriggerBox = await trigger.boundingBox()
        const beforeMenuBox = await menu.boundingBox()

        expect(beforeTriggerBox).not.toBeNull()
        expect(beforeMenuBox).not.toBeNull()
        const didMove = await trigger.evaluate((element) => {
          const richText = element.closest<HTMLElement>('.rich-text-lexical')
          if (richText) {
            richText.style.transform = 'translateY(-40px)'
            window.dispatchEvent(new Event('scroll'))
          }
          return Boolean(richText)
        })

        expect(didMove).toBe(true)
        await expect
          .poll(async () => {
            const [triggerBox, menuBox] = await Promise.all([
              trigger.boundingBox(),
              menu.boundingBox(),
            ])
            return Math.abs(menuBox!.y - (triggerBox!.y + triggerBox!.height))
          })
          .toBeLessThanOrEqual(6)
      },
    )

    test(
      'should keep a rich-text dropdown within the bottom viewport edge',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3679.
        await gotoCreatePost({ page, postsURL })
        const trigger = page.locator('.rich-text-lexical .toolbar-popup__dropdown-add')

        await trigger.scrollIntoViewIfNeeded()
        await trigger.evaluate((element) => {
          const richText = element.closest<HTMLElement>('.rich-text-lexical')
          if (richText) {
            const triggerBottom = element.getBoundingClientRect().bottom
            richText.style.transform = `translateY(${window.innerHeight - triggerBottom - 4}px)`
          }
        })
        await trigger.press('Enter')
        const menu = page.locator('.toolbar-popup__dropdown-items[data-dropdown-key="add"]')
        const menuBox = await menu.boundingBox()

        expect(menuBox).not.toBeNull()
        expect(menuBox!.y).toBeGreaterThanOrEqual(0)
        expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(720)
      },
    )

    test('should remove a selected value with Space', { tag: ['@document-editing'] }, async () => {
      // Additional coverage for PYLD-3768.
      await gotoCreatePost({ page, postsURL })
      const select = page.locator('#field-accessibilitySortableSelect')
      const removeButton = select.locator('.multi-value-remove').first()

      await expect(select.locator('.rs__multi-value')).toHaveCount(2)
      await removeButton.focus()
      await page.keyboard.press('Space')

      await expect(select.locator('.rs__multi-value')).toHaveCount(1)
      await expect(page.locator('.rs__menu')).toBeHidden()
    })

    test('should clear a select value with Space', { tag: ['@document-editing'] }, async () => {
      // Additional coverage for PYLD-3755.
      await gotoCreatePost({ page, postsURL })
      const select = page.locator('#field-accessibilitySelect')
      const clearButton = select.locator('.clear-indicator')

      await expect(select.locator('.rs__single-value')).toContainText('Value One')
      await clearButton.focus()
      await page.keyboard.press('Space')

      await expect(select.locator('.rs__single-value')).toHaveCount(0)
      await expect(page.locator('.rs__menu')).toBeHidden()
    })

    test('should keep focused line controls inside the editor and clear of text in narrow RTL layouts', async () => {
      test.setTimeout(90000)
      const viewport = page.viewportSize()!
      try {
        for (const isDrawer of [false, true]) {
          const container = await openRichTextContext({ isDrawer, page, postsURL })
          const field = container.locator('[data-field-path="content"]').first()
          const editor = field.locator('[contenteditable="true"]').first()
          for (const width of [375, 1024]) {
            await page.setViewportSize({ width, height: 844 })
            for (const direction of ['ltr', 'rtl']) {
              await field.evaluate((element, dir) => element.setAttribute('dir', dir), direction)
              const text = direction === 'rtl' ? 'سطر قابل للقراءة' : 'Readable keyboard line'
              await editor.fill(text)
              await editor.press('Tab')
              const move = field.getByRole('button', { name: `Drag to move: ${text}`, exact: true })
              await expect(move).toBeFocused()
              await expect(move).not.toHaveCSS('outline-style', 'none')
              await expect(move).not.toHaveCSS('outline-width', '0px')
              await expect
                .poll(() =>
                  move.evaluate((button) => {
                    const controls = button
                      .closest('.keyboard-line-controls')!
                      .getBoundingClientRect()
                    const anchor = button.closest('.editor')!
                    const bounds = anchor.getBoundingClientRect()
                    const text = anchor.querySelector('p')!.getBoundingClientRect()
                    const isRTL = getComputedStyle(anchor).direction === 'rtl'
                    return (
                      controls.left >= Math.max(0, bounds.left) - 1 &&
                      controls.right <= Math.min(innerWidth, bounds.right) + 1 &&
                      (isRTL ? controls.left >= text.right : controls.right <= text.left)
                    )
                  }),
                )
                .toBe(true)
            }
          }
        }
      } finally {
        await page.setViewportSize(viewport)
      }
    })

    test('should enter and leave plain-line controls in keyboard order from the editor toolbar', async () => {
      await gotoCreatePost({ page, postsURL })
      const field = page.locator('[data-field-path="content"]')
      const editor = field.locator('[contenteditable="true"]').first()

      await editor.fill('Standalone first line')
      await editor.press('End')
      await editor.press('Enter')
      await page.keyboard.type('Standalone second line')
      await page.mouse.move(0, 0)
      const toolbarButton = field.locator('[role="toolbar"] button:visible:enabled').last()

      await toolbarButton.focus()
      await expect(toolbarButton).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(editor).toBeFocused()
      for (const name of [
        'Drag to move: Standalone first line',
        'Add new: Standalone first line',
        'Drag to move: Standalone second line',
        'Add new: Standalone second line',
      ]) {
        await page.keyboard.press('Tab')
        await expect(field.getByRole('button', { name, exact: true })).toBeFocused()
        await expectPaintedFocus({ page })
        await expect(page.locator(':focus')).not.toHaveCSS('outline-style', 'none')
        await expect(page.locator(':focus')).not.toHaveCSS('outline-width', '0px')
      }
      await page.keyboard.press('Tab')
      await expect(
        field.getByRole('button', { name: 'Insert Paragraph', exact: true }),
      ).toBeFocused()
      await page.keyboard.press('Tab')
      await expect
        .poll(() => field.evaluate((element) => element.contains(document.activeElement)))
        .toBe(false)
      await page.keyboard.press('Shift+Tab')
      await expect(
        field.getByRole('button', { name: 'Insert Paragraph', exact: true }),
      ).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(
        field.getByRole('button', { name: 'Add new: Standalone second line', exact: true }),
      ).toBeFocused()
    })

    test('should let embedded select controls commit on Tab before navigating editor controls', async () => {
      await gotoCreatePost({ page, postsURL })
      const editor = page.locator('[contenteditable="true"]').first()

      await editor.fill('Before keyboard block')
      await editor.press('End')
      await editor.press('Enter')
      await page.keyboard.type('/keyboard')
      await page
        .locator('#slash-menu')
        .getByRole('option', { name: /keyboard fields/i })
        .click()
      const block = page.locator('.LexicalEditorTheme__block').last()
      const selectField = block.locator('#field-selection')
      const input = selectField.getByRole('combobox')

      await expect(selectField.locator('.rs__single-value')).toHaveText('Value One')
      await input.click()
      await input.press('ArrowDown')
      await expect(page.locator('.rs__option--is-focused')).toHaveText('Value Two')
      await input.press('Tab')
      await expect(selectField.locator('.rs__single-value')).toHaveText('Value Two')

      const tags = block.locator('.field-tags')
      const tagInput = tags.getByRole('combobox')

      await tagInput.fill('new keyboard tag')
      await tagInput.press('Tab')
      await expect(tags.locator('.rs__multi-value')).toContainText(['initial', 'new keyboard tag'])
      await editor.locator('p').last().click()
      await page.keyboard.insertText('After keyboard block')
      await selectField.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(selectField.locator('.rs__single-value')).toHaveCount(0)
      await input.click()
      await input.press('ArrowDown')
      await expect(input).toHaveAttribute('aria-expanded', 'true')
      await input.press('Escape')
      await expect(input).toHaveAttribute('aria-expanded', 'false')
      await expect(input).toBeFocused()
      await input.press('Tab')
      await expect(
        page.getByRole('button', { name: 'Drag to move: After keyboard block', exact: true }),
      ).toBeFocused()
    })

    test('should tab to every plain-line move and add control without hovering in both editor contexts', async () => {
      // PYLD-3666: discover controls through sequential keyboard navigation.
      test.setTimeout(90000)
      for (const isDrawer of [false, true]) {
        const container = await openRichTextContext({ isDrawer, page, postsURL })
        const editor = container.locator('[contenteditable="true"]').first()

        await editor.locator('p').last().click()
        await page.keyboard.insertText('First keyboard line')
        await page.keyboard.press('Enter')
        await page.keyboard.insertText('Second keyboard line')
        await page.mouse.move(0, 0)
        await getCallouts({ container }).last().locator('input[value="Second callout"]').focus()
        const firstMove = container.getByRole('button', {
          name: 'Drag to move: First keyboard line',
          exact: true,
        })

        for (
          let index = 0;
          index < 12 &&
          !(
            (await firstMove.count()) &&
            (await firstMove.evaluate((element) => element === document.activeElement))
          );
          index++
        ) {
          await page.keyboard.press('Tab')
        }
        await expect(firstMove).toBeFocused()
        await expectPaintedFocus({ page })
        await expect(page.locator(':focus')).not.toHaveCSS('outline-style', 'none')
        await expect(page.locator(':focus')).not.toHaveCSS('outline-width', '0px')
        await page.keyboard.press('Space')
        await expect(page.getByRole('menuitem', { name: 'Move Up', exact: true })).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(editor.locator('p').filter({ hasText: /keyboard line/ })).toHaveText([
          'Second keyboard line',
          'First keyboard line',
        ])
        await expect(firstMove).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          container.getByRole('button', { name: 'Add new: First keyboard line', exact: true }),
        ).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await expect(firstMove).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await expect(
          container.getByRole('button', { name: 'Add new: Second keyboard line', exact: true }),
        ).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('option', { name: 'Callout', exact: true })).toBeVisible()
        for (
          let index = 0;
          index < 60 &&
          (await page
            .getByRole('option', { name: 'Callout', exact: true })
            .getAttribute('aria-selected')) !== 'true';
          index++
        ) {
          await page.keyboard.press('ArrowDown')
        }
        await expect(page.getByRole('option', { name: 'Callout', exact: true })).toHaveAttribute(
          'aria-selected',
          'true',
        )
        await page.keyboard.press('Enter')
        await expect(editor.locator('.LexicalEditorTheme__block')).toHaveCount(3)
      }
    })

    test('should keep incompatible upload destinations visible and prevent keyboard selection', async () => {
      await page.goto(`${serverURL}/admin`)
      await page
        .locator('.upload-dropzone-widget')
        .getByRole('button', { name: 'Upload files' })
        .click()

      const modal = page.locator('#bulk-upload-modal-slug-1')

      await selectInput({
        multiSelect: false,
        option: 'Media Alt',
        page,
        selectLocator: modal.locator('.bulk-upload--add-files__collectionSelect'),
      })
      await modal.locator('.dropzone input[type="file"]').setInputFiles({
        name: 'keyboard.txt',
        buffer: Buffer.from('Accessible document'),
        mimeType: 'text/plain',
      })

      const destination = modal.locator('.file-selections__collectionSelect')
      const input = destination.getByRole('combobox', { name: 'Collection', exact: true })

      await expect(input).toBeVisible()
      await input.focus()
      await input.press('ArrowDown')
      const incompatibleOption = getSelectMenu({ page }).getByRole('option', {
        name: 'Media (Accepts: image/*)',
        exact: true,
      })

      await expect(incompatibleOption).toHaveAttribute('aria-disabled', 'true')
      await input.press('Home')
      await expect(incompatibleOption).toHaveClass(/rs__option--is-focused/)
      await input.press('Enter')
      await expect(input).toHaveAttribute('aria-expanded', 'true')
      await expect(destination.locator('.react-select--single-value')).toHaveText('Media Alt')
      await expect(input).toBeFocused()
      await input.press('Escape')
      await expect(input).toHaveAttribute('aria-expanded', 'false')
      await expect(input).toBeFocused()

      await modal.locator('.file-selections__remove--overlay').click()

      const addFilesDestination = modal.locator('.bulk-upload--add-files__collectionSelect')
      const addFilesInput = addFilesDestination.getByRole('combobox', {
        name: 'Collection',
        exact: true,
      })

      await addFilesInput.focus()
      await addFilesInput.press('ArrowDown')
      await expect(
        getSelectMenu({ page }).getByRole('option', { name: 'Media', exact: true }),
      ).not.toHaveAttribute('aria-disabled', 'true')
      await addFilesInput.press('Home')
      await addFilesInput.press('Enter')
      await expect(addFilesDestination.locator('.react-select--single-value')).toHaveText('Media')
      await expect(addFilesInput).toHaveAttribute('aria-expanded', 'false')
      await addFilesInput.press('Escape')
      await expect(modal).toBeHidden()
    })

    test('should finish loading a block added while an earlier form response is pending', async () => {
      await gotoCreatePost({ page, postsURL })
      let releaseResponse: () => void
      let responseReady: () => void
      let responseFulfilled: () => void
      const release = new Promise<void>((resolve) => {
        releaseResponse = resolve
      })
      const ready = new Promise<void>((resolve) => {
        responseReady = resolve
      })
      const fulfilled = new Promise<void>((resolve) => {
        responseFulfilled = resolve
      })
      let hasHeldResponse = false
      const routePattern = '**/admin/collections/posts/create*'
      const handler = async (route: Route) => {
        const request = route.request()
        const [call] = request.method() === 'POST' ? JSON.parse(request.postData() || '[]') : []
        if (
          !hasHeldResponse &&
          call?.name === 'form-state' &&
          call.args.formState?.layout?.rows?.length === 2
        ) {
          hasHeldResponse = true
          const response = await route.fetch()
          responseReady()
          await release
          await route.fulfill({ response })
          responseFulfilled()
        } else {
          await route.continue()
        }
      }
      await page.route(routePattern, handler)
      const blocks = page.locator('#field-layout .blocks-field__row')
      try {
        await addBlock({ page, fieldName: 'layout', blockToSelect: 'Text block' })
        await expect(blocks.locator('input[name$=".text"]')).toHaveCount(1)
        await addBlock({ page, fieldName: 'layout', blockToSelect: 'Text block' })
        await ready
        await addBlock({ page, fieldName: 'layout', blockToSelect: 'Text block' })
        await expect(blocks).toHaveCount(3)
        releaseResponse()
        await fulfilled
        await expect(blocks.locator('.shimmer-effect')).toHaveCount(0, { timeout: 10000 })
        await expect(blocks.locator('input[name$=".text"]')).toHaveCount(3)
      } finally {
        releaseResponse()
        await page.unroute(routePattern, handler)
      }
    })
  })

  test.describe('2.1.2 No Keyboard Trap (A)', () => {
    test(
      'should cycle keyboard focus within a confirmation dialog until it is dismissed',
      { tag: ['@a11y-workflow', '@dialogs', '@trash'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const { dialog } = await openWorkflowDeleteDialog({ page: workflowPage })
            const close = dialog.getByRole('button', { name: /close/i })
            const permanentlyDelete = dialog.getByRole('checkbox', {
              name: 'Skip trash and delete permanently',
              exact: true,
            })
            const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
            const confirm = dialog.getByRole('button', { name: 'Confirm', exact: true })

            await expect(dialog).toHaveAccessibleName(/confirm deletion/i)
            await expect(dialog).toContainText(title)
            await tabToWorkflowControl({ control: close, page: workflowPage })
            await expect(close).toBeFocused()
            await workflowPage.keyboard.press(
              workflowTabKey({ direction: 'Shift+Tab', page: workflowPage }),
            )
            await expect(confirm).toBeFocused()
            await workflowPage.keyboard.press(
              workflowTabKey({ direction: 'Tab', page: workflowPage }),
            )
            await expect(close).toBeFocused()
            await workflowPage.keyboard.press(
              workflowTabKey({ direction: 'Tab', page: workflowPage }),
            )
            await expect(permanentlyDelete).toBeFocused()
            await expect(permanentlyDelete).not.toBeChecked()
            await workflowPage.keyboard.press(
              workflowTabKey({ direction: 'Tab', page: workflowPage }),
            )
            await expect(cancel).toBeFocused()
            await workflowPage.keyboard.press(
              workflowTabKey({ direction: 'Tab', page: workflowPage }),
            )
            await expect(confirm).toBeFocused()
            await workflowPage.keyboard.press('Escape')
            await expect(dialog).toBeHidden()
            await expectPersistedWorkflowPost({ id, page: workflowPage, serverURL, title })
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should leave JSON and Code editors using normal Tab and Shift+Tab navigation',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3823
        test.setTimeout(60000)
        await gotoCreatePost({ page, postsURL })
        for (const field of ['settings', 'source']) {
          const wrapper = page.locator(`#field-${field}`)
          const input = wrapper.getByRole('textbox')

          await wrapper.scrollIntoViewIfNeeded()
          await expect(input).toBeVisible()
          for (const key of ['Tab', 'Shift+Tab']) {
            await input.focus()
            await expect(input).toBeFocused()
            await page.keyboard.press(key)
            await expect(wrapper.locator(':focus')).toHaveCount(0)
          }

          const isMac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'))
          const toggleShortcut = isMac ? 'Control+Shift+m' : 'Control+m'

          await input.focus()
          await input.press(toggleShortcut)
          await expect(page.locator('.monaco-aria-container')).toContainText(
            'Pressing Tab will now insert the tab character',
          )
          await input.press(isMac ? 'Meta+a' : 'Control+a')
          await input.press('Backspace')
          await input.press('Tab')
          await expect(input).toBeFocused()
          await input.pressSequentially('{}')
          await expect(wrapper.locator('.view-line').first()).toHaveText(/^\s+\{\}$/)
          await input.press('Shift+Tab')
          await expect(input).toBeFocused()
          await expect(wrapper.locator('.view-line').first()).toHaveText('{}')
          await input.press(toggleShortcut)
          await expect(page.locator('.monaco-aria-container')).toContainText(
            'Pressing Tab will now move focus to the next focusable element',
          )
          for (const key of ['Tab', 'Shift+Tab']) {
            await input.focus()
            await input.press(key)
            await expect(wrapper.locator(':focus')).toHaveCount(0)
          }
        }
      },
    )
    test('should only intercept Escape while a non-dismissible dialog is open', async () => {
      await page.goto(
        formatAdminURL({ adminRoute: '/admin', path: '/custom-modal-ids', serverURL }),
      )
      const parent = page.getByTestId('parent')
      const locked = page.getByRole('dialog', { name: 'Locked title', exact: true })

      await page.getByRole('button', { name: 'Open parent', exact: true }).click()
      await expect(parent).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(parent).toBeHidden()
      await page.getByRole('button', { name: 'Open locked dialog', exact: true }).click()
      await expect(locked).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(locked).toBeVisible()
      await locked.getByRole('button', { name: 'Open child', exact: true }).click()
      const child = page.getByTestId('child')

      await expect(child).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(child).toBeHidden()
      await expect(locked).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(locked).toBeVisible()
      await locked.getByRole('button', { name: 'Close locked dialog', exact: true }).click()
      await expect(locked).toBeHidden()
      await page.getByRole('button', { name: 'Open parent', exact: true }).click()
      await expect(parent).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(parent).toBeHidden()
    })

    test(
      'should exit Lexical editors with Escape then Tab or Shift+Tab',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3741

        // PYLD-3775
        await gotoCreatePost({ page, postsURL })
        await insertTextBlockWithKeyboard({ page })
        for (const field of ['content', 'layout.0.body']) {
          const editor = page.locator(`[data-field-path="${field}"] [contenteditable="true"]`)

          await editor.fill('')
          await expect(
            page.locator(`[data-field-path="${field}"] .ContentEditable__keyboard-hint`),
          ).toBeVisible()
          await editor.fill('Editor escape regression')
          await expect(editor).toHaveAccessibleDescription(/Press Escape, then Tab or Shift\+Tab/)
          await expect(
            page
              .getByText('Press Escape, then Tab or Shift+Tab to move focus out of the editor.', {
                exact: true,
              })
              .filter({ visible: true }),
          ).toBeVisible()
          for (let attempt = 0; attempt < 3; attempt++) {
            await editor.click()
            await page.keyboard.press('Tab')
            await expect(editor).toBeFocused()
            for (const key of ['Tab', 'Shift+Tab']) {
              await editor.click()
              await page.keyboard.press('Escape')
              await page.keyboard.press(key)
              await page.evaluate(
                () =>
                  new Promise<void>((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
                  ),
              )
              await expect(
                page.locator(`[data-field-path="${field}"] .editor-container :focus`),
                `${field}: Escape then ${key}, attempt ${attempt + 1}`,
              ).toHaveCount(0)
            }
          }
        }
      },
    )

    test('should close a creatable select menu before dismissing its drawer', async () => {
      const drawer = await openRichTextRelationshipDrawer({ page, postsURL })
      const controls = await openDrawerFilters({ collectionLabel: 'Post', drawer })

      await controls.nth(0).click()
      await page.getByRole('option', { name: 'Title', exact: true }).click()
      await controls.nth(1).click()
      await page.getByRole('option', { name: 'is in', exact: true }).click()
      const input = drawer.locator('.condition__value').getByRole('combobox')

      await input.fill('Escape regression')
      await expect(input).toHaveAttribute('aria-expanded', 'true')
      await input.press('Escape')
      await expect(drawer).toBeVisible()
      await expect(input).toHaveAttribute('aria-expanded', 'false')
      await expect(input).toBeFocused()
      await input.press('Escape')
      await expect(drawer).toBeHidden()
    })
  })

  test.describe('2.1.4 Character Key Shortcuts (A)', () => {
    test(
      'should close only the top popup when Escape is pressed in a rich-text flyout',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3661
        const drawer = await openRichTextRelationshipDrawer({ page, postsURL })
        const { groupByContent: groupByPopup } = await openGroupBy(page)

        await groupByPopup.locator('.group-by-control__select-trigger').first().click()
        const nestedOption = page
          .locator('.popup__content')
          .last()
          .getByRole('menuitemradio')
          .first()
        await expect(nestedOption).toBeVisible()
        await nestedOption.focus()
        await page.keyboard.press('Escape')

        await expect(drawer).toBeVisible()
        await expect(groupByPopup).toBeVisible()
        await expect(nestedOption).toBeHidden()
      },
    )
  })

  test.describe('2.4.1 Bypass Blocks (A)', () => {
    test(
      'should skip navigation on collection, dashboard, and mobile views',
      { tag: ['@admin-navigation'] },
      async () => {
        for (const view of ['collection', 'dashboard', 'mobile'] as const) {
          try {
            if (view === 'mobile') {
              await page.setViewportSize({ height: 844, width: 390 })
              await openMainNavigation({ page, postsURL })
            } else if (view === 'dashboard') {
              await page.goto(formatAdminURL({ adminRoute: '/admin', serverURL }))
              await expect(page.locator('.dashboard')).toBeVisible()
            } else {
              await gotoPostsList({ page, postsURL })
            }
            const skip = page.getByRole('link', { name: /skip to content/i })

            if (view === 'mobile') {
              await skip.focus()
            } else {
              await page.keyboard.press('Tab')
            }
            await expect(skip).toBeFocused()
            await expect(skip).toBeInViewport()
            await skip.press('Enter')
            if (view === 'dashboard') {
              await expect(page.locator('#payload-main-content')).toBeFocused()
            } else {
              await expect(page.getByRole('main')).toBeFocused()
            }
            if (view === 'mobile') {
              await expect(page.locator('aside.nav')).not.toHaveClass(/nav--nav-open/)
            }
            await page.keyboard.press('Tab')
            await expectFocusInside({
              container: view === 'dashboard' ? page.locator('.dashboard') : page.getByRole('main'),
              page,
            })
            await expect(page.locator(':focus')).toBeInViewport()
          } finally {
            await page.setViewportSize({ height: 720, width: 1280 })
          }
        }
      },
    )

    test(
      'should include grouped pagination in the main landmark',
      { tag: ['@admin-navigation'] },
      async () => {
        await page.goto(`${postsURL.list}?groupBy=accessibilitySelect&limit=1`)
        try {
          const pagination = page.getByRole('button', { name: 'Next table page', exact: true })

          await expect(pagination).toBeVisible()
          await expect(
            page.getByRole('main').getByRole('button', { name: 'Next table page', exact: true }),
          ).toBeVisible()
        } finally {
          await page.goto(`${postsURL.list}?groupBy=&limit=10`)
          await expect(page.locator('tbody tr')).toHaveCount(3)
        }
      },
    )
  })

  test.describe('2.4.2 Page Titled (A)', () => {
    for (const { anonymous, label, path, tag, title } of [
      { anonymous: true, label: 'login', path: '/login', tag: '@auth', title: /login|log in/i },
      {
        anonymous: false,
        label: 'collection list',
        path: '/collections/posts',
        tag: '@admin-navigation',
        title: /Posts/i,
      },
      {
        anonymous: false,
        label: 'document editor',
        path: '/collections/posts/:id',
        tag: '@document-editing',
        title: /Editing.*Post/i,
      },
      {
        anonymous: false,
        label: 'media creation',
        path: '/collections/media/create',
        tag: '@media',
        title: /Media/i,
      },
      {
        anonymous: false,
        label: 'trash',
        path: '/collections/posts/trash',
        tag: '@trash',
        title: /Trash/i,
      },
    ]) {
      test(
        `should identify the ${label} workflow in the page title`,
        { tag: ['@a11y-workflow', tag] },
        async ({ page: workflowPage }) => {
          if (anonymous) {
            await prepareSignInPage({ page: workflowPage, serverURL })
          } else {
            await prepareWorkflowPage({ page: workflowPage, serverURL })
          }
          const expectWorkflowTitle = async (workflowPath: string) => {
            await workflowPage.goto(`${serverURL}/admin${workflowPath}`)
            await expect(workflowPage).toHaveURL(
              (url) => url.origin === serverURL && url.pathname === `/admin${workflowPath}`,
            )
            await expect(workflowPage).toHaveTitle(title)
            // Page language is also required when assistive technology reads these views.
            await expect(workflowPage.locator('html')).toHaveAttribute('lang', 'en')
          }
          if (label === 'document editor') {
            await withWorkflowPosts({
              action: async ([doc]) => expectWorkflowTitle(`/collections/posts/${doc.id}`),
              labels: ['Editor'],
              page: workflowPage,
              serverURL,
            })
          } else {
            await expectWorkflowTitle(path)
          }
        },
      )
    }
  })

  test.describe('2.4.3 Focus Order (A)', () => {
    test('should expose a named deletion alert with its warning and safe initial focus', async () => {
      // PYLD-3769: focus a real safe action; exact dialog speech is checked manually.
      await gotoFirstPost({ page, postsURL, serverURL })
      const moreOptions = page.locator('.doc-controls__popup .popup__trigger-wrap button')

      await moreOptions.focus()
      await moreOptions.press('Enter')
      const deleteAction = page.getByRole('menuitem', { name: 'Delete', exact: true })

      await deleteAction.focus()
      await deleteAction.press('Enter')
      const dialog = page.getByRole('alertdialog', { name: 'Confirm deletion', exact: true })

      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAccessibleDescription(
        /^You are about to move the Post .+ to the trash\. Are you sure\?$/,
      )
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
      await expect(dialog.getByRole('button', { name: 'Confirm', exact: true })).not.toBeFocused()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(moreOptions).toBeFocused()
    })

    test('should move focus into Copy to locale when opened from the overflow menu', async () => {
      // PYLD-3682: DOM focus evidence; virtual-cursor entry was checked manually.
      await gotoFirstPost({ page, postsURL, serverURL })
      const moreOptions = page.locator('.doc-controls__popup .popup__trigger-wrap button')

      await moreOptions.focus()
      await moreOptions.press('Enter')
      const trigger = page.locator('#copy-locale-data__button')

      await trigger.focus()
      await trigger.press('Enter')
      const drawer = page.locator('#copy-locale')

      await expect(drawer).toBeVisible()
      await expect(drawer).toHaveAccessibleName('Copy to locale')
      await expectFocusInside({ container: drawer, page })
      await expect(trigger).not.toBeFocused()
    })

    test('should exclude hidden Lexical controls from the accessibility tree', async () => {
      // PYLD-3789: both top-level and Blocks editors, with actual hidden controls present.
      await gotoCreatePost({ page, postsURL })
      await insertTextBlockWithKeyboard({ page })
      for (const field of ['content', 'layout.0.body']) {
        const container = page.locator(`[data-field-path="${field}"]`)
        const editor = container.locator('[contenteditable="true"]')
        const hiddenNames = /^(Drag to move|Add block|Edit link|Remove link)$/

        await editor.fill(`Hidden controls ${field}`)
        await page.mouse.move(0, 0)
        const handles = container.locator('.draggable-block-menu__button, .add-block-menu')

        await expect(handles).toHaveCount(2)
        for (const control of await handles.all()) {
          await expect(control).toBeHidden()
          await expect.poll(() => control.ariaSnapshot()).toBe('')
        }
        await expect(container.getByRole('button', { name: hiddenNames })).toHaveCount(0)
        const linkControls = container.locator('.link-editor .link-edit, .link-editor .link-trash')

        await expect(linkControls).toHaveCount(2)

        for (const control of await linkControls.all()) {
          await expect(control).toBeHidden()
          expect(await control.ariaSnapshot()).toBe('')
        }
        await editor.locator('p').first().hover()
        const drag = container.getByRole('button', { name: 'Drag to move', exact: true })

        await expect(drag).toBeVisible()
        await expect(drag).toHaveAccessibleName('Drag to move')
        await page.mouse.move(0, 0)
        await expect(drag).toHaveCount(0)
      }
    })

    test('should restore submit focus after an asynchronous custom response handler completes', async () => {
      const responseURL = '**/api/a11y-custom-response'

      await page.route(responseURL, (route) => route.fulfill({ json: {} }))
      try {
        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: '/custom-response-form', serverURL }),
        )
        const form = page.locator('.custom-response-form')
        const submit = page.getByRole('button', { name: 'Submit custom response', exact: true })
        const finish = page.getByRole('button', { name: 'Finish response handler', exact: true })

        await expect(form).toHaveAttribute('data-form-ready', 'true')
        await submit.press('Enter')
        await expect(finish).toBeEnabled()
        await expect(submit).toBeDisabled()
        await expect(form).toHaveAttribute('data-form-ready', 'false')
        // Finish the handler without moving focus away from the disabled submitter.
        await finish.evaluate((button: HTMLButtonElement) => button.click())
        await expect(finish).toBeDisabled()
        await expect(form).toHaveAttribute('data-form-ready', 'true')
        await expect(submit).toBeEnabled()
        await expect(submit).toBeFocused()
      } finally {
        await page.unroute(responseURL)
      }
    })

    for (const { name, activate } of [
      { name: 'keyboard', activate: ({ target }: { target: Locator }) => target.press('Enter') },
      { name: 'pointer', activate: ({ target }: { target: Locator }) => target.click() },
    ]) {
      test(`should preserve separate return targets for lazy nested modals using ${name}`, async () => {
        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: '/custom-modal-ids', serverURL }),
        )
        const trigger = page.getByRole('button', { name: 'Confirmation actions', exact: true })

        await trigger.press('Enter')
        await page
          .getByRole('menuitem', { name: 'More confirmation actions', exact: true })
          .press('Enter')
        const opener = page.getByRole('menuitem', { name: 'Open nested modal flow', exact: true })

        await activate({ target: opener })
        const parent = page.getByRole('dialog', { name: 'Lazy parent', exact: true })
        const child = page.getByRole('dialog', { name: 'Child title', exact: true })
        const childOpener = parent.getByRole('button', { name: 'Open nested child', exact: true })

        await expect(parent.getByRole('heading')).toBeFocused()
        await childOpener.press('Enter')
        await expect(child.getByRole('heading')).toBeFocused()
        await child.getByRole('button', { name: 'Close child', exact: true }).press('Enter')
        await expect(child).toBeHidden()
        await expect(childOpener).toBeFocused()
        const childTrigger = parent.getByRole('button', { name: 'Child actions', exact: true })

        await childTrigger.press('Enter')
        await parent
          .getByRole('menuitem', { name: 'More child actions', exact: true })
          .press('Enter')
        const childMenuItem = parent.getByRole('menuitem', {
          name: 'Open and remove child opener',
          exact: true,
        })

        await activate({ target: childMenuItem })
        await expect(child.getByRole('heading')).toBeFocused()
        await child.getByRole('button', { name: 'Close child', exact: true }).press('Enter')
        await expect(child).toBeHidden()
        await expect(childTrigger).toBeFocused()
        await parent.getByRole('button', { name: 'Close lazy parent', exact: true }).press('Enter')
        await expect(parent).toBeHidden()
        await expect(trigger).toBeFocused()
      })
    }

    for (const removal of ['none', 'after opening', 'while opening']) {
      test(`should return focus to the root popup after a nested confirmation with opener removal ${removal}`, async () => {
        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: '/custom-modal-ids', serverURL }),
        )
        const trigger = page.getByRole('button', { name: 'Confirmation actions', exact: true })

        await trigger.press('Enter')
        await page
          .getByRole('menuitem', { name: 'More confirmation actions', exact: true })
          .press('Enter')
        await page
          .getByRole('menuitem', {
            name:
              removal === 'while opening' ? 'Open and remove opener' : 'Open popup confirmation',
            exact: true,
          })
          .press('Enter')
        const dialog = page.getByRole('dialog', { name: 'Popup confirmation', exact: true })

        await expect(dialog.getByRole('heading')).toBeFocused()
        if (removal === 'after opening') {
          await dialog.getByRole('button', { name: 'Remove opener', exact: true }).click()
        }
        await dialog
          .getByRole('button', { name: 'Close popup confirmation', exact: true })
          .press('Enter')
        await expect(dialog).toBeHidden()
        await expect(trigger).toBeFocused()
      })
    }

    test(
      'should restore focus to the confirmation trigger after keyboard cancellation',
      { tag: ['@a11y-workflow', '@dialogs', '@trash'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            for (const dismissal of ['Escape', 'Cancel', 'Close']) {
              const { dialog, trigger } = await openWorkflowDeleteDialog({ page: workflowPage })

              if (dismissal === 'Escape') {
                await workflowPage.keyboard.press('Escape')
              } else {
                await tabToWorkflowControl({
                  control: dialog.getByRole('button', { name: dismissal, exact: true }),
                  page: workflowPage,
                })
                await workflowPage.keyboard.press('Enter')
              }
              await expect(dialog).toBeHidden()
              await expectPersistedWorkflowPost({ id, page: workflowPage, serverURL, title })
              await expect(trigger, `Focus after ${dismissal}`).toBeFocused()
              await expect(workflowPage).toHaveURL(postsURL.edit(id))
            }
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test('should move focus into a named side panel opened from the versioned creation form', async () => {
      // pyld-3718
      const drawer = await openRelationshipCreationDrawer({ page, postsURL })

      await expect(drawer).toHaveAccessibleName(/creating.*post/i)
      await expectFocusInside({ container: drawer, page })
      await expect(drawer.getByRole('heading', { name: /creating.*post/i })).toBeVisible()
    })
    test(
      'should keep unsaved input when keyboard navigation is cancelled',
      { tag: ['@a11y-workflow', '@document-editing', '@dialogs'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const subtitle = workflowPage.getByLabel('Subtitle', { exact: true })
            const value = `${title} unsaved change`
            const baselineResponse = await workflowPage.request.get(`${serverURL}/api/posts/${id}`)
            const baselineSubtitle = (await baselineResponse.json()).subtitle ?? null

            await tabToWorkflowControl({ control: subtitle, page: workflowPage })
            await workflowPage.keyboard.type(value)
            const breadcrumb = workflowPage
              .locator('.step-nav')
              .getByRole('link', { name: 'Posts', exact: true })

            await tabToWorkflowControl({
              control: breadcrumb,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            const dialog = workflowPage.getByRole('dialog', {
              name: 'Leave without saving',
              exact: true,
            })

            await expectFocusInside({ container: dialog, page: workflowPage })
            await expect(dialog).toContainText(/changes.*not.*saved|unsaved/i)
            const stay = dialog.getByRole('button', { name: 'Stay on this page', exact: true })

            await tabToWorkflowControl({ control: stay, page: workflowPage })
            await workflowPage.keyboard.press('Enter')
            await expect(dialog).toBeHidden()
            await expect(workflowPage).toHaveURL(postsURL.edit(id))
            await expect(subtitle).toHaveValue(value)
            await expect(breadcrumb).toBeFocused()
            await expectPersistedWorkflowPost({ id, page: workflowPage, serverURL, title })
            await expect
              .poll(async () => {
                const response = await workflowPage.request.get(
                  `${serverURL}/api/posts/${id}?draft=true`,
                )

                return (await response.json()).subtitle ?? null
              })
              .toBe(baselineSubtitle)
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should return focus to the active dashboard tab when pagination disappears',
      { tag: ['@admin-navigation'] },
      async () => {
        const previousViewport = page.viewportSize()
        const preference = await (
          await page.request.get(`${serverURL}/api/payload-preferences/recently-viewed`)
        ).json()
        const documents: Array<{ id: number | string; title: string }> = []

        dashboardCleanup.push(async () => {
          await page.request.post(`${serverURL}/api/payload-preferences/recently-viewed`, {
            data: { value: preference?.value ?? { items: [] } },
          })
          for (const document of documents) {
            const response = await page.request.delete(`${serverURL}/api/posts/${document.id}`)

            expect(response.ok()).toBe(true)
          }
          if (previousViewport) {
            await page.setViewportSize(previousViewport)
          }
        })

        for (let index = 0; index < 9; index++) {
          const response = await page.request.post(`${serverURL}/api/posts?draft=true`, {
            data: { accessibilitySelect: 'one', title: `Pagination focus document ${index + 1}` },
          })

          expect(response.ok()).toBe(true)
          documents.push((await response.json()).doc)
        }
        const preferenceResponse = await page.request.post(
          `${serverURL}/api/payload-preferences/recently-viewed`,
          {
            data: {
              value: {
                items: documents.map(({ id }) => ({ id, collectionSlug: 'posts' })),
              },
            },
          },
        )

        expect(preferenceResponse.ok()).toBe(true)
        await page.setViewportSize({ height: 900, width: 375 })
        await page.goto(`${serverURL}/admin`)
        const widget = page.locator('.activity-widget')
        const recents = widget.getByRole('button', { name: 'Recently viewed', exact: true })

        await recents.focus()
        await recents.press('Enter')
        await expect(widget.locator('.document-card__title')).toHaveText(
          documents.slice(0, 4).map(({ title }) => title),
        )
        const next = widget.getByRole('button', { name: 'Next', exact: true })

        await next.focus()
        await next.press('Enter')
        await expect(widget.locator('.document-card__title')).toHaveText(
          documents.slice(4, 8).map(({ title }) => title),
        )
        await expect(next).toBeFocused()
        // The server rendered the first 8 documents, so only the third page fetches the new total.
        while (documents.length > 4) {
          const deleted = await page.request.delete(`${serverURL}/api/posts/${documents[4].id}`)

          expect(deleted.ok()).toBe(true)
          documents.splice(4, 1)
        }
        await next.press('Enter')
        await expect(widget.locator('.activity-widget__pagination')).toHaveCount(0)
        await expect(widget.locator('.document-card__title')).toHaveText(
          documents.slice(0, 4).map(({ title }) => title),
        )
        await expect(recents).toBeFocused()
        await expectPaintedFocus({ page })
      },
    )

    test(
      'should focus the block date-picker calendar when opened with the keyboard',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3791
        try {
          for (const day of [15, 14]) {
            await page.clock.setFixedTime(new Date(2026, 8, day, 12))
            const { calendar, field, input } = await prepareBlockDateField({ page, postsURL })
            const precedingText = field
              .locator('..')
              .getByRole('textbox', { name: 'Text', exact: true })

            await precedingText.focus()
            await page.keyboard.press('Tab')
            await expect(input).toBeFocused()
            await expect(calendar).toBeHidden()

            for (const key of ['ArrowDown', 'ArrowUp', 'Enter']) {
              await page.keyboard.press(key)
              await expect(calendar).toBeVisible()
              await expectFocusInside({ container: calendar, page })
              if (day === 14) {
                await expect(
                  calendar.locator(
                    '.react-datepicker__day--014:not(.react-datepicker__day--outside-month)',
                  ),
                ).toHaveAttribute('aria-disabled', 'true')
                await expect(calendar.getByRole('button', { name: 'Previous Month' })).toBeFocused()
              }
              await page.keyboard.press('Escape')
              await expect(calendar).toBeHidden()
              await expect(input).toBeFocused()
            }
          }
        } finally {
          await page.clock.setSystemTime(new Date())
        }
      },
    )

    test(
      'should move focus between named block date-picker days with arrow keys',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3739
        await page.clock.setFixedTime(new Date(2026, 8, 15, 12))

        try {
          const { calendar, input } = await prepareBlockDateField({ page, postsURL })

          await input.focus()
          await page.keyboard.press('ArrowDown')
          await expect(calendar).toBeVisible()
          const day = calendar.locator('.react-datepicker__day:focus')

          await expect(day).toHaveAccessibleName(/September 15.*2026/i)
          await page.keyboard.press('ArrowRight')
          await expect(day).toHaveAccessibleName(/September 16.*2026/i)
          await page.keyboard.press('ArrowLeft')
          await expect(day).toHaveAccessibleName(/September 15.*2026/i)
          await page.keyboard.press('PageDown')
          await expect(day).toHaveAccessibleName(/October 15.*2026/i)
          await page.keyboard.press('PageUp')
          await expect(day).toHaveAccessibleName(/September 15.*2026/i)
          await page.keyboard.press('Enter')
          await expect(input).toHaveValue('09/15/2026')
          await page.keyboard.press('Escape')
          await expect(input).toBeFocused()
        } finally {
          await page.clock.setSystemTime(new Date())
        }
      },
    )

    test(
      'should navigate LLM instructions tabs and the editor in keyboard order',
      { tag: ['@document-editing'] },
      async () => {
        const field = await openLLMInstructions({ page, serverURL })
        const additionalTab = field.getByRole('tab', {
          name: 'Additional instructions',
          exact: true,
        })
        const systemTab = field.getByRole('tab', {
          name: 'System instructions (read-only)',
          exact: true,
        })
        const editor = field.getByRole('textbox', { name: 'Additional instructions', exact: true })
        const toolbarButtons = field.locator('.fixed-toolbar').getByRole('button')

        await expect(additionalTab).toHaveAttribute('tabindex', '0')
        await expect(systemTab).toHaveAttribute('tabindex', '-1')
        await additionalTab.focus()
        await page.keyboard.press('ArrowRight')
        await expect(systemTab).toBeFocused()
        await expect(additionalTab).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('ArrowRight')
        await expect(additionalTab).toBeFocused()
        await page.keyboard.press('End')
        await expect(systemTab).toBeFocused()
        await page.keyboard.press('Home')
        await expect(additionalTab).toBeFocused()
        await page.keyboard.press('ArrowLeft')
        await expect(systemTab).toBeFocused()
        await page.keyboard.press('Space')
        await expect(systemTab).toHaveAttribute('aria-selected', 'true')
        await expect(additionalTab).toHaveAttribute('aria-selected', 'false')
        await expect(systemTab).toHaveAttribute('tabindex', '0')
        await expect(additionalTab).toHaveAttribute('tabindex', '-1')
        await expect(editor).toHaveCount(0)
        await expect(toolbarButtons).toHaveCount(0)

        const systemPanel = field.getByRole('tabpanel', {
          name: 'System instructions (read-only)',
          exact: true,
        })

        await expect(systemTab).toHaveAttribute(
          'aria-controls',
          (await systemPanel.getAttribute('id'))!,
        )
        await page.keyboard.press('Tab')
        await expect(systemPanel).toBeFocused()
        await page.keyboard.press('Tab')
        await expect
          .poll(() => field.evaluate((element) => element.contains(document.activeElement)))
          .toBe(false)
        await page.keyboard.press('Shift+Tab')
        await expect(systemPanel).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await expect(systemTab).toBeFocused()
        await page.keyboard.press('ArrowLeft')
        await expect(additionalTab).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(additionalTab).toHaveAttribute('aria-selected', 'true')

        const additionalPanel = field.getByRole('tabpanel', {
          name: 'Additional instructions',
          exact: true,
        })

        await expect(additionalTab).toHaveAttribute(
          'aria-controls',
          (await additionalPanel.getAttribute('id'))!,
        )
        await page.keyboard.press('Tab')
        await expect(additionalPanel).toBeFocused()
        await expect(toolbarButtons.first()).toBeVisible()

        await page.keyboard.press('Tab')
        await expect(toolbarButtons.first()).toBeFocused()
        for (const button of (await toolbarButtons.all()).slice(1)) {
          await page.keyboard.press('ArrowRight')
          await expect(button).toBeFocused()
        }

        await page.keyboard.press('Tab')
        await expect(editor).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await expect(toolbarButtons.last()).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(editor).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          field.getByRole('button', { name: 'Insert Paragraph', exact: true }),
        ).toBeFocused()
        await page.keyboard.press('Tab')
        await expect
          .poll(() => field.evaluate((element) => element.contains(document.activeElement)))
          .toBe(false)
      },
    )

    test(
      'should return focus to each list-options trigger after its Close button',
      { tag: ['@admin-navigation'] },
      async () => {
        for (const [selector, name] of [
          ['#toggle-group-by', /group by/i],
          ['.columns-button__button', /columns/i],
        ] as const) {
          await gotoPostsList({ page, postsURL })
          const trigger = page.locator(selector)

          await trigger.press('Enter')
          const dialog = page.getByRole('dialog', { name })
          const close = dialog.getByRole('button', { name: /close/i })

          await expect(close).toBeFocused()
          await page.keyboard.press('Enter')
          await expect(dialog).toBeHidden()
          await expect.soft(trigger).toBeFocused()
        }
      },
    )

    test('should reorder widgets using the dedicated keyboard drag control', async () => {
      // PYLD-3642: browser coverage complements the NVDA regression.
      await openDashboardEditor({ page, serverURL })
      const widgets = page.locator('.modular-dashboard .widget[data-slug]')

      const linkedWidget = widgets.filter({ has: page.locator('.widget-content a[href]') }).first()
      const linkedDrag = linkedWidget.getByRole('button', { name: 'Drag to reorder', exact: true })

      await linkedDrag.focus()
      await page.keyboard.press('Space')
      const overlay = page.locator('.drag-overlay')

      await expect(overlay).toBeVisible()
      expect(await overlay.ariaSnapshot()).toBe('')
      expect(await linkedWidget.ariaSnapshot()).toContain('link')
      await overlay.locator('a[href]').first().focus()
      await expect(linkedDrag).toBeFocused()
      await page.keyboard.press('Space')
      await expect(overlay).toHaveCount(0)

      while ((await widgets.count()) > 0) {
        await widgets.last().locator('.widget-wrapper__delete-btn').click()
      }
      await addCollectionQueryWidget({ page })
      await addCollectionQueryWidget({ page })
      const firstID = await widgets.first().getAttribute('data-slug')
      const lastID = await widgets.last().getAttribute('data-slug')
      const drag = widgets.last().getByRole('button', { name: 'Drag to reorder', exact: true })

      await drag.focus()
      await page.keyboard.press('Space')
      await expect(page.locator('.drag-overlay')).toBeVisible()
      await expect(drag).toHaveAttribute('aria-pressed', 'true')
      await waitForKeyboardDragActivation({ page })
      await expect(page.getByRole('status').filter({ hasText: /Order:/ })).toHaveCount(1)
      await page.keyboard.press('ArrowLeft')
      const overFirstWidget = page.getByRole('status').filter({ hasText: /moved to/i })

      await expect(overFirstWidget).toContainText(/moved to.*Order: [12]/i)
      if ((await overFirstWidget.innerText()).match(/moved to.*Order: 2/i)) {
        await page.keyboard.press('ArrowLeft')
      }
      await expect(overFirstWidget).toContainText(/moved to.*Order: 1/i)
      await page.keyboard.press('Space')
      await expect(widgets.first()).toHaveAttribute('data-slug', lastID!)
      await expect(widgets.last()).toHaveAttribute('data-slug', firstID!)
      await expect(page.locator('.drag-overlay')).toHaveCount(0)
    })

    test('should preserve dashboard focus and expose widget content and independent actions while editing', async () => {
      // PYLD-3632: retain header focus when entering edit mode.
      // PYLD-3592: focus each newly added widget.
      // PYLD-3634: visit the size control once in each direction.
      const header = await openDashboardEditor({ page, serverURL })

      await expectFocusInside({ container: header, page })
      await test.step('Read widget content before its named actions', async () => {
        const widget = page.locator('.widget[data-slug^="upload-dropzone-"]')
        const card = widget.locator('.draggable')
        const drag = widget.getByRole('button', { name: 'Drag to reorder', exact: true })

        await expect(
          widget
            .getByRole('region', { name: 'Upload files' })
            .getByText('Upload from your computer via drag-and-drop, or click the button below'),
        ).toBeVisible()
        await card.focus()
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Tab')
        await expect(card).toBeFocused()
        await expect(card).toHaveAccessibleName('Upload files')
        await expect(drag).toHaveAccessibleDescription(/Upload files/)
        await page.keyboard.press('Tab')
        await expect(drag).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          widget.getByRole('button', { name: 'Edit Upload files', exact: true }),
        ).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          widget.getByRole('button', { name: /^Resize Upload files, current size: small$/ }),
        ).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(
          widget.getByRole('button', { name: 'Delete Upload files', exact: true }),
        ).toBeFocused()
      })
      const widget = await addCollectionQueryWidget({ page })

      // PYLD-3572: include every visible error bullet in the card name and drag-handle description.
      // Exact focus announcements require manual Safari/WebKit and VoiceOver verification.
      await test.step('Expose the added widget content and structure', async () => {
        const card = widget.locator('.draggable')
        const bullets = await widget
          .locator('.collection-query-widget__error-list li')
          .allTextContents()

        expect(bullets.length).toBeGreaterThan(0)
        for (const bullet of bullets) {
          await expect(card).toHaveAccessibleName(new RegExp(bullet.trim()))
          await expect(
            widget.getByRole('button', { name: 'Drag to reorder', exact: true }),
          ).toHaveAccessibleDescription(new RegExp(bullet.trim()))
        }
        await expect(widget.getByRole('listitem')).toHaveCount(bullets.length)
        await expect(card).toHaveRole('group')
        await expect(widget.getByRole('button', { name: /^edit /i })).toHaveCount(1)
      })
      const drag = widget.getByRole('button', { name: 'Drag to reorder', exact: true })

      await expect(widget.locator('.draggable')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(drag).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(widget.locator('.draggable')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(drag).toBeFocused()
      await page.keyboard.press('Space')
      await expect(page.locator('.drag-overlay')).toBeVisible()
      await expect(drag).toHaveAttribute('aria-pressed', 'true')
      await waitForKeyboardDragActivation({ page })
      await expect(
        page.getByRole('status').filter({ hasText: /Collection query.*Order:/i }),
      ).toHaveCount(1)
      await expect(page.locator('[id^="widget-editor-"]:visible')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(page.locator('.drag-overlay')).toHaveCount(0)
      await expect(drag).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(widget.locator('.widget-wrapper__edit-btn')).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.locator('[id^="widget-editor-"]:visible')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(page.locator('[id^="widget-editor-"]:visible')).toHaveCount(0)
      await waitForFocusRestoration({ page })
      await expect(widget.locator('.widget-wrapper__edit-btn')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(widget.locator('.widget-wrapper__size-btn')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(widget.locator('.widget-wrapper__delete-btn')).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(widget.locator('.widget-wrapper__size-btn')).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(widget.locator('.widget-wrapper__edit-btn')).toBeFocused()
      const queryWidgets = page.locator('.widget[data-slug^="collection-query-"]')
      const countBeforeDelete = await queryWidgets.count()

      expect(countBeforeDelete).toBeGreaterThan(1)
      await widget.locator('.widget-wrapper__delete-btn').press('Enter')
      await expect(queryWidgets).toHaveCount(countBeforeDelete - 1)
      await expect(widget).toHaveCount(0)
    })

    test(
      'should omit a finished relationship loading indicator from the accessibility tree',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3650: opacity alone must not leave the completed loading overlay exposed.
        const drawer = await openRelationshipCreationDrawer({ page, postsURL })
        const overlay = drawer.locator('.loading-overlay--drawer')

        await expect(drawer.locator('[data-form-ready="true"]').first()).toBeVisible()
        await expect(overlay).toHaveCount(1)
        await expect(overlay).toHaveAttribute('aria-hidden', 'true')
        expect(await overlay.ariaSnapshot()).toBe('')
        expect(await drawer.ariaSnapshot()).not.toMatch(/Loading/i)
      },
    )

    test(
      'should focus inserted Array and Block rows on the page and in the active document drawer',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3630
        await gotoCreatePost({ page, postsURL })
        await page.locator('#field-items .array-field__add-row').press('Enter')
        const arrayRow = page.locator('#field-items .array-field__row').last()

        await expect(arrayRow).toContainText('Label')
        await expectFocusInside({ container: arrayRow, page })
        const blockRow = await insertTextBlockWithKeyboard({ page })

        await expectFocusInside({ container: blockRow, page })
        await expect(page.locator(':focus')).toBeInViewport()
        await page.locator('#relatedPost-add-new button').press('Enter')
        const drawer = page.locator('dialog[id^="doc-drawer_posts_"]')

        await expect(drawer.getByRole('textbox', { name: /^Title/ })).toBeVisible()
        await drawer.locator('#field-items .array-field__add-row').press('Enter')
        await expectFocusInside({ container: drawer.locator('.array-field__row').last(), page })
        await expect(page.locator(':focus')).toBeInViewport()

        await drawer.locator('#field-layout > .blocks-field__drawer-toggler').press('Enter')
        const picker = page.locator('[id^="drawer_2_blocks-drawer-"]')

        await picker.getByRole('button', { name: 'Text block', exact: true }).press('Enter')
        await picker.getByRole('button', { name: 'Insert', exact: true }).press('Enter')
        await expect(picker).toBeHidden()
        await expectFocusInside({ container: drawer.locator('.blocks-field__row').last(), page })
        await expect(page.locator(':focus')).toBeInViewport()
      },
    )

    test(
      'should visit every theme option with arrow keys including the middle option',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3636, PYLD-3645: keyboard navigation and selected Theme state.
        await page.goto(formatAdminURL({ adminRoute: '/admin', serverURL }))
        await openNavigationForUserMenu({ page })
        await page.locator('.user-menu__trigger').press('Enter')
        await page.getByRole('menuitem', { name: /theme/i }).press('Enter')
        const options = page.getByRole('menuitemradio')

        await expect(options).toHaveCount(3)
        const selected = page.getByRole('menuitemradio', { checked: true })

        await expect(selected).toHaveCount(1)
        const originalTheme = (await selected.innerText()).trim()

        await page.keyboard.press('Home')
        await expect(options.nth(0)).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(options.nth(1)).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(options.nth(2)).toBeFocused()
        await page.keyboard.press('ArrowUp')
        await expect(options.nth(1)).toBeFocused()
        try {
          await page.keyboard.press('Space')
          await expect(options.nth(1)).toHaveAttribute('aria-checked', 'true')
          await expect(selected).toHaveCount(1)
        } finally {
          await page.getByRole('menuitemradio', { name: originalTheme, exact: true }).press('Enter')
          await page.keyboard.press('Escape')
        }
      },
    )

    test(
      'should move focus into the Add Block drawer when opened by keyboard',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3624
        await gotoCreatePost({ page, postsURL })
        await page.locator('#field-layout > .blocks-field__drawer-toggler').press('Enter')
        const drawer = page.locator('[id^="drawer_1_blocks-drawer-"]')

        await expect(drawer).toBeVisible()
        await expectFocusInside({ container: drawer, page })
      },
    )

    test(
      'should keep focus visible when tabbing backwards into a Lexical editor inside a block field',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3790
        await gotoCreatePost({ page, postsURL })
        const row = await insertTextBlockWithKeyboard({ page })
        const editor = row.locator('[contenteditable="true"]')
        const followingField = row.locator('input[name="layout.0.text"]')

        await editor.fill('Block body focus order')
        await page.mouse.move(0, 0)
        await followingField.focus()
        let hasReachedEditor = false
        for (let index = 0; index < 30; index++) {
          await page.keyboard.press('Shift+Tab')
          await expectPaintedFocus({ page })
          if (await editor.evaluate((element) => element === document.activeElement)) {
            hasReachedEditor = true
            break
          }
        }
        expect(hasReachedEditor).toBe(true)
      },
    )

    test(
      'should not tab through invisible Lexical drag and add handles',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3830
        await gotoCreatePost({ page, postsURL })
        const editor = page.locator('[data-field-path="content"] [contenteditable="true"]')

        await editor.fill('Keyboard handle visibility')
        await editor.locator('p').hover()
        const field = page.locator('[data-field-path="content"]')

        await expect(field.getByRole('button', { name: 'Add block', exact: true })).toBeVisible()
        await expect(field.getByRole('button', { name: 'Drag to move', exact: true })).toBeVisible()
        await page.mouse.move(0, 0)
        await expect(field.getByRole('button', { name: 'Add block', exact: true })).toHaveCount(0)
        await expect(field.getByRole('button', { name: 'Drag to move', exact: true })).toHaveCount(
          0,
        )
        const nextField = page.locator('#field-items .array-field__add-row')
        await nextField.focus()
        let hasReachedEditor = false
        for (let index = 0; index < 30; index++) {
          await page.keyboard.press('Shift+Tab')
          const focusedName = await page.locator(':focus').getAttribute('aria-label')
          if (focusedName === 'Drag to move' || focusedName === 'Add block') {
            await expectPaintedFocus({ page })
          }
          if (await editor.evaluate((element) => element === document.activeElement)) {
            hasReachedEditor = true
            break
          }
        }
        expect(hasReachedEditor).toBe(true)
        await editor.locator('p').hover()
        await field.getByRole('button', { name: 'Add block', exact: true }).click()
        await page.getByRole('option', { name: 'Callout', exact: true }).click()
        await expect(editor.locator('.LexicalEditorTheme__block')).toHaveCount(1)
      },
    )
    test(
      'should keep arrow-key navigation inside a Lexical block actions menu',
      { tag: ['@document-editing'] },
      async () => {
        await gotoCreatePost({ page, postsURL })
        const editor = page.locator('[data-field-path="content"] [contenteditable="true"]').first()
        const trigger = editor.locator('.LexicalEditorTheme__block__actions-button').first()
        const menu = page.getByRole('menu')

        await expect(editor).toBeVisible()
        await trigger.focus()
        await expect(trigger).toBeFocused()
        await trigger.press('Enter')
        await expect(menu.getByRole('menuitem', { name: 'Move Up', exact: true })).toBeFocused()

        for (const [key, name] of [
          ['ArrowDown', 'Move Down'],
          ['ArrowDown', 'Remove'],
          ['ArrowDown', 'Move Up'],
          ['ArrowUp', 'Remove'],
          ['Home', 'Move Up'],
          ['End', 'Remove'],
        ] as const) {
          await page.keyboard.press(key)
          await expect(menu.getByRole('menuitem', { name, exact: true })).toBeFocused()
        }

        await page.keyboard.press('Escape')
        await expect(menu).toHaveCount(0)
        await expect(trigger).toBeFocused()
      },
    )

    test(
      'should move keyboard focus into the table column editor',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3771
        test.setTimeout(60000)
        await gotoPostsList({ page, postsURL })
        const trigger = page.getByRole('button', { name: 'Columns', exact: true })

        await openPopupWithKeyboard({ page, popup: page.locator('.column-selector'), trigger })
        await page.keyboard.press('Escape')
        await expect(trigger).toBeFocused()
      },
    )
    for (const form of ['document', 'login'] as const) {
      test(
        `should associate ${form} errors with their fields and focus order`,
        form === 'login'
          ? { tag: ['@auth', '@sign-in'] }
          : { tag: ['@document-editing', '@validation'] },
        async () => {
          // PYLD-3581, PYLD-3613, PYLD-3611
          const context = await page.context().browser()!.newContext()
          const { page: formPage } = await initPage({ context, serverURL })

          try {
            if (form === 'login') {
              await context.clearCookies()
              await context.route(
                (url) => url.origin === new URL(serverURL).origin,
                async (route) => {
                  await route.continue({
                    headers: { ...route.request().headers(), DisableAutologin: 'true' },
                  })
                },
              )
              await formPage.goto(
                formatAdminURL({ adminRoute: '/admin', path: '/login', serverURL }),
              )
              await formPage.locator('input[name="email"]').fill('dev@payloadcms.com')
              const password = formPage.locator('input[name="password"]')

              await expectRequiredState({ input: password })
              // Errors are exposed only after a submission; then exercise edit-and-clear without resubmitting.
              await formPage.getByRole('button', { name: 'Login', exact: true }).click()
              const passwordError = formPage
                .locator('.field-type')
                .filter({ has: password })
                .getByRole('tooltip')

              await expect(passwordError).toBeVisible()
              await password.fill('temporary')
              await expect(passwordError).toHaveCount(0)
              await password.fill('')
              await password.press('Tab')
              await expect(passwordError).toBeVisible()
              await expect(password).toHaveAttribute('aria-invalid', 'true')
            } else {
              await gotoCreatePost({ page: formPage, postsURL })
              await formPage.getByRole('button', { name: /^Publish(?: in English)?$/ }).click()
            }

            const input = formPage.locator(
              form === 'login' ? 'input[name="password"]' : '#field-title',
            )
            const error = formPage
              .locator('.field-type')
              .filter({ has: input })
              .getByRole('tooltip')

            await expect(error).toHaveCount(1)
            await expect(error).toBeVisible()
            await expect(error).not.toHaveAttribute('aria-hidden', 'true')
            await expect(input).toHaveAccessibleDescription((await error.innerText()).trim())
            await expectErrorTabOrder({ error, input })
            const originalMessage = await error.locator('.tooltip-content').textContent()

            try {
              await error.locator('.tooltip-content').evaluate((element) => {
                element.textContent =
                  'Please enter a valid value for this required field before saving your changes. ' +
                  'A'.repeat(100)
              })
              for (const direction of ['ltr', 'rtl']) {
                await formPage.locator('html').evaluate((element, dir) => {
                  element.dir = dir
                }, direction)
                for (const width of [390, 1280]) {
                  await formPage.setViewportSize({ height: 900, width })
                  await input.scrollIntoViewIfNeeded()
                  await expect(error).toBeVisible()
                  await expect
                    .poll(async () => {
                      const box = await error.boundingBox()

                      return box && box.x >= 0 && box.x + box.width <= width
                    })
                    .toBe(true)
                  expect(
                    await error.evaluate((element) => element.scrollWidth <= element.clientWidth),
                  ).toBe(true)
                  await expectErrorTabOrder({ error, input })
                }
              }
            } finally {
              await error.locator('.tooltip-content').evaluate((element, message) => {
                element.textContent = message
              }, originalMessage)
            }
          } finally {
            await context.close()
          }
        },
      )
    }

    for (const key of ['Enter', 'Space']) {
      test(
        `should retain focus after moving a rich-text block without a drag handle using ${key}`,
        { tag: ['@document-editing'] },
        async () => {
          await gotoCreatePost({ page, postsURL })
          await page.locator('[contenteditable="true"]').first().locator('p').last().click()
          await page.keyboard.type('/nohandle')
          await page
            .locator('#slash-menu')
            .getByRole('option', { name: /no handle block/i })
            .click()
          const block = page.locator('.LexicalEditorTheme__block-noHandle')
          const trigger = block.locator('.LexicalEditorTheme__block__actions-button')

          const header = block.locator('.collapsible__toggle-wrap').first()
          const nestedHandle = block.locator('.collapsible__drag')

          await expect(header.locator('.collapsible__drag')).toHaveCount(0)
          await expect(nestedHandle).toBeVisible()
          await expect(block.locator('.LexicalEditorTheme__block__block-number')).toHaveText('03')
          const paragraphs = page.locator('[contenteditable="true"]').first().locator(':scope > p')
          const paragraphCount = await paragraphs.count()

          await trigger.press(key)
          await page.getByRole('menuitem', { name: 'Move Up', exact: true }).press(key)
          await expect(block.locator('.LexicalEditorTheme__block__block-number')).toHaveText('02')
          await expect(trigger).toBeFocused()
          await header.getByRole('button', { name: 'Collapse', exact: true }).click()
          await expect(nestedHandle).toBeHidden()
          await trigger.press(key)
          await page.getByRole('menuitem', { name: 'Move Down', exact: true }).press(key)
          await expect(block.locator('.LexicalEditorTheme__block__block-number')).toHaveText('03')
          await expect(trigger).toBeFocused()
          await expect(paragraphs).toHaveCount(paragraphCount)
          await page.keyboard.press(key)
          await page.getByRole('menuitem', { name: 'Remove', exact: true }).press(key)
          await expect(block).toHaveCount(0)
          await expect(paragraphs).toHaveCount(paragraphCount)
        },
      )
    }

    test(
      'should focus and isolate nested modals with custom IDs',
      { tag: '@dialogs' },
      async () => {
        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: '/custom-modal-ids', serverURL }),
        )
        await page.getByRole('button', { name: 'Open parent' }).click()
        await expect(page.getByRole('dialog', { name: 'Parent title' })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Parent title' })).toBeFocused()
        await page.getByRole('button', { name: 'Open child' }).click()
        await expect(page.getByRole('dialog', { name: 'Child title' })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Child title' })).toBeFocused()
        await expect(page.getByTestId('parent')).toHaveAttribute('inert', '')
        await expect(page.getByTestId('child')).not.toHaveAttribute('inert')
        await page.getByRole('button', { name: 'Close child' }).click()
        await expect(page.getByTestId('parent')).not.toHaveAttribute('inert')
        await expect(page.getByRole('button', { name: 'Open child' })).toBeFocused()
        await page.getByRole('button', { name: 'Close parent' }).click()
        await expect(page.getByRole('button', { name: 'Open parent' })).toBeFocused()
      },
    )

    test(
      'should contain keyboard focus in media and nested folder modals',
      { tag: ['@media'] },
      async () => {
        // Additional coverage for PYLD-3575 and PYLD-3587; browse-cursor coverage is in screen-reader.spec.ts.
        test.setTimeout(60000)
        for (const open of [
          openBulkUploadDialog,
          openEditImageDialog,
          openFolderCreationLocation,
        ]) {
          const modal = await open({ page, serverURL })
          const firstButton = modal.getByRole('button').first()

          await firstButton.focus()
          const stopCount = await modal.locator('button, input, a[href], [tabindex="0"]').count()

          for (const key of ['Tab', 'Shift+Tab']) {
            for (let step = 0; step < stopCount + 2; step++) {
              await page.keyboard.press(key)
              expect
                .soft(await modal.evaluate((element) => element.contains(document.activeElement)))
                .toBe(true)
            }
          }
        }
      },
    )

    test(
      'should isolate modal content and restore focus after nested dismissal',
      { tag: '@dialogs' },
      async () => {
        // Additional coverage for PYLD-3575, PYLD-3587, PYLD-3644 and PYLD-3682.
        const { drawer, trigger } = await openWidgetDrawer({ page, serverURL })

        await trigger.press('Enter')
        await expect(drawer).toBeVisible()
        await expect(page.getByRole('main')).toHaveCount(0)
        await expect(drawer).toHaveAccessibleName(/add widget/i)
        await page.keyboard.press('Escape')
        await expect(drawer).toBeHidden()
        await expect(trigger).toBeFocused()
        await expect(page.getByRole('navigation').first()).toBeVisible()

        const modal = await openFolderCreationLocation({ page, serverURL })
        const parent = page.locator('dialog.drawer[open]')

        await expect(parent.getByRole('textbox')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(modal).toBeHidden()
        await expect(parent).toBeVisible()
        await expect
          .poll(() => parent.evaluate((element) => element.contains(document.activeElement)))
          .toBe(true)
        await expect(parent.getByRole('textbox').first()).toBeVisible()
      },
    )

    test(
      'should keep drawer filter options inside the active modal accessibility tree',
      { tag: ['@document-editing', '@media'] },
      async () => {
        // Additional coverage for PYLD-3662; synthesized speech still needs NVDA.
        const drawer = await openRichTextUploadDrawer({ page, postsURL })
        const controls = await openDrawerFilters({ drawer })

        await controls.nth(0).click()
        await expect(drawer.getByRole('option').first()).toBeVisible()
        await expect(page.getByRole('main')).toHaveCount(0)
      },
    )

    test(
      'should keep table actions and resize handles operable inside a creation drawer',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // Additional coverage for portals owned by the active modal.
        const drawer = await openRelationshipCreationDrawer({ page, postsURL })
        await drawer.locator('[contenteditable="true"] p').last().click()
        await drawer.locator('.toolbar-popup__dropdown-add').click()
        await drawer.locator('.toolbar-popup__dropdown-item[data-item-key="table"]').click()
        await drawer.getByRole('button', { name: '2 columns, 2 rows', exact: true }).click()
        const table = drawer.locator('[contenteditable="true"] table')
        await expect(table.locator('tr')).toHaveCount(2)
        const cell = table.locator('th, td').first()
        await cell.click()
        await cell.hover()
        await expect(drawer.locator('.TableCellResizer__ui')).toHaveCount(2)
        const width = (await cell.boundingBox())?.width ?? 0
        const resize = await drawer.locator('.TableCellResizer__ui').first().boundingBox()

        if (!resize) {
          throw new Error('Expected a visible table resize handle')
        }
        await page.mouse.move(resize.x + resize.width / 2, resize.y + resize.height / 2)
        await page.mouse.down()
        await page.mouse.move(resize.x + resize.width / 2 + 40, resize.y + resize.height / 2, {
          steps: 5,
        })
        await page.mouse.up()
        await expect
          .poll(async () => (await cell.boundingBox())?.width ?? 0)
          .toBeGreaterThan(width + 20)
        await cell.click()
        await drawer.locator('.table-cell-action-button').click()
        await drawer.locator('[data-test-id="table-insert-row-below"]').click()
        await expect(table.locator('tr')).toHaveCount(3)
      },
    )

    test(
      'should keep calendar controls operable inside a creation drawer',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // Additional coverage for modal isolation and nested popovers.
        const drawer = await openRelationshipCreationDrawer({ page, postsURL })
        await drawer.locator('#field-publishedOn input').click()
        const calendar = drawer.locator('.react-datepicker')

        await expect(calendar).toBeVisible()
        await calendar.getByRole('combobox', { name: /month/i }).selectOption('0')
        await expect(calendar.getByRole('combobox', { name: /month/i })).toHaveValue('0')
        await calendar
          .locator('.react-datepicker__day:not(.react-datepicker__day--outside-month)')
          .first()
          .click()
        await expect(drawer.locator('#field-publishedOn input')).not.toHaveValue('')
      },
    )

    test(
      'should move focus into rich-text insertion and relationship creation panels',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3676
        test.setTimeout(60000)
        const softExpect = expect.configure({ soft: true })

        for (const open of [
          openRichTextUploadDrawer,
          openRichTextRelationshipDrawer,
          openRelationshipCreationDrawer,
        ]) {
          const drawer = await open({ page, postsURL })

          await softExpect
            .poll(() => drawer.evaluate((element) => element.contains(document.activeElement)))
            .toBe(true)
        }
      },
    )

    test(
      'should keep active link editing available on the page and in a drawer',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // Additional coverage for PYLD-3665.
        for (const isDrawer of [false, true]) {
          const container = await openRichTextContext({ isDrawer, page, postsURL })
          const editor = container.locator('[contenteditable="true"]').first()

          await editor.locator('p').last().click()
          await page.keyboard.insertText('https://example.com')
          await page.keyboard.press('Space')
          await page.keyboard.press('ArrowLeft')
          await page.keyboard.press('ArrowLeft')
          const edit = container.getByRole('button', { name: 'Edit link', exact: true })

          await expect(edit).toBeVisible()
          await edit.focus()
          await edit.press('Enter')
          const linkDrawer = page.locator('dialog.lexical-link-edit-drawer')
          await expect(linkDrawer).toBeVisible()
          await expect(
            linkDrawer.getByRole('textbox', { name: 'Enter a URL', exact: true }),
          ).toHaveValue('https://example.com')
        }
      },
    )

    test(
      'should keep inactive link controls out of keyboard navigation on the page and creation panel',
      { tag: ['@relationships', '@document-editing'] },
      async () => {
        // PYLD-3665
        test.setTimeout(60000)
        for (const isDrawer of [false, true]) {
          const container = await openRichTextContext({ isDrawer, page, postsURL })
          const editor = container.locator('[contenteditable="true"]').first()

          await editor.locator('p').last().click()
          await page.keyboard.insertText('Plain text without a link')
          for (let step = 0; step < 12; step++) {
            await page.keyboard.press('Tab')
            const focus = page.locator(':focus')

            await expect.soft(focus).not.toHaveAccessibleName(/^(edit|remove) link$/i)
          }
          const controls = container.locator('.link-edit, .link-trash')

          for (const control of await controls.all()) {
            const canReceiveTab = await control.evaluate((element) => {
              const node = element as HTMLElement
              return (
                node.tabIndex >= 0 &&
                node.getClientRects().length > 0 &&
                !node.closest('[inert]') &&
                getComputedStyle(node).visibility !== 'hidden'
              )
            })

            expect
              .soft(canReceiveTab, 'Inactive floating link controls must not receive Tab')
              .toBe(false)
          }
        }
      },
    )

    test(
      'should navigate User menu items without entering hidden submenus',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3645 and PYLD-3697.
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })
        const trigger = page.locator('.user-menu__trigger')

        await trigger.focus()
        await trigger.press('Enter')

        const account = page.getByRole('menuitem', { name: /dev@payloadcms\.com/i })
        const theme = page.getByRole('menuitem', { name: /theme/i })
        const language = page.getByRole('menuitem', { name: /language/i })
        const logout = page.getByRole('menuitem', { name: /log out/i })

        await expect(account).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(theme).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(language).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(logout).toBeFocused()

        await language.focus()
        await language.press('Enter')
        const languageOption = page.getByRole('menuitemradio').first()
        await expect(languageOption).toBeFocused()
        const optionBox = (await languageOption.boundingBox())!

        await page.mouse.move(optionBox.x + optionBox.width / 2, optionBox.y + optionBox.height / 2)
        await page.mouse.move(0, 0)
        await expect(language).toHaveAttribute('aria-expanded', 'true')
        await languageOption.press('Escape')
        await expect(language).toBeFocused()

        await language.press('Enter')
        await expect(languageOption).toBeFocused()
        await theme.hover()
        await expect(theme).toHaveAttribute('aria-expanded', 'true')
        await expect(language).toBeFocused()
      },
    )

    test(
      'should close the full User menu chain when tabbing from a nested menu',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3645 and PYLD-3697.
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })
        const trigger = page.locator('.user-menu__trigger')

        await trigger.focus()
        await trigger.press('Enter')
        const language = page.getByRole('menuitem', { name: /language/i })
        await language.focus()
        await language.press('Enter')
        const languageOption = page.getByRole('menuitemradio').first()
        await expect(languageOption).toBeFocused()

        await page.keyboard.press('Tab')

        await expect(languageOption).toBeHidden()
        await expect(language).toBeHidden()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      },
    )

    test(
      'should restore visible focus when shift-tabbing from a nested User menu',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3645 and PYLD-3697.
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })
        const trigger = page.locator('.user-menu__trigger')

        await trigger.focus()
        await trigger.press('Enter')
        await expect(page.getByRole('menuitem').first()).toBeFocused()
        const language = page.getByRole('menuitem', { name: /language/i })
        await language.focus()
        await language.press('Enter')
        const languageOption = page.getByRole('menuitemradio').first()
        await expect(languageOption).toBeFocused()

        await page.keyboard.press('Shift+Tab')

        await expect(languageOption).toBeHidden()
        await expect(language).toBeHidden()
        await expect(trigger).toBeFocused()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      },
    )

    test(
      'should move focus into a mobile User menu submenu',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3645 and PYLD-3697.
        try {
          await page.setViewportSize({ height: 720, width: 320 })
          await page.goto(`${serverURL}/admin`)
          await openNavigationForUserMenu({ page })
          const trigger = page.locator('.user-menu__trigger')

          await trigger.focus()
          await trigger.press('Enter')
          await expect(page.getByRole('menuitem').first()).toBeFocused()
          const language = page.getByRole('menuitem', { name: /language/i })
          await expect(language).not.toHaveAttribute('aria-haspopup')
          await language.focus()
          await language.press('Enter')

          const back = page.getByRole('menuitem', { name: 'Language', exact: true })
          await expect(back).toBeFocused()
          await page.keyboard.press('ArrowDown')
          await expect(page.getByRole('menuitemradio').first()).toBeFocused()
        } finally {
          await page.setViewportSize({ height: 720, width: 1280 })
        }
      },
    )

    test(
      'should move keyboard focus into and through the Group by dialog',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3782 and PYLD-3783.
        await gotoPostsList({ page, postsURL })
        const trigger = page.locator('#toggle-group-by')

        await trigger.focus()
        await trigger.press('Enter')

        const dialog = page.getByRole('dialog', { name: /group by/i })
        const close = dialog.getByRole('button', { name: /close/i })
        const field = dialog.getByRole('button', { name: /field/i })

        await expect(close).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(field).toBeFocused()
        await expect(dialog).toBeVisible()
      },
    )

    test(
      'should move keyboard focus into and through the Columns dialog',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3701.
        await gotoPostsList({ page, postsURL })
        const trigger = page.locator('.columns-button__button')

        await trigger.focus()
        await trigger.press('Enter')

        const dialog = page.getByRole('dialog', { name: /columns/i })
        const close = dialog.getByRole('button', { name: /close/i })
        const search = dialog.getByRole('textbox', { name: /search columns/i })

        await expect(close).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(search).toBeFocused()
        await expect(dialog).toBeVisible()
      },
    )

    test(
      'should place a dashboard popup immediately after its trigger in the DOM',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3639
        await page.goto(`${serverURL}/admin`)
        const trigger = page.locator('.dashboard-breadcrumb-dropdown .popup__trigger-wrap button')
        await trigger.click()
        const popup = page.locator('.popup__content').last()

        await expect(popup).toBeVisible()
        expect(
          await trigger.evaluate(
            (element, popupElement) =>
              element.closest('.popup')?.querySelector(':scope > .popup__content') === popupElement,
            await popup.elementHandle(),
          ),
        ).toBe(true)
      },
    )

    test(
      'should move keyboard focus into dropdowns in rich-text relationship flyouts',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3664
        await openRichTextRelationshipDrawer({ page, postsURL })
        const { groupByContent: groupByPopup } = await openGroupBy(page)
        const fieldTrigger = groupByPopup.locator('.group-by-control__select-trigger').first()

        await fieldTrigger.focus()
        await fieldTrigger.press('Enter')
        await expect(page.locator('.popup__content').last().locator('button').first()).toBeFocused()
      },
    )

    test(
      'should leave a rich-text toolbar dropdown in normal Tab order',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3664 and PYLD-3679.
        await gotoCreatePost({ page, postsURL })
        const trigger = page.locator('.rich-text-lexical .toolbar-popup__dropdown-add')

        await trigger.focus()
        await trigger.press('Enter')
        const menu = page.locator('.toolbar-popup__dropdown-items[data-dropdown-key="add"]')
        const menuItem = menu.locator('[role^="menuitem"]').first()
        await expect(menuItem).toBeFocused()
        await expect(menuItem).toHaveAttribute('tabindex', '-1')
        await page.keyboard.press('Tab')

        await expect(menu).toBeHidden()
        await expect(trigger).not.toBeFocused()
      },
    )

    test(
      'should place rich-text dropdown content next to its trigger in logical DOM order',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3679
        await gotoCreatePost({ page, postsURL })
        const trigger = page.locator('.rich-text-lexical .toolbar-popup__dropdown-add')
        await trigger.click()
        const menu = page.locator('.toolbar-popup__dropdown-items[data-dropdown-key="add"]')

        await expect(menu).toBeVisible()
        expect(
          await trigger.evaluate(
            (element, menuElement) => element.nextElementSibling === menuElement,
            await menu.elementHandle(),
          ),
        ).toBe(true)
      },
    )

    test(
      'should return focus to the row-menu trigger after an action',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3746
        const menu = await openFirstBlockActions({ page, postsURL })
        const trigger = page.locator('#field-layout .array-actions__button').first()

        await menu.getByRole('menuitem', { name: /duplicate/i }).click()
        await expect(trigger).toBeFocused()
      },
    )

    test('should move focus into a row menu opened from the keyboard', async () => {
      // PYLD-3747
      await addTextBlock({ page, postsURL })
      await page.locator('#field-items .array-field__add-row').click()

      for (const trigger of [
        page.locator('#field-layout .array-actions__button').first(),
        page.locator('#field-items .array-actions__button').first(),
      ]) {
        const popup = page.locator('.popup__content').last()

        await openPopupWithKeyboard({
          page,
          popup,
          trigger,
        })
        await expect(popup.locator(':focus')).toBeVisible()
        await page.keyboard.press('Escape')
      }

      await gotoFirstPost({ page, postsURL, serverURL })
      const documentControlsPopup = page.locator('.popup__content').last()

      await openPopupWithKeyboard({
        page,
        popup: documentControlsPopup,
        trigger: page.locator('.doc-controls__popup .popup__trigger-wrap button'),
      })
      await expect(documentControlsPopup.locator(':focus')).toBeVisible()
    })

    test(
      'should expose only one focus target for each filter combobox',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3753
        const whereBuilder = await openPostsFilter({ page, postsURL })
        const fieldSelect = whereBuilder.locator('.condition__field')

        const indicator = fieldSelect.locator('.dropdown-indicator')
        await expect(indicator).toHaveAttribute('aria-hidden', 'true')
        expect(await indicator.evaluate((element) => element.tagName)).toBe('DIV')
      },
    )

    test(
      'should keyboard-focus every Group by field option',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3782
        await gotoPostsList({ page, postsURL })
        const { groupByContent: groupByPopup } = await openGroupBy(page)
        const fieldTrigger = groupByPopup.locator('.group-by-control__select-trigger').first()
        await fieldTrigger.press('Enter')
        const items = page.locator('.popup__content').last().locator('button')
        const itemCount = await items.count()

        expect(itemCount).toBeGreaterThan(2)
        for (let index = 0; index < itemCount; index++) {
          if (index > 0) {
            await page.keyboard.press('ArrowDown')
          }
          await expect(items.nth(index)).toBeFocused()
        }
      },
    )

    test('should focus each row label before its More options control', async () => {
      // PYLD-3787
      await addTextBlock({ page, postsURL })
      await page.locator('#field-items .array-field__add-row').click()

      for (const row of [
        page.locator('#field-layout .blocks-field__row').first(),
        page.locator('#field-items .array-field__row').first(),
      ]) {
        const label = row.locator('.collapsible__toggle')
        const moreOptions = row.locator('.array-actions__button')

        expect(
          await label.evaluate(
            (element, action) =>
              Boolean(
                element.compareDocumentPosition(action as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
              ),
            await moreOptions.elementHandle(),
          ),
        ).toBe(true)

        await label.focus()
        let reachedMoreOptions = false
        for (let tab = 0; tab < 4; tab++) {
          await page.keyboard.press('Tab')
          if (await moreOptions.evaluate((element) => document.activeElement === element)) {
            reachedMoreOptions = true
            break
          }
        }
        expect(reachedMoreOptions).toBe(true)
      }
    })

    test(
      'sortable value labels provide a dedicated keyboard drag control',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3810
        await gotoCreatePost({ page, postsURL })
        const select = page.locator('#field-accessibilitySortableSelect')
        const draggableValue = select.locator('.rs__multi-value').first()
        const dragLabel = draggableValue.getByRole('button', {
          name: /drag to reorder.*value one/i,
        })
        const removeButton = draggableValue.locator('.multi-value-remove')

        await expect(draggableValue).toBeVisible()
        await expect(draggableValue).not.toHaveAttribute('role', 'button')
        await expect(draggableValue.locator('button')).toHaveCount(2)
        await expect(dragLabel).toHaveClass(/multi-value-label__drag-button/)
        await expect(dragLabel).toBeVisible()
        await expect(dragLabel).toContainText('Value One')
        await expect(dragLabel.locator('svg')).toHaveCount(0)
        await expect(dragLabel).toHaveAccessibleName(/1 of 2/i)
        await removeButton.focus()
        await expect(removeButton).toBeFocused()

        const labelsBefore = await select.locator('.multi-value-label').allTextContents()
        await dragLabel.focus()
        await expect
          .poll(() => draggableValue.evaluate((element) => getComputedStyle(element).outlineStyle))
          .not.toBe('none')
        await page.keyboard.press('Space')
        await expect(page.locator('body')).toHaveClass(/is-dragging/)
        await expect(dragLabel).toBeFocused()
        const dragStatus = page.getByRole('status').filter({ hasText: /draggable item one/i })
        await expect(dragStatus).toContainText(/droppable area one/i)
        await waitForKeyboardDragActivation({ page })
        await expect(dragLabel).toBeFocused()
        await page.keyboard.press('ArrowRight')
        await expect(dragStatus).toContainText(/droppable area two/i)
        await page.keyboard.press('Space')
        await expect(page.locator('body')).not.toHaveClass(/is-dragging/)
        await expect
          .poll(() => select.locator('.multi-value-label').allTextContents())
          .toEqual([labelsBefore[1], labelsBefore[0]])

        const reorderedLabels = select.getByRole('button', { name: /drag to reorder/i })
        const sourceBox = await reorderedLabels.nth(0).boundingBox()
        const targetBox = await select.locator('.rs__multi-value').nth(1).boundingBox()
        expect(sourceBox).not.toBeNull()
        expect(targetBox).not.toBeNull()
        await page.mouse.move(
          sourceBox!.x + sourceBox!.width / 2,
          sourceBox!.y + sourceBox!.height / 2,
        )
        await page.mouse.down()
        await page.mouse.move(
          sourceBox!.x + sourceBox!.width + 8,
          sourceBox!.y + sourceBox!.height / 2,
          {
            steps: 5,
          },
        )
        await page.mouse.move(
          targetBox!.x + targetBox!.width / 2,
          targetBox!.y + targetBox!.height / 2,
          {
            steps: 10,
          },
        )
        await page.mouse.up()
        await expect
          .poll(() => select.locator('.multi-value-label').allTextContents())
          .toEqual(labelsBefore)
      },
    )

    test(
      'disabled select indicators cannot receive focus',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3813
        await gotoCreatePost({ page, postsURL })
        const indicator = page.locator('#field-accessibilityDisabledSelect .dropdown-indicator')

        await expect(indicator).toBeVisible()
        expect(
          await indicator.evaluate((element) => {
            ;(element as HTMLElement).focus()
            return document.activeElement === element
          }),
        ).toBe(false)
      },
    )

    test('should move focus into row menus opened by assistive-technology click activation', async () => {
      // PYLD-3747: screen readers can dispatch click without a preceding Enter/Space keydown.
      await addTextBlock({ page, postsURL })
      await page.locator('#field-items .array-field__add-row').click()

      for (const trigger of [
        page.locator('#field-layout .array-actions__button').first(),
        page.locator('#field-items .array-actions__button').first(),
      ]) {
        await trigger.focus()
        await trigger.dispatchEvent('click', { detail: 0 })
        const menu = page.locator('.popup__content').last()

        await expect(menu.locator(':focus')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(trigger).toBeFocused()
      }
    })
  })

  test.describe('2.4.6 Headings and Labels (AA)', () => {
    test('should expose the active global Edit tab as a current link on Edit and API pages', async () => {
      // pyld-3619
      await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/globals/menu', serverURL }))
      const edit = page.locator('.doc-tab').filter({ hasText: /^Edit$/ })

      await expect(edit).toHaveRole('link')
      await expect(edit).toHaveAccessibleName('Edit')
      await expect(edit).toHaveAttribute('aria-current', 'page')
      await waitForFormReady(page)
      const text = page.getByRole('textbox', { name: 'Global Text', exact: true })
      const savedValue = await text.inputValue()
      const unsavedValue = `${savedValue} unsaved edit`

      await text.fill(unsavedValue)
      await edit.focus()
      await edit.press('Enter')
      await expect(text).toHaveValue(unsavedValue)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.getByRole('link', { name: 'API', exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Leave without saving' })).toBeVisible()
      await page.getByRole('button', { name: 'Stay on this page', exact: true }).click()
      await expect(text).toHaveValue(unsavedValue)
      await page.getByRole('link', { name: 'API', exact: true }).click()
      await page.getByRole('button', { name: 'Leave anyway', exact: true }).click()
      await expect(edit).toHaveRole('link')
      await expect(edit).not.toHaveAttribute('aria-current', 'page')
      await edit.click()
      await expect(edit).toHaveAttribute('aria-current', 'page')
    })

    test('should identify the account controls by their purpose without unrelated label text', async () => {
      // PYLD-3614
      await page.goto(formatAdminURL({ adminRoute: '/admin', serverURL }))
      await openNavigationForUserMenu({ page })
      const trigger = page.locator('.user-menu__trigger')

      await trigger.focus()
      await expect(trigger).toBeFocused()
      await expect.soft(trigger).toHaveAccessibleName('Account: dev@payloadcms.com')
      await trigger.press('Enter')
      const profile = page.locator('.user-menu__profile')

      await expect(profile).toBeVisible()
      await expect.soft(profile).toHaveAccessibleName(/account|profile/i)
      await expect.soft(profile).not.toHaveAccessibleName(/\byas\b/i)
      await expect(profile).toHaveAttribute(
        'href',
        formatAdminURL({ adminRoute: '/admin', path: '/account' }),
      )
      await profile.press('Enter')
      await expect(page).toHaveURL(
        formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL }),
      )
    })

    test('should identify the global API results editor as read-only before typing', async () => {
      // PYLD-3620
      await openGlobalAPI({ page, serverURL })
      const results = page.locator('.query-inspector__results')
      const editor = results.getByRole('textbox')

      await expect(results.locator('.monaco-editor')).toBeVisible()
      await expect(editor).toBeAttached()
      await editor.focus()
      await expect(editor).toBeFocused()
      await expect(editor).toHaveAccessibleName('API response, read only')
      await expect(editor).toHaveJSProperty('readOnly', true)
      await expect(editor).not.toBeEditable()
    })

    test('should describe the dashboard add action as adding a widget', async () => {
      // PYLD-3594
      await openDashboardEditor({ page, serverURL })
      const add = page
        .locator('.dashboard-breadcrumb-dropdown__actions')
        .getByRole('button', { name: /add/i })

      await expect(add).toBeVisible()
      await expect(add).toHaveAccessibleName(/add.*widget/i)
    })

    test('should identify the folder search clear action explicitly', async () => {
      // PYLD-3583
      const sidebar = await openNavigationFolders({ page, serverURL })
      const search = sidebar.getByRole('textbox')

      await search.fill('Accessibility folder')
      await search.press('Tab')
      const clear = sidebar.locator('.search-input__clear')

      await expect(clear).toBeFocused()
      await expect(clear).toHaveAccessibleName('Clear search')
      await clear.press('Enter')
      await expect(search).toHaveValue('')
      await expect(sidebar.getByRole('tree')).toBeVisible()
    })

    test('should include the visible version count in the table history link name', async () => {
      // PYLD-3707
      test.setTimeout(60000)
      for (const kind of ['collection', 'global'] as const) {
        if (kind === 'collection') {
          await gotoFirstPost({ page, postsURL, serverURL })
        } else {
          await page.goto(
            formatAdminURL({ adminRoute: '/admin', path: '/globals/menu', serverURL }),
          )
        }
        const tab = page.locator('.doc-tab', { hasText: 'Versions' })
        const count = (await tab.innerText()).match(/\d+/)?.[0]

        expect(count).toBeTruthy()
        await expect.soft(tab).toHaveAccessibleName(new RegExp(`Versions.*${count}`, 'i'))
        await expect(tab).toHaveAttribute('aria-label', `Versions, ${count} total`)
      }
    })

    test('should distinguish new-folder actions by their destination column', async () => {
      // PYLD-3584
      // No criterion was supplied in the report; 2.4.6 is the best-fit classification.
      const modal = await openFolderCreationLocation({ page, serverURL })

      await modal
        .locator('.hierarchy-column-item')
        .filter({ hasText: /^Accessibility folder$/ })
        .getByRole('button', { name: 'Accessibility folder', exact: true })
        .press('Enter')
      const columns = modal.locator('.hierarchy-column')

      await expect(columns).toHaveCount(2)
      await expect
        .soft(columns.nth(0).getByRole('button', { name: /new folder/i }))
        .toHaveAccessibleName(/new folder.*all/i)
      await expect
        .soft(columns.nth(1).getByRole('button', { name: /new folder/i }))
        .toHaveAccessibleName(/new folder.*accessibility folder/i)
    })

    test(
      'should name the API-key confirmation close control without an internal identifier',
      { tag: ['@auth'] },
      async () => {
        // PYLD-3617
        const dialog = await openAPIKeyDialog({ page, serverURL })

        await expect(dialog.locator('.dialog__header-end button')).toHaveAccessibleName('Close')
      },
    )

    test(
      'should name the live-preview unpublish confirmation close control clearly',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3727
        await openLivePreview({ page, postsURL, serverURL })
        await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
        await page.locator('#action-unpublish').click()
        const dialog = page.locator('.dialog').filter({ hasText: /confirm unpublish/i })

        await expect(dialog).toBeVisible()
        await expect(dialog.locator('.dialog__header-end button')).toHaveAccessibleName('Close')
      },
    )

    test(
      'should give each bulk-edit remove control a unique field-specific label',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3768
        const fieldSelect = await openBulkEditFieldSelect({ page, postsURL })
        await selectInput({ multiSelect: false, option: 'Title', page, selectLocator: fieldSelect })
        await selectInput({
          multiSelect: false,
          option: 'Accessibility Select',
          page,
          selectLocator: fieldSelect,
        })
        const removeButtons = fieldSelect.locator('.multi-value-remove')

        await expect(removeButtons.nth(0)).toHaveAccessibleName(/remove.*title/i)
        await expect(removeButtons.nth(1)).toHaveAccessibleName(/remove.*accessibility select/i)
      },
    )

    test('should expose Welcome and the signed-in account as a heading', async () => {
      await page.goto(`${serverURL}/admin`)
      await expect(page.getByRole('heading', { name: /^Welcome, /, level: 1 })).toBeVisible()
    })

    test('should keep the active Versions item readable with its count', async () => {
      // PYLD-3707: retain the count in the active tab's accessible name.
      await openVersionsList({ page, postsURL, serverURL })
      const current = page.locator('.doc-tab--active').filter({ hasText: 'Versions' })
      const count = (await current.innerText()).match(/\d+/)?.[0]

      await expect(current).toHaveRole('link')
      await expect(current).toHaveAttribute('aria-current', 'page')
      await expect(current).toHaveAccessibleName(`Versions, ${count} total`)
    })
  })

  test.describe('2.4.7 Focus Visible (AA)', () => {
    test(
      'should paint keyboard focus on image crop and focal-point controls',
      { tag: ['@media'] },
      async () => {
        // PYLD-3602
        const dialog = await openEditImageDialog({ page, serverURL })
        const controls = dialog.locator(
          '.ReactCrop__crop-selection, .ReactCrop__drag-handle, .edit-upload__focalPoint',
        )

        await expect(controls).toHaveCount(10)
        await page.mouse.move(0, 0)
        for (const control of await controls.all()) {
          await dialog.getByRole('button', { name: /apply changes/i }).focus()
          const unfocusedStyle = await getFocusIndicatorStyle(control)

          await control.focus()
          await page.keyboard.press('Shift+Tab')
          await page.keyboard.press('Tab')
          await expect(control).toBeFocused()
          if (!(await control.getAttribute('class'))?.includes('ReactCrop__drag-handle')) {
            await expectPaintedFocus({ page })
          }
          await expect
            .poll(
              async () => {
                if ((await control.getAttribute('class'))?.includes('ReactCrop__drag-handle')) {
                  return control.evaluate((element) => {
                    const style = getComputedStyle(element, '::after')

                    return (
                      Number.parseFloat(style.width) > 0 &&
                      Number.parseFloat(style.height) > 0 &&
                      style.outlineStyle !== 'none' &&
                      Number.parseFloat(style.outlineWidth) > 0 &&
                      style.outlineColor !== 'transparent' &&
                      !/rgba\([^)]*,\s*0\)$/.test(style.outlineColor)
                    )
                  })
                }

                const focusedStyle = await getFocusIndicatorStyle(control)

                return (
                  hasRenderedFocusIndicator({ focusedStyle, unfocusedStyle }) ||
                  (Number.parseFloat(focusedStyle.borderTopWidth) > 0 &&
                    focusedStyle.borderTopWidth !== unfocusedStyle.borderTopWidth)
                )
              },
              { message: await control.getAttribute('class') },
            )
            .toBe(true)
        }
      },
    )
    test(
      'should reveal the collection card create action and its focus indicator by keyboard',
      { tag: ['@admin-navigation'] },
      async ({ browser: _browser }, testInfo) => {
        await page.goto(`${serverURL}/admin`)
        await page.mouse.move(0, 0)

        const scan = await runAxeScan({ include: ['.collections'], page, testInfo })
        const card = page.locator('.collections__card-list .card').first()
        const createLink = card.locator('.card__actions a')
        const actions = card.locator('.card__actions')
        const unfocusedStyle = await getFocusIndicatorStyle(createLink)

        expect(scan.violations).toHaveLength(0)
        await expect(actions).toHaveCSS('opacity', '0')
        await card.locator('.card__click').focus()
        await page.keyboard.press('Tab')

        await expect(createLink).toBeFocused()
        await expect(actions).toHaveCSS('opacity', '1')
        expect(
          hasRenderedFocusIndicator({
            focusedStyle: await getFocusIndicatorStyle(createLink),
            unfocusedStyle,
          }),
        ).toBe(true)
      },
    )

    test('should paint a keyboard focus indicator on the dashboard Add button', async () => {
      // PYLD-3631
      const header = await openDashboardEditor({ page, serverURL })
      const add = header.getByRole('button', { name: 'Add +: Add Widget', exact: true })
      await header.getByRole('button', { name: 'Save changes', exact: true }).focus()
      const unfocusedStyle = await getFocusIndicatorStyle(add)

      await page.keyboard.press('Shift+Tab')
      await expect(add).toBeFocused()
      await expect
        .poll(async () =>
          hasRenderedFocusIndicator({
            focusedStyle: await getFocusIndicatorStyle(add),
            unfocusedStyle,
          }),
        )
        .toBe(true)
    })

    test(
      'should reveal the insert-paragraph indicator on keyboard focus',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3828
        await gotoCreatePost({ page, postsURL })
        const editor = page.locator('[data-field-path="content"] [contenteditable="true"]')
        const insert = page.locator('[data-field-path="content"] .insert-paragraph-at-end')

        await editor.fill('Insert paragraph keyboard focus')
        await page.mouse.move(0, 0)
        await page.locator('#field-items .array-field__add-row').focus()
        let hasReachedInsert = false
        for (let index = 0; index < 30; index++) {
          await page.keyboard.press('Shift+Tab')
          if (await insert.evaluate((element) => element === document.activeElement)) {
            hasReachedInsert = true
            break
          }
        }
        expect(hasReachedInsert).toBe(true)
        await expect(insert.locator('.insert-paragraph-at-end-inside')).toHaveCSS('opacity', '1')
      },
    )
    test('should not tab to an invisible widget drawer dismissal region', async () => {
      // PYLD-3633
      const { drawer, trigger } = await openWidgetDrawer({ page, serverURL })

      await trigger.press('Enter')
      await expect(drawer).toBeVisible()
      const dismissal = drawer.locator(':scope > .drawer__close')
      const unfocusedStyle = await getFocusIndicatorStyle(dismissal)
      const stopCount = await drawer.locator('button, input, a[href], [tabindex="0"]').count()

      for (let step = 0; step <= stopCount + 1; step++) {
        await page.keyboard.press('Tab')
        if (await dismissal.evaluate((element) => element === document.activeElement)) {
          const focusedStyle = await getFocusIndicatorStyle(dismissal)

          expect.soft(hasRenderedFocusIndicator({ focusedStyle, unfocusedStyle })).toBe(true)
        }
      }
    })

    test(
      'should render a visible focus indicator on date-picker month and year selects',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3738
        const { monthSelect, yearSelect } = await openBlockDatePicker({ page, postsURL })

        for (const select of [monthSelect, yearSelect]) {
          const unfocusedStyle = await getFocusIndicatorStyle(select)
          await select.focus()
          await expect(select).toBeFocused()
          await expect
            .poll(async () =>
              hasRenderedFocusIndicator({
                focusedStyle: await getFocusIndicatorStyle(select),
                unfocusedStyle,
              }),
            )
            .toBe(true)
        }
      },
    )

    for (const theme of ['light', 'dark'] as const) {
      test(`should preserve selected navigation keyboard focus in both contrast modes in ${theme} theme`, async () => {
        await page.context().addCookies([
          { name: 'payload-theme', url: serverURL, value: theme },
          { name: 'payload-high-contrast-mode', url: serverURL, value: 'false' },
        ])
        await gotoPostsList({ page, postsURL })
        await openNav(page)
        await page.getByRole('tab', { name: 'Collections', exact: true }).click()
        const selected = page.locator('.nav__link--selected').first()

        try {
          for (const isEnhanced of [false, true]) {
            await page.locator('html').evaluate((element, enabled) => {
              element.toggleAttribute('data-enhanced-contrast', enabled)
            }, isEnhanced)
            await selected.focus()
            await page.keyboard.press('Shift+Tab')
            await page.keyboard.press('Tab')
            await expect(selected).toBeFocused()
            await expectPaintedFocus({ page })
            await expect(selected).toHaveCSS('outline-style', 'none')
            expect(
              await selected.evaluate((element) => {
                const style = getComputedStyle(element, '::before')

                return (
                  element.matches(':focus-visible') &&
                  style.outlineStyle !== 'none' &&
                  Number.parseFloat(style.outlineWidth) > 0 &&
                  style.outlineColor !== 'transparent' &&
                  !/rgba\([^)]*,\s*0\)$/.test(style.outlineColor)
                )
              }),
            ).toBe(true)
          }
        } finally {
          await page
            .locator('html')
            .evaluate((element) => element.removeAttribute('data-enhanced-contrast'))
        }
      })
    }
  })

  test.describe('2.5.3 Label in Name (A)', () => {
    test('should preserve the Spanish dashboard Add label in its accessible name', async () => {
      // Additional coverage for PYLD-3594.
      const originalCookies = (await page.context().cookies()).filter(
        ({ name }) => name === 'payload-lng',
      )

      try {
        await page.context().addCookies([{ name: 'payload-lng', url: serverURL, value: 'es' }])
        await page.goto(formatAdminURL({ adminRoute: '/admin', serverURL }))
        await page.locator('.dashboard-breadcrumb-dropdown .popup__trigger-wrap button').click()
        await page
          .getByRole('menuitem', { name: 'Editar el Panel de Control', exact: true })
          .click()
        const add = page
          .locator('.dashboard-breadcrumb-dropdown__actions')
          .getByRole('button')
          .first()

        await expect(add).toHaveText('Añadir +')
        await expect(add).toHaveAccessibleName(/Añadir \+.*Agregar Widget/)
      } finally {
        await page.context().clearCookies({ name: 'payload-lng' })
        await page.context().addCookies(originalCookies)
      }
    })
  })

  test.describe('2.5.7 Dragging Movements (AA)', () => {
    test('should preserve native mouse dragging of rich-text callout blocks', async () => {
      const container = await openRichTextContext({ isDrawer: false, page, postsURL })
      const callouts = getCallouts({ container })
      const first = callouts.first()

      await first.scrollIntoViewIfNeeded()
      await first.locator('.collapsible__drag').hover()
      const handleBox = (await first.locator('.collapsible__drag').boundingBox())!
      const targetBox = (await callouts.nth(1).boundingBox())!

      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(targetBox.x + 40, targetBox.y + targetBox.height - 2, { steps: 10 })
      await page.mouse.move(targetBox.x + 40, targetBox.y + targetBox.height - 2)
      await page.mouse.up()
      await expect(callouts.first().locator('input[value$="callout"]')).toHaveValue(
        'Second callout',
      )
    })

    test('should preserve native mouse dragging of rich-text paragraphs', async () => {
      await gotoCreatePost({ page, postsURL })
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const editor = richText.getByRole('textbox', { name: 'Content', exact: true })

      await editor.fill('First mouse paragraph')
      await editor.press('End')
      await editor.press('Enter')
      await page.keyboard.type('Second mouse paragraph')
      await editor.press('Enter')
      await page.keyboard.type('Third mouse paragraph')
      await editor.locator('p').first().hover()
      const handle = richText.getByRole('button', { name: 'Drag to move', exact: true })
      const target = editor.locator('p').nth(1)

      const handleBox = (await handle.boundingBox())!
      const targetBox = (await target.boundingBox())!

      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(targetBox.x + 40, targetBox.y + targetBox.height - 2, { steps: 10 })
      await page.mouse.move(targetBox.x + 40, targetBox.y + targetBox.height - 2)
      await page.mouse.up()
      await expect(editor.locator('p').first()).toHaveText('Second mouse paragraph')
      await expect(editor.locator('p').nth(1)).toHaveText('First mouse paragraph')
      await expect(page.getByRole('menuitem', { name: 'Move Down', exact: true })).toBeHidden()
    })

    test('should reorder versioned rich-text paragraphs and horizontal rules using only clicks', async () => {
      // PYLD-3716
      await gotoCreatePost({ page, postsURL })
      await page.locator('#field-title').fill('Drag alternative regression')
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const editor = richText.getByRole('textbox', { name: 'Content', exact: true })

      await editor.fill('First drag paragraph')
      await editor.press('End')
      await richText.locator('.toolbar-popup__dropdown-add').click()
      await page.locator('.toolbar-popup__dropdown-item[data-item-key="horizontalRule"]').click()
      const paragraph = editor.locator('p').filter({ hasText: /^First drag paragraph$/ })

      await expect(paragraph).toHaveCount(1)
      await expect(editor.locator('hr')).toHaveCount(1)
      await expect(editor.locator(':scope > *').first()).toHaveText('First drag paragraph')
      await paragraph.hover()
      await richText.getByRole('button', { name: 'Drag to move', exact: true }).click()
      const moveDown = richText
        .getByRole('button', { name: /move down/i })
        .or(page.getByRole('menuitem', { name: /move down/i }))

      await expect(
        moveDown,
        'A click-only move action must be available for ordinary rich-text content',
      ).toBeVisible()
      await moveDown.click()
      await expect(
        editor.locator(':scope > :not([data-lexical-decorator-boundary])').first(),
      ).toHaveJSProperty('tagName', 'HR')
      await expect(paragraph).toHaveText('First drag paragraph')
      await paragraph.hover()
      await richText.getByRole('button', { name: 'Drag to move', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Move Up', exact: true }).click()
      await expect(
        editor.locator(':scope > :not([data-lexical-decorator-boundary])').first(),
      ).toHaveText('First drag paragraph')
      await expect(paragraph).toHaveText('First drag paragraph')
      const handle = richText.getByRole('button', { name: 'Drag to move', exact: true })

      await expect(handle).toHaveAccessibleDescription('')
      await expect(editor).toHaveAccessibleDescription(/Move Up: Alt \+ Shift \+ ↑/)
      await handle.focus()
      await handle.press('Space')
      await expect(page.getByRole('menuitem', { name: 'Move Up', exact: true })).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(page.getByRole('menuitem', { name: 'Move Down', exact: true })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(handle).toBeFocused()
    })

    test('should expose rich-text movement actions after tapping ordinary content', async ({
      browser,
    }) => {
      // Additional coverage for PYLD-3716
      const context = await browser.newContext({
        hasTouch: true,
        storageState: await page.context().storageState(),
        viewport: { height: 720, width: 1280 },
      })
      const touchPage = await context.newPage()

      try {
        await gotoCreatePost({ page: touchPage, postsURL })
        const richText = touchPage.locator('.rich-text-lexical[data-field-path="content"]')
        const editor = richText.getByRole('textbox', { name: 'Content', exact: true })

        await editor.fill('First touch paragraph')
        await editor.press('End')
        await editor.press('Enter')
        await touchPage.keyboard.type('Second touch paragraph')
        await editor.locator('p').first().tap()
        await richText.getByRole('button', { name: 'Drag to move', exact: true }).tap()
        await touchPage.getByRole('menuitem', { name: 'Move Down', exact: true }).tap()
        await expect(editor.locator('p').first()).toHaveText('Second touch paragraph')
        await expect(editor.locator('p').nth(1)).toHaveText('First touch paragraph')
      } finally {
        await context.close()
      }
    })
  })

  test.describe('2.5.8 Target Size (Minimum) (AA)', () => {
    test(
      'selected-value remove controls only dim their icon on hover',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3811.
        await gotoCreatePost({ page, postsURL })
        const removeButton = page
          .locator('#field-accessibilitySortableSelect .multi-value-remove')
          .first()
        const removeIcon = removeButton.locator('.multi-value-remove__icon')
        const defaultIconOpacity = Number.parseFloat(await removeIcon.evaluate(getComputedOpacity))

        await removeButton.hover()

        await expect
          .poll(async () => Number.parseFloat(await removeIcon.evaluate(getComputedOpacity)))
          .toBeLessThan(defaultIconOpacity)
        expect(await removeButton.evaluate(getComputedBackgroundColor)).toBe('rgba(0, 0, 0, 0)')
        expect(await removeButton.evaluate(getPseudoBackgroundColor)).toBe('rgba(0, 0, 0, 0)')
      },
    )

    test(
      'selected-value controls provide invisible 24px targets without enlarging the chip',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3811
        // Additional coverage for PYLD-3810.
        await gotoCreatePost({ page, postsURL })
        const select = page.locator('#field-accessibilitySortableSelect')
        const chip = select.locator('.rs__multi-value').first()
        const controls = [
          chip.locator('.multi-value-label__drag-button'),
          chip.locator('.multi-value-remove'),
        ]

        for (const control of controls) {
          await expect(control).toBeVisible()
          const [chipBox, controlBox] = await Promise.all([
            chip.boundingBox(),
            control.boundingBox(),
          ])

          expect(chipBox).not.toBeNull()
          expect(controlBox).not.toBeNull()
          expect(controlBox!.width).toBeGreaterThanOrEqual(24)
          expect(controlBox!.height).toBeGreaterThanOrEqual(24)
          expect(chipBox!.height).toBe(20)
        }

        expect(
          await chip
            .locator('.multi-value-remove')
            .evaluate((element) => Number.parseFloat(getComputedStyle(element, '::before').height)),
        ).toBe(24)
        expect(
          await chip
            .locator('.multi-value-remove')
            .evaluate((element) => Number.parseFloat(getComputedStyle(element, '::before').width)),
        ).toBe(24)

        const targetRects = await select
          .locator('.multi-value-label__drag-button, .multi-value-remove')
          .evaluateAll((elements) =>
            elements.map((element) => {
              const { bottom, left, right, top } = element.getBoundingClientRect()
              return { bottom, left, right, top }
            }),
          )

        for (const [index, rect] of targetRects.entries()) {
          for (const otherRect of targetRects.slice(index + 1)) {
            const overlaps =
              rect.left < otherRect.right &&
              rect.right > otherRect.left &&
              rect.top < otherRect.bottom &&
              rect.bottom > otherRect.top
            expect(overlaps).toBe(false)
          }
        }
      },
    )
  })

  test.describe('3.2.1 On Focus (A)', () => {
    test('should retain keyboard focus on Global API toolbar controls without activating them', async () => {
      // PYLD-3621
      await openGlobalAPI({ page, serverURL })
      const apiURL = page.getByRole('textbox', { name: 'API URL', exact: true })
      const initialURL = page.url()
      const initialPageCount = page.context().pages().length

      await apiURL.focus()
      for (const control of [
        page.getByRole('link', { name: 'Open in new window', exact: true }),
        page.getByRole('button', { name: 'toggle fullscreen', exact: true }),
      ]) {
        await page.keyboard.press('Tab')
        await expect(control).toBeFocused()
        // Observe delayed editor focus effects without retrying away a transient focus loss.
        const retainedFocus = await control.evaluate(async (element) => {
          let hasLostFocus = document.activeElement !== element
          const onFocus = () => {
            hasLostFocus ||= document.activeElement !== element
          }

          document.addEventListener('focusin', onFocus)
          await new Promise((resolve) => setTimeout(resolve, 500))
          document.removeEventListener('focusin', onFocus)
          return !hasLostFocus && document.activeElement === element
        })

        expect(retainedFocus).toBe(true)
        await expect(page.locator('.query-inspector')).not.toHaveClass(
          /query-inspector--fullscreen/,
        )
        expect(page.url()).toBe(initialURL)
        expect(page.context().pages()).toHaveLength(initialPageCount)
      }
    })
  })

  test.describe('3.2.2 On Input (A)', () => {
    for (const toolbar of ['fixed', 'inline'] as const) {
      test(`should preserve a partial text selection and ${toolbar} toolbar focus when toggling formatting`, async () => {
        // Additional coverage for PYLD-3672.
        await gotoCreatePost({ page, postsURL })
        await page.locator('.rich-text-lexical').first().scrollIntoViewIfNeeded()
        const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
        const editor = richText.locator('[contenteditable="true"]')
        const toolbarSelector = toolbar === 'fixed' ? '.fixed-toolbar' : '.inline-toolbar-popup'
        const bold = richText.locator(`${toolbarSelector} .toolbar-popup__button-bold`).first()

        await editor.fill('Partial selection formatting')
        await editor.press('End')
        for (let index = 0; index < 11; index++) {
          await page.keyboard.press('ArrowLeft')
        }
        for (let index = 0; index < 9; index++) {
          await page.keyboard.press('Shift+ArrowLeft')
        }
        await expect
          .poll(() => page.evaluate(() => window.getSelection()?.toString()))
          .toBe('selection')
        await expect(bold).toBeVisible()
        await bold.focus()
        await bold.press('Enter')

        await expect(editor.locator('strong')).toHaveText('selection')
        await expect(bold).toHaveAttribute('aria-pressed', 'true')
        await expect(bold).toBeFocused()
        await expect
          .poll(() => page.evaluate(() => window.getSelection()?.toString()))
          .toBe('selection')
        await bold.press('Space')

        await expect(editor.locator('strong')).toHaveCount(0)
        await expect(bold).toHaveAttribute('aria-pressed', 'false')
        await expect(bold).toBeFocused()
        await expect
          .poll(() => page.evaluate(() => window.getSelection()?.toString()))
          .toBe('selection')
        await expect(editor).toHaveText('Partial selection formatting')
      })
    }

    for (const key of ['Enter', 'Space']) {
      test(`should return focus to the editor when keyboard outdent disables its control with ${key}`, async () => {
        await gotoCreatePost({ page, postsURL })
        const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
        const editor = richText.locator('[contenteditable="true"]')
        const increase = richText.locator('.fixed-toolbar .toolbar-popup__button-indentIncrease')
        const decrease = richText.locator('.fixed-toolbar .toolbar-popup__button-indentDecrease')

        await editor.fill('Keyboard indentation regression')
        await editor.press('End')
        await increase.focus()
        await increase.press(key)
        await expect(decrease).toBeEnabled()
        await decrease.focus()
        await decrease.press(key)

        await expect(decrease).toBeDisabled()
        await expect(editor).toBeFocused()
        await page.keyboard.type(' insertion')

        await expect(editor).toHaveText('Keyboard indentation regression insertion')
      })
    }

    test('should retain keyboard focus on a rich-text format button when its state changes', async () => {
      // PYLD-3672
      await gotoCreatePost({ page, postsURL })
      await page.locator('.rich-text-lexical').first().scrollIntoViewIfNeeded()
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const editor = richText.locator('[contenteditable="true"]')
      const bold = richText.locator('.toolbar-popup__button-bold').first()

      await editor.fill('Keyboard formatting regression')
      await editor.selectText()
      await expect(bold).toHaveAttribute('aria-pressed', 'false')
      await bold.focus()
      await bold.press('Enter')

      await expect(bold).toHaveAttribute('aria-pressed', 'true')
      await expect(bold).toBeFocused()
      await expect(editor.locator('strong')).toHaveText('Keyboard formatting regression')

      await bold.press('Space')

      await expect(bold).toHaveAttribute('aria-pressed', 'false')
      await expect(bold).toBeFocused()
      await expect(editor.locator('strong')).toHaveCount(0)
    })

    test('should toggle formatting from the keyboard before entering the rich-text editor', async () => {
      // Additional coverage for PYLD-3672.
      await gotoCreatePost({ page, postsURL })
      await page.locator('.rich-text-lexical').first().scrollIntoViewIfNeeded()
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const bold = richText.locator('.toolbar-popup__button-bold').first()

      await expect(bold).toHaveAttribute('aria-pressed', 'false')
      await bold.focus()
      await bold.press('Enter')

      await expect(bold).toHaveAttribute('aria-pressed', 'true')
      await expect(bold).toBeFocused()
      await bold.press('Space')

      await expect(bold).toHaveAttribute('aria-pressed', 'false')
      await expect(bold).toBeFocused()
    })

    test('should retain insertion formatting after keyboard activation at an existing caret', async () => {
      // Additional coverage for PYLD-3672.
      await gotoCreatePost({ page, postsURL })
      await page.locator('.rich-text-lexical').first().scrollIntoViewIfNeeded()
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const editor = richText.locator('[contenteditable="true"]')
      const bold = richText.locator('.toolbar-popup__button-bold').first()

      await editor.fill('Existing text ')
      await editor.press('End')
      await bold.focus()
      await bold.press('Enter')

      await expect(bold).toHaveAttribute('aria-pressed', 'true')
      await expect(bold).toBeFocused()
      await editor.focus()
      await page.keyboard.type('Bold insertion')

      await expect(editor.locator('strong')).toHaveText('Bold insertion')
      await expect(editor).toHaveText('Existing text Bold insertion')
    })

    test('should return focus to the rich-text editor after pointer formatting', async () => {
      // Additional coverage for PYLD-3672.
      await gotoCreatePost({ page, postsURL })
      await page.locator('.rich-text-lexical').first().scrollIntoViewIfNeeded()
      const richText = page.locator('.rich-text-lexical[data-field-path="content"]')
      const editor = richText.locator('[contenteditable="true"]')
      const bold = richText.locator('.toolbar-popup__button-bold').first()

      await editor.fill('Pointer formatting regression')
      await editor.selectText()
      await bold.click()

      await expect(bold).toHaveAttribute('aria-pressed', 'true')
      await expect(editor).toBeFocused()
      await expect(editor.locator('strong')).toHaveText('Pointer formatting regression')
    })

    test(
      'should describe automatic search before input in rich text add panels',
      { tag: ['@document-editing', '@relationships', '@media'] },
      async () => {
        // PYLD-3663
        for (const openDrawer of [openRichTextUploadDrawer, openRichTextRelationshipDrawer]) {
          const drawer = await openDrawer({ page, postsURL })
          const search = drawer.locator('#search-filter-input')

          await search.focus()
          await expect(search).toHaveAccessibleDescription(/automatically as you type/i)
          await search.fill('no-matching-accessibility-result')
          await expect(drawer.locator('.collection-list__search-status')).toHaveText(
            'Results found for “no-matching-accessibility-result”: 0.',
          )
          await expect(drawer.locator('.no-results__title')).toHaveText('No Results.')
        }
      },
    )

    test(
      'should retain focus during automatic search',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3773.
        for (const isColumnSearch of [false, true]) {
          await page.goto(`${postsURL.list}?search=`)
          if (isColumnSearch) {
            await page.locator('.columns-button__button').click()
          }
          const search = isColumnSearch
            ? page
                .getByRole('dialog', { name: /columns/i })
                .getByRole('textbox', { name: /search columns/i })
            : page.locator('#search-filter-input')

          await expect(search).toHaveAccessibleDescription(/automatically as you type/i)
          await search.fill('no-matching-accessibility-result')
          if (isColumnSearch) {
            await expect(
              page.getByText('No matches found for this search', { exact: true }),
            ).toBeVisible()
          } else {
            await expect(page.locator('tbody tr')).toHaveCount(0)
            await expect(page.locator('.no-results__title')).toHaveText('No Results.')
          }
          await expect(search).toBeFocused()
        }
      },
    )

    test('should describe automatic search before input and retain focus', async () => {
      // PYLD-3773: describe automatic search before input in both the list and Columns.
      // Actual table-result speech is covered in screen-reader.spec.ts; confirm the Columns hint manually with NVDA.
      for (const isColumnSearch of [false, true]) {
        await page.goto(`${postsURL.list}?search=`)
        if (isColumnSearch) {
          await page.locator('.columns-button__button').click()
        }
        const search = isColumnSearch
          ? page
              .getByRole('dialog', { name: /columns/i })
              .getByRole('textbox', { name: /search columns/i })
          : page.locator('#search-filter-input')

        await expect(search).toHaveAccessibleDescription(/automatically as you type/i)
        await search.fill('no-matching-accessibility-result')
        if (isColumnSearch) {
          await expect(
            page.getByText('No matches found for this search', { exact: true }),
          ).toBeVisible()
        } else {
          await expect(page.locator('tbody tr')).toHaveCount(0)
          await expect(page.locator('.no-results__title')).toHaveText('No Results.')
        }
        await expect(search).toBeFocused()
      }
    })
  })

  test.describe('3.3.1 Error Identification (A)', () => {
    test(
      'should request password recovery using the keyboard and return to login',
      { tag: ['@a11y-workflow', '@auth', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        const response = await workflowPage.request.get(`${serverURL}/api/users/me`)
        await expect(response).toBeOK()
        const { user } = await response.json()
        await prepareSignInPage({ page: workflowPage, serverURL })
        const forgot = workflowPage.getByRole('link', { name: /forgot password/i })
        await tabToWorkflowControl({ control: forgot, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage.locator('.forgot-password__form')).toHaveAttribute(
          'data-form-ready',
          'true',
        )
        const email = workflowPage.getByRole('textbox', { name: 'Email', exact: true })
        await expect(email).toHaveAttribute('autocomplete', 'email')
        const submit = workflowPage.getByRole('button', { name: 'Submit', exact: true })
        await tabToWorkflowControl({ control: email, page: workflowPage })
        await workflowPage.keyboard.type(user.email)
        await expect(email).toHaveValue(user.email)
        await tabToWorkflowControl({ control: submit, page: workflowPage })
        const sent = workflowPage.waitForResponse(
          (res) =>
            res.request().method() === 'POST' && res.url().endsWith('/api/users/forgot-password'),
        )
        await workflowPage.keyboard.press('Enter')
        expect((await sent).status(), 'Password recovery should accept the entered email').toBe(200)
        await expect(
          workflowPage.getByRole('heading', { name: 'Email Sent', exact: true }),
        ).toBeVisible()
        const back = workflowPage.getByRole('link', { name: /back to login/i })
        await tabToWorkflowControl({ control: back, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage.getByRole('button', { name: 'Login', exact: true })).toBeVisible()
      },
    )

    test(
      'should expose password mismatch errors and allow keyboard correction',
      { tag: ['@a11y-workflow', '@auth', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        const me = await workflowPage.request.get(`${serverURL}/api/users/me`)
        await expect(me).toBeOK()
        const { user } = await me.json()
        // The existing test-only Local API endpoint generates a real token without sending email.
        const response = await workflowPage.request.post(`${serverURL}/api/local-api`, {
          data: {
            args: { collection: 'users', data: { email: user.email }, disableEmail: true },
            operation: 'forgotPassword',
          },
        })
        await expect(response).toBeOK()
        const token: string = await response.json()
        expect(typeof token).toBe('string')
        expect(token.length).toBeGreaterThan(0)
        await workflowPage.context().clearCookies()
        await disableWorkflowAutoLogin({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin/reset/${token}`)
        await expect(workflowPage.locator('.reset-password__form')).toHaveAttribute(
          'data-form-ready',
          'true',
        )
        const password = workflowPage.getByLabel('New Password', { exact: true })
        const confirmation = workflowPage.getByLabel('Confirm Password', { exact: true })
        const reset = workflowPage.getByRole('button', { name: 'Reset Password', exact: true })
        const value = `Workflow-${randomUUID()}`
        await expect(password).toHaveAttribute('type', 'password')
        await expect(confirmation).toHaveAttribute('type', 'password')
        await tabToWorkflowControl({ control: password, page: workflowPage })
        await workflowPage.keyboard.type(value)
        await tabToWorkflowControl({ control: confirmation, page: workflowPage })
        await workflowPage.keyboard.type('does-not-match')
        await tabToWorkflowControl({ control: reset, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        const error = workflowPage
          .locator('.field-type')
          .filter({ has: confirmation })
          .getByRole('tooltip')
        await expect(error).toContainText(/match/i)
        await expect(confirmation).toHaveAttribute('aria-invalid', 'true')
        await expect(confirmation).toHaveAccessibleDescription(/match/i)
        await tabToWorkflowControl({ control: confirmation, page: workflowPage })
        await workflowPage.keyboard.press('ControlOrMeta+A')
        await workflowPage.keyboard.type(value)
        await tabToWorkflowControl({ control: reset, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage.locator('.dashboard')).toBeVisible()
        const authenticated = await workflowPage.request.get(`${serverURL}/api/users/me`)
        await expect(authenticated).toBeOK()
        expect((await authenticated.json()).user.id).toBe(user.id)
        await expect(
          await workflowPage.request.post(`${serverURL}/api/users/login`, {
            data: { email: user.email, password: value },
          }),
        ).toBeOK()
      },
    )

    test(
      'should explain an invalid password reset token and allow keyboard return to login',
      { tag: ['@a11y-workflow', '@auth', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareSignInPage({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin/reset/invalid-workflow-token`)
        await expect(workflowPage.locator('.reset-password__form')).toHaveAttribute(
          'data-form-ready',
          'true',
        )
        const password = workflowPage.getByLabel('New Password', { exact: true })
        const confirmation = workflowPage.getByLabel('Confirm Password', { exact: true })
        const value = `Workflow-${randomUUID()}`
        await tabToWorkflowControl({ control: password, page: workflowPage })
        await workflowPage.keyboard.type(value)
        await tabToWorkflowControl({ control: confirmation, page: workflowPage })
        await workflowPage.keyboard.type(value)
        const reset = workflowPage.getByRole('button', { name: 'Reset Password', exact: true })
        await tabToWorkflowControl({ control: reset, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        const notifications = workflowPage.getByRole('region', { name: /notifications/i })
        await expect(notifications).toContainText(/token.*invalid|token.*expired/i)
        await expectToastLiveRegion({ page: workflowPage, region: notifications })
        await expect(password).toHaveValue(value)
        const back = workflowPage.getByRole('link', { name: /back to login/i })
        await tabToWorkflowControl({ control: back, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        await expect(workflowPage.getByRole('button', { name: 'Login', exact: true })).toBeVisible()
      },
    )

    test(
      'should preserve a failed image upload and allow a keyboard retry',
      { tag: ['@a11y-workflow', '@media', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin/collections/media/create`)
        await chooseWorkflowUpload({ page: workflowPage })
        const alt = workflowPage.getByRole('textbox', { name: /^Alt\b/ })
        const value = `Accessibility workflow media retry ${randomUUID()}`
        await tabToWorkflowControl({ control: alt, page: workflowPage })
        await workflowPage.keyboard.press('ControlOrMeta+A')
        await workflowPage.keyboard.type(value)
        const save = workflowPage.getByRole('button', { name: 'Save', exact: true })
        let hasRejected = false
        const endpoint = `${serverURL}/api/media*`
        await workflowPage.route(endpoint, async (route) => {
          if (route.request().method() === 'POST' && !hasRejected) {
            hasRejected = true
            await route.fulfill({
              body: JSON.stringify({ errors: [{ message: 'Image upload failed. Try again.' }] }),
              contentType: 'application/json',
              status: 500,
            })
          } else {
            await route.continue()
          }
        })
        try {
          await tabToWorkflowControl({ control: save, direction: 'Shift+Tab', page: workflowPage })
          await workflowPage.keyboard.press('Enter')
          const notifications = workflowPage.getByRole('region', { name: /notifications/i })
          await expect(notifications).toContainText('Image upload failed. Try again.')
          await expectToastLiveRegion({ page: workflowPage, region: notifications })
          await expect(alt).toHaveValue(value)
          await expect(workflowPage.locator('.file-manager__selected-preview')).toBeVisible()
          const beforeRetry = await workflowPage.request.get(`${serverURL}/api/media`, {
            params: { 'where[alt][equals]': value },
          })
          await expect(beforeRetry).toBeOK()
          expect((await beforeRetry.json()).totalDocs).toBe(0)
          await expect(save).toBeEnabled()
          await tabToWorkflowControl({ control: save, page: workflowPage })
          await workflowPage.keyboard.press('Enter')
          await expect
            .poll(
              async () =>
                (
                  await (
                    await workflowPage.request.get(`${serverURL}/api/media`, {
                      params: { 'where[alt][equals]': value },
                    })
                  ).json()
                ).totalDocs,
            )
            .toBe(1)
          const saved = await workflowPage.request.get(`${serverURL}/api/media`, {
            params: { 'where[alt][equals]': value },
          })
          await expect(saved).toBeOK()
          const {
            docs: [doc],
          } = await saved.json()
          await expect(workflowPage).toHaveURL(`${serverURL}/admin/collections/media/${doc.id}`)
          await workflowPage.reload()
          await expect(alt).toHaveValue(value)
          await expect(
            workflowPage.getByRole('link', { name: doc.filename, exact: true }),
          ).toBeVisible()
          expect(doc.mimeType).toBe('image/png')
        } finally {
          await workflowPage.unroute(endpoint)
          const response = await workflowPage.request.get(`${serverURL}/api/media`, {
            params: { 'where[alt][equals]': value },
          })
          await expect(response).toBeOK()
          for (const doc of (await response.json()).docs) {
            await expect(
              await workflowPage.request.delete(`${serverURL}/api/media/${doc.id}`),
            ).toBeOK()
          }
        }
      },
    )

    test(
      'should recover from a required password error using only the keyboard',
      { tag: ['@a11y-workflow', '@sign-in', '@auth'] },
      async ({ page: signInPage }) => {
        await prepareSignInPage({ page: signInPage, serverURL })
        const email = signInPage.getByRole('textbox', { name: 'Email', exact: true })
        const password = signInPage.getByLabel('Password', { exact: true })
        const submit = signInPage.getByRole('button', { name: 'Login', exact: true })
        const error = signInPage
          .locator('.field-type')
          .filter({ has: password })
          .getByRole('tooltip')

        await tabToSignInControl({ control: email, page: signInPage })
        await signInPage.keyboard.type(devUser.email)
        await tabToSignInControl({ control: submit, page: signInPage })
        await signInPage.keyboard.press('Enter')

        await expect(error).toBeVisible()
        await expect(password).toHaveAttribute('aria-invalid', 'true')
        await expect(password).toHaveAccessibleDescription((await error.innerText()).trim())
        await expect(email).toHaveValue(devUser.email)
        await expect(signInPage).toHaveURL(
          formatAdminURL({ adminRoute: '/admin', path: '/login', serverURL }),
        )

        await waitForFormReady(signInPage)
        await tabToWorkflowControl({
          control: password,
          direction: 'Shift+Tab',
          page: signInPage,
        })
        await signInPage.keyboard.type(devUser.password)
        await expect(error).toBeHidden()
        await tabToSignInControl({ control: submit, page: signInPage })
        await signInPage.keyboard.press('Enter')
        await expect(signInPage).toHaveURL(formatAdminURL({ adminRoute: '/admin', serverURL }))
        await expect(signInPage.locator('.dashboard')).toBeVisible()
      },
    )

    test(
      'should identify rejected credentials and allow keyboard correction',
      { tag: ['@a11y-workflow', '@sign-in', '@auth'] },
      async ({ page: signInPage }) => {
        await prepareSignInPage({ page: signInPage, serverURL })
        const email = signInPage.getByRole('textbox', { name: 'Email', exact: true })
        const password = signInPage.getByLabel('Password', { exact: true })
        const submit = signInPage.getByRole('button', { name: 'Login', exact: true })
        const notifications = signInPage.getByRole('region', { name: 'Notifications alt+T' })

        await tabToSignInControl({ control: email, page: signInPage })
        await signInPage.keyboard.type(devUser.email)
        await signInPage.keyboard.press('Tab')
        await expect(password).toBeFocused()
        await signInPage.keyboard.type('incorrect-accessibility-password')
        await tabToSignInControl({ control: submit, page: signInPage })
        await signInPage.keyboard.press('Enter')

        await expect(
          notifications.getByText('The email or password provided is incorrect.', { exact: true }),
        ).toBeVisible()
        await expectToastLiveRegion({ page: signInPage, region: notifications })
        await expect(email).toHaveValue(devUser.email)
        await expect(signInPage).toHaveURL(
          formatAdminURL({ adminRoute: '/admin', path: '/login', serverURL }),
        )

        await waitForFormReady(signInPage)
        await tabToWorkflowControl({
          control: password,
          direction: 'Shift+Tab',
          page: signInPage,
        })
        await signInPage.keyboard.press('ControlOrMeta+A')
        await signInPage.keyboard.type(devUser.password)
        await tabToSignInControl({ control: submit, page: signInPage })
        await signInPage.keyboard.press('Enter')
        await expect(signInPage).toHaveURL(formatAdminURL({ adminRoute: '/admin', serverURL }))
        await expect(signInPage.locator('.dashboard')).toBeVisible()
      },
    )

    test(
      'should identify invalid fields after a keyboard save without discarding valid input',
      { tag: ['@a11y-workflow', '@validation', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const input = workflowPage
              .getByLabel(/^Title\b/)
              .and(workflowPage.locator('input[name="title"]'))
            const subtitle = workflowPage.getByLabel('Subtitle', { exact: true })
            const retainedValue = `${title} retained input`
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })

            await tabToWorkflowControl({ control: input, page: workflowPage })
            await workflowPage.keyboard.press('ControlOrMeta+A')
            await workflowPage.keyboard.press('Backspace')
            await tabToWorkflowControl({ control: subtitle, page: workflowPage })
            await workflowPage.keyboard.type(retainedValue)
            await tabToWorkflowControl({
              control: publish,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            const error = workflowPage
              .locator('.field-type')
              .filter({ has: input })
              .getByRole('tooltip')

            await expect(error).toBeVisible()
            await expect(error).toContainText(/required/i)
            await expect(input).toHaveAttribute('aria-invalid', 'true')
            await expect(input).toHaveAccessibleDescription((await error.innerText()).trim())
            await expect(subtitle).toHaveValue(retainedValue)
            await expectPersistedWorkflowPost({ id, page: workflowPage, serverURL, title })
            await tabToWorkflowControl({ control: input, page: workflowPage })
            await workflowPage.keyboard.type(title)
            await tabToWorkflowControl({
              control: publish,
              direction: 'Shift+Tab',
              page: workflowPage,
            })
            await workflowPage.keyboard.press('Enter')
            await expectPersistedWorkflowPost({
              id,
              page: workflowPage,
              serverURL,
              subtitle: retainedValue,
              title,
            })
            await workflowPage.reload()
            await expect(subtitle).toHaveValue(retainedValue)
            await expect(input).not.toHaveAttribute('aria-invalid', 'true')
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )
  })

  test.describe('3.3.1 Error Identification (A)', () => {
    test(
      'should preserve edits after a failed save and allow a keyboard retry',
      { tag: ['@a11y-workflow', '@document-editing', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const subtitle = workflowPage.getByLabel('Subtitle', { exact: true })
            const value = `${title} retry input`
            const publish = workflowPage.getByRole('button', { name: /^Publish(?: in English)?$/ })
            const endpoint = `${serverURL}/api/posts/${id}*`
            let rejected = false

            await workflowPage.route(endpoint, async (route) => {
              if (route.request().method() === 'PATCH' && !rejected) {
                rejected = true
                await route.fulfill({
                  body: JSON.stringify({ errors: [{ message: 'Unable to save. Try again.' }] }),
                  contentType: 'application/json',
                  status: 500,
                })
              } else {
                await route.continue()
              }
            })
            try {
              await tabToWorkflowControl({ control: subtitle, page: workflowPage })
              await workflowPage.keyboard.type(value)
              await tabToWorkflowControl({
                control: publish,
                direction: 'Shift+Tab',
                page: workflowPage,
              })
              await workflowPage.keyboard.press('Enter')
              const notifications = workflowPage.getByRole('region', { name: /notifications/i })

              await expect(
                notifications.getByText('Unable to save. Try again.', { exact: true }),
              ).toBeVisible()
              await expectToastLiveRegion({ page: workflowPage, region: notifications })
              await expect(subtitle).toHaveValue(value)
              await expect
                .poll(async () => {
                  const unchanged = await workflowPage.request.get(`${serverURL}/api/posts/${id}`)

                  return (await unchanged.json()).subtitle
                })
                .not.toBe(value)
              await expect(publish).toBeEnabled()
              await tabToWorkflowControl({ control: publish, page: workflowPage })
              await workflowPage.keyboard.press('Enter')
              await expectPersistedWorkflowPost({
                id,
                page: workflowPage,
                serverURL,
                subtitle: value,
                title,
              })
              await workflowPage.reload()
              await expect(subtitle).toHaveValue(value)
            } finally {
              await workflowPage.unroute(endpoint)
            }
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test(
      'should associate the missing-email error with the password recovery field',
      { tag: ['@a11y-workflow', '@auth', '@validation'] },
      async ({ page: workflowPage }) => {
        await prepareSignInPage({ page: workflowPage, serverURL })
        await workflowPage.goto(`${serverURL}/admin/forgot`)
        await expect(workflowPage.locator('.forgot-password__form')).toHaveAttribute(
          'data-form-ready',
          'true',
        )
        const email = workflowPage.getByRole('textbox', { name: 'Email', exact: true })
        await expect(email).toHaveValue('')
        const submit = workflowPage.getByRole('button', { name: 'Submit', exact: true })
        await tabToWorkflowControl({ control: submit, page: workflowPage })
        await workflowPage.keyboard.press('Enter')
        const error = workflowPage
          .locator('.field-type')
          .filter({ has: email })
          .getByRole('tooltip')
        await expect(error).toBeVisible()
        await expect(email).toHaveAttribute('aria-invalid', 'true')
        await expect(email).toHaveAccessibleDescription(/required/i)
        await expect(
          workflowPage.getByRole('heading', { name: 'Email Sent', exact: true }),
        ).toBeHidden()
      },
    )
  })

  test.describe('3.3.2 Labels or Instructions (A)', () => {
    test('should describe the dashboard collection filter as applying only to Recently viewed', async () => {
      await openDashboardEditor({ page, serverURL })
      const widget = page.locator('.widget[data-slug^="activity-"]')
      const edit = widget.getByRole('button', { name: 'Edit Recents and pinned', exact: true })

      await edit.focus()
      await edit.press('Enter')
      const drawer = page.locator('dialog[id^="widget-editor-"]')
      const collections = drawer.getByRole('group', { name: 'Collections', exact: true })

      await expect(collections).toHaveAccessibleDescription('Filter Recently viewed only.')
      await expect(collections.getByText('Filter Recently viewed only.')).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      const checkbox = collections.getByRole('checkbox').first()

      await checkbox.focus()
      await expect(checkbox).toBeFocused()
      await expect(checkbox).toBeChecked()
      await checkbox.press('Space')
      await expect(checkbox).not.toBeChecked()
      await page.keyboard.press('Escape')
    })

    test(
      'should expose required state without naming the asterisk',
      { tag: ['@document-editing', '@media'] },
      async () => {
        // PYLD-3579, PYLD-3779, PYLD-3715
        for (const { name, collection, field, localized } of [
          { name: 'Alt', collection: 'media', field: 'alt', localized: false },
          { name: 'Title', collection: 'posts', field: 'title', localized: true },
        ]) {
          await page.goto(
            formatAdminURL({
              adminRoute: '/admin',
              path: `/collections/${collection}/create`,
              serverURL,
            }),
          )
          const input = page.locator(`#field-${field}`)

          await expect(input).toBeVisible()
          await expect(input).toHaveAccessibleName(new RegExp(name))
          await expect(input).not.toHaveAccessibleName(/\*/)
          await expectRequiredState({ input })
          if (localized) {
            await expect(page.locator(`label[for="field-${field}"]`)).toContainText('English')
          }
        }
      },
    )

    test(
      'should update accessibility states on non-searchable selects',
      { tag: ['@document-editing'] },
      async () => {
        await gotoCreatePost({ page, postsURL })
        const input = page.getByRole('combobox', { name: 'Non-searchable required select' })

        await expect(input).toHaveAttribute('aria-required', 'true')
        await expect(input).toHaveAttribute('aria-invalid', 'true')
        await expect(input).toHaveAccessibleDescription('Choose an option An option is required.')
        await input.focus()
        await expect(input).toHaveAccessibleDescription('Choose an option An option is required.')
        await expect(input.locator('..').locator('input[required]')).toHaveCount(0)
        await page.getByRole('button', { name: 'Clear select requirements' }).click()
        await expect(input).not.toHaveAttribute('aria-required', 'true')
        await expect(input).not.toHaveAttribute('aria-invalid', 'true')
        await expect(input).toHaveAccessibleDescription('Choose an option')
      },
    )

    test('should hide required-field help for optional globals and bulk-edit selections', async () => {
      await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/globals/menu', serverURL }))
      await expect(page.locator('#field-globalText')).toBeVisible()
      await expect(page.locator('.required-fields-info')).toHaveCount(0)
      const fieldSelect = await openBulkEditFieldSelect({ page, postsURL })
      const drawer = page.locator('#edit-posts')

      await selectInput({
        multiSelect: false,
        option: 'Subtitle',
        page,
        selectLocator: fieldSelect,
      })
      await expect(drawer.locator('#field-subtitle')).toBeVisible()
      await expect(drawer.locator('.required-fields-info')).toHaveCount(0)
      await selectInput({ multiSelect: false, option: 'Title', page, selectLocator: fieldSelect })
      await expect(drawer.locator('.required-fields-info')).toBeVisible()
    })

    test(
      'should show required-field help in editable document forms and drawers',
      { tag: ['@document-editing'] },
      async () => {
        const message = 'Fields marked with * are required.'

        await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL }))
        await expect(page.locator('.required-fields-info')).toHaveText(message)
        const accountHelpBounds = await page.locator('.required-fields-info').boundingBox()
        const emailBounds = await page.locator('#field-email').boundingBox()

        expect(accountHelpBounds!.y + accountHelpBounds!.height).toBeLessThanOrEqual(emailBounds!.y)
        await gotoCreatePost({ page, postsURL })
        await expect(page.locator('.document-fields')).toBeVisible()
        await expectRequiredState({ input: page.locator('#field-title') })
        await expect(page.locator('.required-fields-info')).toBeVisible()
        await expect(page.locator('.required-fields-info')).toHaveText(message)
        await expect(page.locator('.required-fields-info button')).toHaveCount(0)
        const helpBounds = await page.locator('.required-fields-info').boundingBox()
        const titleBounds = await page.locator('#field-title').boundingBox()

        expect(helpBounds!.x).toBeCloseTo(titleBounds!.x, 0)
        expect(helpBounds!.y + helpBounds!.height).toBeLessThanOrEqual(titleBounds!.y)
        await page.locator('#relatedPost-add-new button').click()
        const drawer = page.locator('dialog[id^="doc-drawer_posts_"]')

        await expect(drawer).toBeVisible()
        await expect(drawer.locator('.document-fields')).toBeVisible()
        await expect(drawer.locator('.required-fields-info')).toHaveText(message)
        await expect(drawer.locator('.required-fields-info button')).toHaveCount(0)
        await expect(drawer.locator('.required-fields-info')).toBeVisible()
      },
    )
  })

  test.describe('4.1.2 Name, Role, Value (A)', () => {
    test('should preserve block-reordering instructions when saved guidance loads disabled', async () => {
      const viewport = page.viewportSize()!
      const preferenceURL = formatAdminURL({
        apiRoute: '/api',
        path: '/payload-preferences/showHelpTooltips',
        serverURL,
      })
      const releasePreference = Promise.withResolvers<void>()
      const preferenceRequested = Promise.withResolvers<void>()
      const handlePreference = async (route: Route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }
        preferenceRequested.resolve()
        await releasePreference.promise
        await route.fulfill({ json: { value: { showHelpTooltips: false } } })
      }

      await page.route(preferenceURL, handlePreference)
      try {
        await gotoCreatePost({ page, postsURL })
        await preferenceRequested.promise
        const editor = page.locator('[data-field-path="content"] [contenteditable="true"]')

        await expect(editor).toHaveAccessibleDescription(/Press Escape.*Move Up:/)
        releasePreference.resolve()
        await expect(page.locator('.ContentEditable__keyboard-hint')).toBeHidden()
        await expect(editor).toHaveAccessibleDescription(/Press Escape/)
        await expect(editor).toHaveAccessibleDescription(/Move Up: Alt \+ Shift \+ ↑/)
        await page.setViewportSize({ height: viewport.height, width: 600 })
        await expect(editor).toHaveAccessibleDescription(/Press Escape/)
      } finally {
        await page.setViewportSize(viewport)
        releasePreference.resolve()
        await page.unroute(preferenceURL, handlePreference)
      }
    })

    test('should disable guidance while its preference loads or saves', async () => {
      const preferenceURL = formatAdminURL({
        apiRoute: '/api',
        path: '/payload-preferences/showHelpTooltips',
        serverURL,
      })
      const releaseLoad = Promise.withResolvers<void>()
      const releaseSave = Promise.withResolvers<void>()
      const loadRequested = Promise.withResolvers<void>()
      const saveRequested = Promise.withResolvers<void>()
      const handlePreference = async (route: Route) => {
        if (route.request().method() === 'GET') {
          loadRequested.resolve()
          await releaseLoad.promise
          await route.fulfill({ json: { value: { showHelpTooltips: false } } })
        } else if (route.request().method() === 'POST') {
          saveRequested.resolve()
          await releaseSave.promise
          await route.fulfill({ json: {} })
        } else {
          await route.fallback()
        }
      }

      await page.route(preferenceURL, handlePreference)
      try {
        await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL }))
        await loadRequested.promise
        const help = page.getByRole('checkbox', { name: 'Show Guidance Tips', exact: true })

        await expect(help).toBeDisabled()
        releaseLoad.resolve()
        await expect(help).toBeEnabled()
        await expect(help).not.toBeChecked()
        await help.focus()
        await help.press('Space')
        await saveRequested.promise
        await expect(help).toBeDisabled()
        await expect(help).not.toBeChecked()
        releaseSave.resolve()
        await expect(help).toBeEnabled()
        await expect(help).toBeChecked()
        await expect(help).toBeFocused()
      } finally {
        releaseLoad.resolve()
        releaseSave.resolve()
        await page.unroute(preferenceURL, handlePreference)
      }
    })

    test('should re-enable guidance without changing its value when saving fails', async () => {
      const preferenceURL = formatAdminURL({
        apiRoute: '/api',
        path: '/payload-preferences/showHelpTooltips',
        serverURL,
      })
      const handlePreference = async (route: Route) => {
        await route.fulfill({
          json: route.request().method() === 'GET' ? { value: { showHelpTooltips: false } } : {},
          status: route.request().method() === 'GET' ? 200 : 500,
        })
      }

      await page.route(preferenceURL, handlePreference)
      try {
        await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL }))
        const help = page.getByRole('checkbox', { name: 'Show Guidance Tips', exact: true })

        await expect(help).toBeEnabled()
        await expect(help).not.toBeChecked()
        await help.focus()
        const failedSave = page.waitForResponse(
          (response) => response.url() === preferenceURL && response.request().method() === 'POST',
        )

        await help.press('Space')
        expect((await failedSave).status()).toBe(500)
        await expect(help).toBeEnabled()
        await expect(help).not.toBeChecked()
        await expect(help).toBeFocused()
      } finally {
        await page.unroute(preferenceURL, handlePreference)
      }
    })

    for (const phase of ['loading', 'saving'] as const) {
      test(`should reset guidance safely while ${phase}`, async () => {
        const accountURL = formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL })
        const releaseRequest = Promise.withResolvers<void>()
        const requestStarted = Promise.withResolvers<void>()
        let storedValue: { showHelpTooltips: boolean } | null = { showHelpTooltips: true }
        let shouldHoldLoad = true
        const preferenceURL = (url: URL) => url.pathname.startsWith('/api/payload-preferences')
        const handlePreference = async (route: Route) => {
          const method = route.request().method()
          const path = new URL(route.request().url()).pathname

          if (path.endsWith('/showHelpTooltips') && method === 'GET') {
            if (phase === 'loading' && shouldHoldLoad) {
              requestStarted.resolve()
              await releaseRequest.promise
              await route.fulfill({ json: { value: { showHelpTooltips: false } } })
            } else {
              await route.fulfill({ json: { value: storedValue } })
            }
          } else if (path.endsWith('/showHelpTooltips') && method === 'POST') {
            requestStarted.resolve()
            await releaseRequest.promise
            storedValue = route.request().postDataJSON().value
            await route.fulfill({ json: {} })
          } else if (path === '/api/payload-preferences' && method === 'DELETE') {
            shouldHoldLoad = false
            storedValue = null
            await route.fulfill({ json: { message: 'Preferences reset' } })
          } else {
            await route.fallback()
          }
        }

        await page.route(preferenceURL, handlePreference)
        try {
          await page.goto(accountURL)
          const help = page.getByRole('checkbox', { name: 'Show Guidance Tips', exact: true })

          if (phase === 'saving') {
            await expect(help).toBeEnabled()
            await help.focus()
            await help.press('Space')
          }
          await requestStarted.promise
          await expect(help).toBeDisabled()
          await page.getByRole('button', { name: 'Reset Preferences', exact: true }).click()
          const dialog = page.getByRole('dialog', { name: 'Reset Preferences', exact: true })

          await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
          if (phase === 'saving') {
            await expect(dialog.locator('[data-dialog-action="confirm"]')).toBeDisabled()
          }
          if (phase === 'saving') {
            releaseRequest.resolve()
          }
          await expect(dialog).not.toBeVisible()
          releaseRequest.resolve()
          await expect(help).toBeEnabled()
          await expect(help).toBeChecked()
          await page.reload()
          await expect(help).toBeEnabled()
          await expect(help).toBeChecked()
        } finally {
          releaseRequest.resolve()
          await page.unroute(preferenceURL, handlePreference)
        }
      })
    }

    for (const isResetSuccessful of [true, false]) {
      test(`should keep the reset dialog open until reset ${isResetSuccessful ? 'succeeds' : 'fails'}`, async () => {
        const releaseReset = Promise.withResolvers<void>()
        const resetStarted = Promise.withResolvers<void>()
        const resetFinished = Promise.withResolvers<void>()
        let hasResetStarted = false
        let storedValue: { showHelpTooltips: boolean } | null = { showHelpTooltips: false }
        const preferenceURL = (url: URL) => url.pathname.startsWith('/api/payload-preferences')
        const handlePreference = async (route: Route) => {
          const method = route.request().method()
          const path = new URL(route.request().url()).pathname

          if (path.endsWith('/showHelpTooltips') && method === 'GET') {
            await route.fulfill({ json: { value: storedValue } })
          } else if (path === '/api/payload-preferences' && method === 'DELETE') {
            hasResetStarted = true
            resetStarted.resolve()
            await releaseReset.promise
            if (isResetSuccessful) {
              storedValue = null
            }
            await route.fulfill({
              json: { message: isResetSuccessful ? 'Preferences reset' : 'Reset failed' },
              status: isResetSuccessful ? 200 : 500,
            })
            resetFinished.resolve()
          } else {
            await route.fallback()
          }
        }

        await page.route(preferenceURL, handlePreference)
        try {
          await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL }))
          const help = page.getByRole('checkbox', { name: 'Show Guidance Tips', exact: true })

          await expect(help).toBeEnabled()
          await expect(help).not.toBeChecked()
          await page.getByRole('button', { name: 'Reset Preferences', exact: true }).click()
          const dialog = page.getByRole('dialog', { name: 'Reset Preferences', exact: true })

          await page.keyboard.press('Escape')
          await expect(dialog).not.toBeVisible()
          await page.getByRole('button', { name: 'Reset Preferences', exact: true }).click()
          await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
          await resetStarted.promise
          await page.keyboard.press('Escape')
          await expect(dialog).toBeVisible()
          await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
          await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeDisabled()
          releaseReset.resolve()
          await expect(dialog).not.toBeVisible()
          await expect(help).toBeEnabled()
          await expect(help).toBeChecked({ checked: isResetSuccessful })
          await page.reload()
          await expect(help).toBeEnabled()
          await expect(help).toBeChecked({ checked: isResetSuccessful })
        } finally {
          releaseReset.resolve()
          if (hasResetStarted) {
            await resetFinished.promise
          }
          await page.unroute(preferenceURL, handlePreference)
        }
      })
    }

    test('should save the keyboard-operated help setting and hide optional field guidance', async () => {
      test.setTimeout(60000)
      const accountURL = formatAdminURL({ adminRoute: '/admin', path: '/account', serverURL })
      const preferenceURL = formatAdminURL({
        apiRoute: '/api',
        path: '/payload-preferences/showHelpTooltips',
        serverURL,
      })
      const original = await page.request.get(preferenceURL)
      expect(original.ok()).toBe(true)
      const originalPreference = await original.json()
      const hasSavedPreference = originalPreference?.id !== undefined
      const savedValue = originalPreference?.value

      try {
        const setup = await page.request.post(preferenceURL, {
          data: { value: { showHelpTooltips: true } },
        })

        expect(setup.ok()).toBe(true)
        await page.goto(accountURL)
        const settings = page.locator('.payload-settings__accessibility')
        const help = settings.getByRole('checkbox', { name: 'Show Guidance Tips', exact: true })

        await expect(
          settings.getByRole('checkbox', { name: 'Enhanced Contrast Mode', exact: true }),
        ).toBeVisible()
        await expect(help).toBeChecked()
        await help.focus()
        const saved = page.waitForResponse(
          (response) =>
            response.url().includes('/payload-preferences/showHelpTooltips') &&
            response.request().method() === 'POST',
        )

        await help.press('Space')
        expect((await saved).ok()).toBe(true)
        await expect(help).toBeEnabled()
        await expect(help).not.toBeChecked()
        await expect(help).toBeFocused()
        await page.reload()
        await expect(help).not.toBeChecked()
        const serverContext = await page
          .context()
          .browser()!
          .newContext({
            javaScriptEnabled: false,
            storageState: await page.context().storageState(),
          })

        try {
          const serverPage = await serverContext.newPage()

          await serverPage.goto(postsURL.create)
          await expect(serverPage.locator('.document-fields')).toBeVisible()
          await expect(serverPage.locator('.required-fields-info')).toHaveCount(0)
        } finally {
          await serverContext.close()
        }
        await gotoCreatePost({ page, postsURL })
        const editor = page.locator('[data-field-path="content"] [contenteditable="true"]')

        await expect(editor).toBeVisible()
        await expect(page.locator('.required-fields-info')).toHaveCount(0)
        await expect(page.locator('.ContentEditable__keyboard-hint')).toBeHidden()
        await expect(editor).toHaveAccessibleDescription(/Press Escape, then Tab or Shift\+Tab/)
        await expectRequiredState({ input: page.locator('#field-title') })
        await editor.focus()
        await editor.press('Escape')
        await editor.press('Tab')
        await expect(editor).not.toBeFocused()

        await page.goto(accountURL)
        const restored = page.waitForResponse(
          (response) =>
            response.url().includes('/payload-preferences/showHelpTooltips') &&
            response.request().method() === 'POST',
        )

        await help.focus()
        await help.press('Space')
        expect((await restored).ok()).toBe(true)
        const persisted = await page.request.get(preferenceURL)

        expect(persisted.ok()).toBe(true)
        expect((await persisted.json()).value).toEqual({ showHelpTooltips: true })
        await gotoCreatePost({ page, postsURL })
        await expect(page.locator('.required-fields-info')).toBeVisible()
        await editor.focus()
        await expect(
          page.locator('[data-field-path="content"] .ContentEditable__keyboard-hint'),
        ).toBeVisible()
        await expect(editor).toHaveAccessibleDescription(/Press Escape, then Tab or Shift\+Tab/)
      } finally {
        const cleanup = !hasSavedPreference
          ? await page.request.delete(preferenceURL)
          : await page.request.post(preferenceURL, { data: { value: savedValue } })

        expect(cleanup.ok()).toBe(true)
        await page.goto(accountURL)
      }
    })

    test('should name list filter condition controls and support adding and removing conditions by keyboard', async () => {
      // PYLD-3836
      const filters = await openPostsFilter({ page, postsURL })
      const conditions = filters.locator('.condition')
      const add = filters.getByRole('button', { name: 'Add Filter', exact: true })

      await expect(conditions).toHaveCount(1)
      await expect(
        conditions.first().locator('.condition__field').getByRole('combobox'),
      ).toHaveAccessibleName('Field')
      await expect(
        conditions.first().locator('.condition__operator').getByRole('combobox'),
      ).toHaveAccessibleName('Filter')
      await expect(
        conditions.first().locator('button.condition__actions-remove'),
      ).toHaveAccessibleName('Remove filter')
      await expect(add).toBeVisible()
      await add.press('Enter')
      await expect(conditions).toHaveCount(2)

      for (const condition of await conditions.all()) {
        await expect(
          condition.locator('.condition__field').getByRole('combobox'),
        ).toHaveAccessibleName('Field')
        await expect(
          condition.locator('.condition__operator').getByRole('combobox'),
        ).toHaveAccessibleName('Filter')
        await expect(
          condition.getByRole('button', { name: 'Remove filter', exact: true }),
        ).toBeEnabled()
      }

      await conditions
        .last()
        .getByRole('button', { name: 'Remove filter', exact: true })
        .press('Enter')
      await expect(conditions).toHaveCount(1)
      await conditions
        .first()
        .getByRole('button', { name: 'Remove filter', exact: true })
        .press('Enter')
      await expect(filters).toBeHidden()
    })
    test('should distinguish document and publishing option menus in live preview', async () => {
      // pyld-3726
      await openLivePreview({ page, postsURL, serverURL })
      const subtitle = page.locator('#field-subtitle')
      const originalSubtitle = await subtitle.inputValue()

      await subtitle.fill('Preview options regression')
      const documentOptions = page.locator('.doc-controls__popup .popup__trigger-wrap button')
      const publishingOptions = page.locator('#action-save-popup .popup__trigger-wrap button')

      await expect(documentOptions).toHaveAccessibleName('More options: Document')
      await expect(publishingOptions).toHaveAccessibleName('More options: Publish')
      try {
        for (const trigger of [documentOptions, publishingOptions]) {
          await trigger.focus()
          await trigger.press('Enter')
          await expect(trigger).toHaveAttribute('aria-expanded', 'true')
          await page.keyboard.press('Escape')
          await expect(trigger).toBeFocused()
        }
      } finally {
        await subtitle.fill(originalSubtitle)
      }
    })

    test('should name the Title input in the relationship creation panel', async () => {
      // pyld-3652
      const drawer = await openRelationshipCreationDrawer({ page, postsURL })
      const title = drawer.getByRole('textbox', { name: /^Title/ })

      await expect(title).toHaveCount(1)
      await title.fill('Accessible relationship title')
      await expect(title).toHaveValue('Accessible relationship title')
    })

    test('should name the collection query menu when configuring a new widget', async () => {
      // pyld-3643
      await openDashboardEditor({ page, serverURL })
      const widget = await addCollectionQueryWidget({ page })

      await widget.getByRole('button', { name: /^edit /i }).press('Enter')
      const drawer = page.locator('[id^="widget-editor-"]:visible')
      const collection = drawer.getByRole('combobox', { name: /collection/i }).first()

      await expect(collection).toHaveAccessibleName(/collection/i)
      await collection.focus()
      await collection.press('ArrowDown')
      await expect(page.getByRole('option').first()).toBeVisible()
      await collection.press('Escape')
    })
    for (const { field, label } of [
      { field: 'readOnlySettings', label: 'Read Only Settings' },
      { field: 'readOnlySource', label: 'Read Only Source' },
    ]) {
      test(`should expose the native read-only state of the ${field} editor`, async () => {
        await gotoCreatePost({ page, postsURL })
        const wrapper = page.locator(`#field-${field}`)
        const editor = wrapper.getByRole('textbox', { name: label, exact: true })

        await wrapper.scrollIntoViewIfNeeded()
        await editor.focus()
        await expect(editor).toBeFocused()
        await expect(editor).toHaveJSProperty('readOnly', true)
        await expect(editor).not.toBeEditable()
        const content = await wrapper.locator('.view-lines').innerText()

        await editor.press('End')
        await editor.pressSequentially('changed')
        await expect(wrapper.locator('.view-lines')).toHaveText(content, { useInnerText: true })
        for (const key of ['Tab', 'Shift+Tab']) {
          await editor.focus()
          await editor.press(key)
          await expect(wrapper.locator(':focus')).toHaveCount(0)
        }
      })
    }

    test('should name the remove-filter button and remove its condition by keyboard', async () => {
      // PYLD-3756
      test.setTimeout(60000)
      await gotoPostsList({ page, postsURL })
      const filters = page.locator('.where-builder')
      const conditions = filters.locator('.condition')

      try {
        for (const value of ['Example', 'post']) {
          await addListFilter({ fieldLabel: 'Title', operatorLabel: 'contains', page, value })
        }
        await expect(conditions).toHaveCount(2)
        await expect(conditions.first().locator('.condition__value input')).toHaveValue('Example')
        await expect(conditions.last().locator('.condition__value input')).toHaveValue('post')
        await expect(page).toHaveURL(
          (url) =>
            url.searchParams.get('where[or][0][and][0][title][contains]') === 'Example' &&
            url.searchParams.get('where[or][1][and][0][title][contains]') === 'post',
        )
        const remove = conditions.first().locator('.condition__actions-remove')

        await expect(remove).toBeVisible()
        await expect(remove).toBeEnabled()
        await remove.focus()
        await expect(remove).toBeFocused()
        await expect.soft(remove).toHaveAccessibleName(/remove.*filter/i)
        await remove.press('Enter')
        await expect(conditions).toHaveCount(1)
        await expect(filters).toBeVisible()
        await expect(conditions.locator('.condition__value input')).toHaveValue('post')
      } finally {
        for (let count = await conditions.count(); count > 0; count = await conditions.count()) {
          await conditions.first().locator('.condition__actions-remove').click()
          await expect(conditions).toHaveCount(count - 1)
        }
      }
    })

    test('should include the current rich-text mode in the text selector accessible name', async () => {
      // PYLD-3675
      const originalCookies = (await page.context().cookies()).filter(
        ({ name }) => name === 'payload-lng',
      )

      try {
        await page.context().addCookies([{ name: 'payload-lng', url: serverURL, value: 'es' }])
        await gotoCreatePost({ page, postsURL })
        const field = page.locator('[data-field-path="content"]')
        const editor = field.locator('[contenteditable="true"]')
        const fixedSelector = field.locator('.fixed-toolbar .toolbar-popup__dropdown-text')
        const inlineSelector = field.locator('.inline-toolbar-popup .toolbar-popup__dropdown-text')

        await waitForLexicalReady(field)
        await editor.fill('Modo de texto accesible')
        await editor.press('End')
        await fixedSelector.focus()
        await expect(fixedSelector).toContainText('Texto normal')
        await expect(fixedSelector).toHaveAccessibleName('Texto normal, Estilo de texto')
        await fixedSelector.press('Enter')
        await expect(
          page.getByRole('menuitemcheckbox', { name: 'Texto normal', exact: true }),
        ).toBeFocused()
        await page
          .getByRole('menuitemcheckbox', { name: 'Cita en bloque', exact: true })
          .press('Enter')
        await expect(editor.locator('blockquote')).toHaveText('Modo de texto accesible')
        await fixedSelector.focus()
        await expect(fixedSelector).toHaveAccessibleName('Cita en bloque, Estilo de texto')
        await editor.press('ControlOrMeta+a')
        await expect(inlineSelector).toBeVisible()
        await inlineSelector.focus()
        await expect(inlineSelector).toHaveAccessibleName('Cita en bloque, Estilo de texto')
        await inlineSelector.press('Enter')
        await expect(
          page.getByRole('menuitemcheckbox', { name: 'Texto normal', exact: true }),
        ).toBeFocused()
        await page
          .getByRole('menuitemcheckbox', { name: 'Texto normal', exact: true })
          .press('Enter')
        await expect(editor.locator('blockquote')).toHaveCount(0)
        await editor.press('ControlOrMeta+a')
        await expect(inlineSelector).toBeVisible()
        await expect(inlineSelector).toHaveAccessibleName('Texto normal, Estilo de texto')
        await expect(fixedSelector).toHaveAccessibleName('Texto normal, Estilo de texto')
      } finally {
        await page.context().clearCookies({ name: 'payload-lng' })
        await page.context().addCookies(originalCookies)
      }
    })

    test('should link field tabs to their named panels and expose only the selected content', async ({
      browser: _browser,
    }, testInfo) => {
      // PYLD-3827
      await gotoCreatePost({ page, postsURL })
      const field = page.locator('.tabs-field').filter({
        has: page.getByRole('tab', { name: 'Post details', exact: true }),
      })
      const tabs = field.getByRole('tab')

      await expect(field.getByRole('tablist')).toHaveCount(1)
      await expect(tabs).toHaveCount(2)
      for (const [index, name] of ['Post details', 'Post summary'].entries()) {
        const tab = tabs.nth(index)
        const panel = field.getByRole('tabpanel', { name, exact: true })

        await tab.focus()
        await tab.press('Enter')
        await expect(tab).toHaveAttribute('aria-selected', 'true')
        await expect(panel).toBeVisible()
        const panelID = (await panel.getAttribute('id')) ?? ''
        const tabID = (await tab.getAttribute('id')) ?? ''

        expect(panelID).toBeTruthy()
        expect(tabID).toBeTruthy()
        await expect(tab).toHaveAttribute('aria-controls', panelID)
        await expect(panel).toHaveAttribute('aria-labelledby', tabID)
        await expect(field.getByRole('tabpanel')).toHaveCount(1)
        await expect(tabs.nth(1 - index)).toHaveAttribute('aria-selected', 'false')
        await tab.press('Tab')
        await expect(panel).toBeFocused()
        await panel.press('Tab')
        await expect(panel.getByRole('textbox')).toBeFocused()
        const scan = await runAxeScan({ include: ['.tabs-field'], page, testInfo })

        expect(scan.violations.filter(({ tags }) => tags.includes('wcag412'))).toEqual([])
      }
    })

    test('should label navigation tab panels with their selected tabs', async ({
      browser: _browser,
    }, testInfo) => {
      // PYLD-3731
      await page.goto(formatAdminURL({ adminRoute: '/admin', serverURL }))
      await openNavigation({ page })
      const sidebar = page.locator('.nav .sidebar-tabs')
      const tabs = sidebar.getByRole('tab')

      await expect(tabs).toHaveCount(2)
      for (const name of ['Collections', 'Folders']) {
        const tab = sidebar.getByRole('tab', { name, exact: true })
        const panel = sidebar.getByRole('tabpanel', { name, exact: true })

        if (name === 'Collections') {
          await tab.focus()
          await tab.press('Enter')
        } else {
          await sidebar.getByRole('tab', { name: 'Collections', exact: true }).focus()
          await page.keyboard.press('ArrowRight')
          await expect(tab).toBeFocused()
        }
        await expect(tab).toHaveAttribute('aria-selected', 'true')
        await expect(panel).toBeVisible()
        const tabID = (await tab.getAttribute('id')) ?? ''
        const panelID = (await panel.getAttribute('id')) ?? ''

        expect(tabID).toBeTruthy()
        expect(panelID).toBeTruthy()
        await expect(panel).toHaveAttribute('aria-labelledby', tabID)
        await expect(tab).toHaveAttribute('aria-controls', panelID)
        await expect(sidebar.getByRole('tabpanel')).toHaveCount(1)
        await tab.press('Tab')
        await expect(panel).not.toBeFocused()
        await expect
          .poll(() => panel.evaluate((element) => element.contains(document.activeElement)))
          .toBe(true)
        if (name === 'Folders') {
          await expect(panel.getByRole('tree')).toBeVisible()
        }
        const scan = await runAxeScan({
          defaultExcludes: false,
          include: ['.sidebar-tabs'],
          page,
          testInfo,
        })

        expect(scan.violations.filter(({ tags }) => tags.includes('wcag412'))).toEqual([])
      }
      await sidebar.getByRole('tab', { name: 'Folders', exact: true }).focus()
      await page.keyboard.press('ArrowLeft')
      await expect(
        sidebar.getByRole('tabpanel', { name: 'Collections', exact: true }),
      ).toBeVisible()
    })

    for (const { isInDrawer, shouldToggleTwice } of [
      { isInDrawer: false, shouldToggleTwice: false },
      { isInDrawer: true, shouldToggleTwice: false },
      { isInDrawer: false, shouldToggleTwice: true },
    ]) {
      test(`should retain a column toggle state while navigation is pending${isInDrawer ? ' in a drawer' : ''}${shouldToggleTwice ? ' across successive toggles' : ''}`, async () => {
        let columns: Locator

        if (isInDrawer) {
          const drawer = await openRichTextRelationshipDrawer({ page, postsURL })

          await drawer.getByRole('button', { name: 'Columns', exact: true }).click()
          columns = drawer.locator('.column-selector')
        } else {
          columns = await openTableColumns({ page, postsURL })
        }
        const toggle = columns.getByRole('checkbox', {
          name: isInDrawer ? 'Email' : 'Title',
          exact: true,
        })
        const wasChecked = await toggle.isChecked()
        const stateHistory = await columns.evaluateHandle(
          (container, label) => {
            const readChecked = () =>
              container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)?.checked
            const states = [readChecked()]
            const observer = new MutationObserver(() => {
              const checked = readChecked()

              if (checked !== undefined && states.at(-1) !== checked) {
                states.push(checked)
              }
            })

            observer.observe(container, {
              attributes: true,
              childList: true,
              subtree: true,
            })
            return { observer, states }
          },
          isInDrawer ? 'Email' : 'Title',
        )
        let hasDisposedHistory = false
        let releaseNavigation: () => void
        let hasHeldRequest = false
        const navigationGate = new Promise<void>((resolve) => {
          releaseNavigation = resolve
        })
        const holdNavigation = async (route: Route) => {
          const request = route.request()

          if (
            !['fetch', 'xhr'].includes(request.resourceType()) ||
            new URL(request.url()).origin !== new URL(serverURL).origin
          ) {
            await route.continue()
            return
          }

          hasHeldRequest = true
          await navigationGate
          if (!request.failure()) {
            await route.continue()
          }
        }

        await page.route('**/*', holdNavigation)

        try {
          await toggle.click()
          await expect.poll(() => hasHeldRequest).toBe(true)
          // Flush rendering while the navigation request is still withheld.
          await page.evaluate(
            () =>
              new Promise<void>((resolve) => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              }),
          )
          await expect(toggle).toBeChecked({ checked: !wasChecked })
          await expect(page.locator('.progress-bar')).toBeVisible()

          if (shouldToggleTwice) {
            await toggle.click()
            await expect(toggle).toBeChecked({ checked: wasChecked })
          }
          releaseNavigation!()
          // Superseded navigations can cancel a held request.
          await page.unrouteAll({ behavior: shouldToggleTwice ? 'ignoreErrors' : 'wait' })

          await expect(page.locator('.progress-bar')).toBeHidden()
          const states = await stateHistory.evaluate(({ observer, states }) => {
            observer.disconnect()
            return states
          })

          await stateHistory.dispose()
          hasDisposedHistory = true
          expect(states).toEqual(
            shouldToggleTwice ? [wasChecked, !wasChecked, wasChecked] : [wasChecked, !wasChecked],
          )

          if (!isInDrawer) {
            await page.reload()
            await page.getByRole('button', { name: 'Columns', exact: true }).click()
          }
          await expect(toggle).toBeChecked({
            checked: shouldToggleTwice ? wasChecked : !wasChecked,
          })
        } finally {
          releaseNavigation!()
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          if (!hasDisposedHistory) {
            await stateHistory.evaluate(({ observer }) => observer.disconnect())
            await stateHistory.dispose()
          }
          await expect(page.locator('.progress-bar')).toBeHidden()
          if ((await toggle.isChecked()) !== wasChecked) {
            await toggle.click()
          }
          await expect(toggle).toBeChecked({ checked: wasChecked })
          await expect(page.locator('.progress-bar')).toBeHidden()
        }
      })
    }

    test(
      'should keep the embedded navigation toggle operable beside the breadcrumb',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-4334
        const originalViewport = page.viewportSize()

        try {
          for (const width of [1440, 768]) {
            await page.setViewportSize({ height: 900, width })
            await page.goto(`${postsURL.list}?embed=true`)
            const toggle = page.locator('.app-header__sidebar-toggle')
            const nav = page.locator('aside.nav')

            await expect(nav).toHaveClass(/nav-hydrated/)
            await expect(page.locator('.nav__header')).toHaveCount(0)
            await expect(toggle).toBeVisible()
            await toggle.focus()
            if ((await toggle.getAttribute('aria-expanded')) === 'true') {
              await toggle.press('Space')
            }
            await expect(toggle).toHaveAccessibleName(/open menu/i)
            await expect(nav).toHaveAttribute('inert', '')
            await toggle.press('Enter')
            await expect(toggle).toBeVisible()
            await expect(toggle).toBeFocused()
            await expect(toggle).toHaveAccessibleName(/close menu/i)
            await expect(toggle).toHaveAttribute('aria-expanded', 'true')
            await expect(nav).not.toHaveAttribute('inert', '')
            await toggle.press('Space')
            await expect(toggle).toBeFocused()
            await expect(toggle).toHaveAttribute('aria-expanded', 'false')
            await expect(nav).toHaveAttribute('inert', '')
          }
          await page.goto(`${postsURL.list}?embed=false`)
          await expect(page.locator('.nav__header')).toHaveCount(1)
        } finally {
          await page.goto(`${postsURL.list}?embed=false`)
          if (originalViewport) {
            await page.setViewportSize(originalViewport)
          }
        }
      },
    )

    test(
      'should omit typing prompts from empty read-only system instructions',
      { tag: ['@document-editing'] },
      async () => {
        await page.goto(
          formatAdminURL({
            adminRoute: '/admin',
            path: `/collections/${instructionsCollectionSlug}/global-menu`,
            serverURL,
          }),
        )

        const field = page.locator('.llm-instructions')

        await field
          .getByRole('tab', { name: 'System instructions (read-only)', exact: true })
          .press('Enter')

        const editor = field.getByRole('textbox', { name: 'System instructions (read-only)' })

        await expect(editor).toBeVisible()
        await expect(editor).toBeEmpty()
        await expect(editor).not.toBeEditable()
        await expect(editor).not.toHaveAttribute('aria-placeholder')
        await expect(field.getByText("Start typing, or press '/' for commands...")).toHaveCount(0)
      },
    )

    test(
      'should present the embedded dashboard breadcrumb without editing controls',
      { tag: ['@document-editing'] },
      async () => {
        try {
          await page.goto(`${serverURL}/admin?embed=true`)
          await expect(page.locator('.modular-dashboard')).toBeVisible()
          const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })

          await expect(breadcrumb).toContainText('Dashboard')
          await expect(
            breadcrumb.getByRole('button', { name: 'Dashboard', exact: true }),
          ).toHaveCount(0)
          await expect(page.locator('.dashboard-breadcrumb-dropdown')).toHaveCount(0)
          await expect(page.locator('.dashboard-breadcrumb-dropdown__editing')).toHaveCount(0)

          await page.goto(`${serverURL}/admin?embed=false`)
          const dashboard = page.getByRole('button', { name: 'Dashboard', exact: true })

          await dashboard.press('Enter')
          await expect(
            page.getByRole('menuitem', { name: 'Edit Dashboard', exact: true }),
          ).toBeVisible()
          await expect(
            page.getByRole('menuitem', { name: 'Reset Layout', exact: true }),
          ).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(dashboard).toBeFocused()
        } finally {
          await page.goto(`${serverURL}/admin?embed=false`)
        }
      },
    )

    test('should translate crop handle names into Spanish', { tag: ['@media'] }, async () => {
      const originalCookies = (await page.context().cookies()).filter(
        ({ name }) => name === 'payload-lng',
      )
      const doc = await createMediaFixture({ page, serverURL })
      try {
        await page.context().addCookies([{ name: 'payload-lng', url: serverURL, value: 'es' }])
        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: `/collections/media/${doc.id}`, serverURL }),
        )
        await waitForFormReady(page)
        await page.getByRole('button', { name: /editar imagen/i }).click()
        const dialog = page.locator('.edit-upload__dialog')
        await expect(dialog.locator('.ReactCrop__drag-handle.ord-e')).toHaveAccessibleName(
          'Controlador de recorte derecho',
        )
        await expect(dialog.locator('.ReactCrop__drag-handle.ord-w')).toHaveAccessibleName(
          'Controlador de recorte izquierdo',
        )
        await expect(dialog.locator('.ReactCrop__crop-selection')).toHaveAccessibleName(
          'Establecer área de recorte',
        )
      } finally {
        await page.context().clearCookies({ name: 'payload-lng' })
        await page.context().addCookies(originalCookies)
      }
    })

    test('should name and operate cancel before selecting a replacement file', async () => {
      const doc = await createMediaFixture({ page, serverURL })
      await page.goto(
        formatAdminURL({ adminRoute: '/admin', path: `/collections/media/${doc.id}`, serverURL }),
      )
      await waitForFormReady(page)
      await page.getByRole('button', { name: doc.filename, exact: true }).click()
      await page.getByRole('menuitem', { name: 'Replace file', exact: true }).click()
      await page.mouse.move(0, 0)
      const cancel = page.locator('.file-manager__remove')
      await expect(cancel).toHaveAccessibleName('Cancel')
      await cancel.press('Enter')
      await expect(page.locator('.file-toolbar')).toBeVisible()
      await expect(page.locator('.file-manager__remove')).toHaveCount(0)
    })

    test(
      'should name the API-key copy control before its tooltip appears',
      { tag: ['@auth'] },
      async () => {
        // PYLD-3615
        const me = await page.request.get(
          formatAdminURL({ apiRoute: '/api', path: '/users/me', serverURL }),
        )

        expect(me.ok()).toBe(true)
        const { user } = await me.json()
        const dialog = await openAPIKeyDialog({ page, serverURL })

        try {
          await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
          await expect(dialog).toBeHidden()
          const copy = page.locator('.api-key .copy-to-clipboard')

          await page.mouse.move(0, 0)
          await expect(copy).toBeVisible()
          await expect(copy).toHaveAccessibleName(/copy.*api.*key/i)
        } finally {
          const response = await page.request.patch(
            formatAdminURL({ apiRoute: '/api', path: `/users/${user.id}`, serverURL }),
            {
              data: { apiKey: seededAPIKey },
            },
          )

          expect(response.ok(), 'Restore the seeded API key after generating a temporary key').toBe(
            true,
          )
        }
      },
    )

    test(
      'should name the media copy-link control before its tooltip appears',
      { tag: ['@media'] },
      async () => {
        // PYLD-3578
        const doc = await createMediaFixture({ page, serverURL })

        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: `/collections/media/${doc.id}`, serverURL }),
        )
        await waitForFormReady(page)
        const copy = page.locator('.file-toolbar .copy-to-clipboard')

        await page.mouse.move(0, 0)
        await expect(copy).toBeVisible()
        await expect(copy).toHaveAccessibleName(/copy.*link.*file/i)
      },
    )

    test(
      'should name the single relationship remove control after selection',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        // PYLD-3655
        await gotoCreatePost({ page, postsURL })
        const relationship = page.locator('#field-relatedPost')

        await selectInput({
          multiSelect: false,
          option: 'Example post two',
          page,
          selectLocator: relationship,
          selectType: 'relationship',
        })
        const remove = relationship.locator('.clear-indicator')

        await expect(remove).toBeVisible()
        await expect(remove).toHaveAccessibleName(/clear|remove/i)
      },
    )

    test(
      'should name the status clear control while live preview is open',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3595
        await openLivePreview({ page, postsURL, serverURL })
        const status = page.locator('#field-status')
        const clear = status.locator('.clear-indicator')

        await expect(status.locator('.rs__single-value')).toHaveText(/published|draft/i)
        await expect(clear).toBeVisible()
        await expect(clear).toHaveAccessibleName(/clear|remove/i)
      },
    )

    test(
      'should name the callout block more-options control',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3668
        await gotoCreatePost({ page, postsURL })
        const callout = page.locator('.LexicalEditorTheme__block-callout').first()
        const more = callout.locator('.LexicalEditorTheme__block__actions-button')

        await expect(callout).toContainText('Callout')
        await expect(more).toBeVisible()
        await expect(more).toHaveAccessibleName(/more|options|actions/i)
      },
    )

    test('should name the pending single-upload cancel control', { tag: ['@media'] }, async () => {
      // PYLD-3606
      await page.goto(
        formatAdminURL({ adminRoute: '/admin', path: '/collections/media/create', serverURL }),
      )
      await waitForFormReady(page)
      await page
        .locator('.file-manager input[type="file"]')
        .setInputFiles(fileURLToPath(new URL('../uploads/image.png', import.meta.url)))
      const cancel = page.locator('.file-manager__remove')

      await expect(page.locator('.file-manager__selected-preview')).toBeVisible()
      await expect(cancel).toBeVisible()
      await expect(cancel).toHaveAccessibleName(/cancel|remove/i)
    })

    test(
      'should name the pending bulk-upload preview cancel control',
      { tag: ['@media'] },
      async () => {
        // PYLD-3603
        const dialog = await openPendingLabelUploads({ page, serverURL })
        const cancel = dialog.locator('.file-manager__remove')

        await expect(dialog.locator('.file-manager__selected-preview')).toBeVisible()
        await expect(cancel).toBeVisible()
        await expect(cancel).toHaveAccessibleName(/cancel|remove/i)
      },
    )

    test(
      'should name the selected featured-image remove control',
      { tag: ['@media'] },
      async () => {
        // PYLD-3598
        await createMediaFixture({ page, serverURL })
        await gotoCreatePost({ page, postsURL })
        const imageField = page.locator('#field-featuredImage')

        await imageField.getByRole('button', { name: /choose from existing/i }).click()
        const drawer = page.locator('.list-drawer')

        await expect(drawer).toBeVisible()
        await drawer.getByText('modal-dialog-regression.png', { exact: true }).click()
        await expect(drawer).toBeHidden()
        const remove = imageField.locator('.upload-relationship-details__actions button').last()

        await expect(imageField).toContainText('modal-dialog-regression.png')
        await expect(remove).toBeVisible()
        await expect(remove).toHaveAccessibleName(/remove/i)
      },
    )

    test(
      'should use a native checkbox label without inferring an ARIA reference from its name',
      { tag: ['@trash'] },
      async () => {
        // PYLD-3817, PYLD-3678: native association; one VoiceOver browse stop needs manual verification.
        await gotoFirstPost({ page, postsURL, serverURL })
        await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
        await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
        const dialog = page.locator('dialog[open][id^="delete-"]')
        const checkbox = dialog.getByRole('checkbox')

        await expect(checkbox).toBeVisible()
        await expect(checkbox).toHaveAccessibleName('Skip trash and delete permanently')
        expect(
          await checkbox.evaluate((input: HTMLInputElement) =>
            Array.from(input.labels || []).map((label) => label.textContent?.trim()),
          ),
        ).toEqual(['Skip trash and delete permanently'])
        await checkbox.focus()
        await checkbox.press('Space')
        await expect(checkbox).toBeChecked()
        await checkbox.press('Space')
        await expect(checkbox).not.toBeChecked()
      },
    )

    test(
      'should expose read-only hierarchy controls as disabled',
      { tag: ['@document-editing'] },
      async () => {
        await gotoCreatePost({ page, postsURL })

        const field = page.locator('#field-readOnlyHierarchy')
        const browse = field.locator('.hierarchy-field__browse-button')
        const combobox = field.locator('input[role="combobox"]')

        await expect(field.locator('.rs--is-disabled')).toBeVisible({ timeout: 15000 })
        await expect(combobox).toBeDisabled()
        await expect(browse).toHaveAccessibleName(/select/i)
        await expect(browse).toBeDisabled()
        await expect(page.locator('.hierarchy-modal:visible')).toHaveCount(0)
      },
    )

    test(
      'should omit bulk confirmation from a single-value upload picker',
      { tag: ['@media'] },
      async () => {
        await gotoCreatePost({ page, postsURL })
        await page
          .locator('#field-featuredImage')
          .getByRole('button', { name: 'Choose from existing' })
          .press('Enter')

        const drawer = page.locator('.list-drawer:visible')

        await expect(drawer).toBeVisible()
        await expect(drawer.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
        await expect(drawer.locator('.select-row__checkbox')).toHaveCount(0)
        await drawer.locator('.list-drawer__header-close').press('Enter')
        await expect(drawer).toBeHidden()
      },
    )

    test('should expose Media Filters as collapsed and expanded', { tag: ['@media'] }, async () => {
      // PYLD-3605
      await page.goto(
        formatAdminURL({ adminRoute: '/admin', path: '/collections/media', serverURL }),
      )
      const filters = page.getByRole('button', { name: 'Filters', exact: true })

      await expect(filters).toBeVisible()
      await expect.soft(filters).toHaveAttribute('aria-expanded', 'false')
      await filters.press('Enter')
      await expect(page.locator('.where-builder')).toBeVisible()
      await expect.soft(filters).toHaveAttribute('aria-expanded', 'true')
      await filters.press('Enter')
      await expect(page.locator('.where-builder')).toBeHidden()
      await expect(filters).toHaveAttribute('aria-expanded', 'false')
    })

    test(
      'should name LLM instructions editors and expose the read-only state without accessibility violations',
      { tag: ['@document-editing'] },
      async ({ browser: _browser }, testInfo) => {
        const field = await openLLMInstructions({ page, serverURL })
        const editor = field.getByRole('textbox')

        await expect(editor).toHaveAccessibleName('Additional instructions')
        await expect(editor).toBeEditable()
        await editor.fill('')
        await expect(editor).toHaveAttribute(
          'aria-placeholder',
          "Start typing, or press '/' for commands...",
        )
        await expect(
          field.getByText("Start typing, or press '/' for commands...", { exact: true }),
        ).toBeVisible()

        const editableScan = await runAxeScan({ include: ['.llm-instructions'], page, testInfo })

        expect.soft(editableScan.violations).toEqual([])
        await field
          .getByRole('tab', { name: 'System instructions (read-only)', exact: true })
          .press('Enter')
        await expect.soft(editor).toHaveAccessibleName('System instructions (read-only)')
        await expect(editor).toHaveAttribute('aria-readonly', 'true')
        await expect(editor).not.toBeEditable()
        await expect(editor).toHaveText('Use descriptive post titles.')
        await editor.focus()
        await page.keyboard.type('This must not change the system instructions.')
        await expect(editor).toHaveText('Use descriptive post titles.')
        await expect(field.getByRole('button', { name: 'Bold', exact: true })).toHaveCount(0)

        const readOnlyScan = await runAxeScan({ include: ['.llm-instructions'], page, testInfo })

        expect(readOnlyScan.violations).toEqual([])
      },
    )

    test(
      'should expose a labelled region for expanded collapsible field content',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3818
        await gotoCreatePost({ page, postsURL })
        const field = page.locator('.collapsible-field').filter({ hasText: 'Publishing details' })
        const toggle = field.locator('.collapsible__toggle')
        const input = field.getByRole('textbox', { name: 'Publishing Note', exact: true })
        const region = field.getByRole('region', { name: /publishing details/i })

        await field.scrollIntoViewIfNeeded()
        await expect(input).toBeVisible()
        await expect(region).toBeVisible()
        await expect(
          region.getByRole('textbox', { name: 'Publishing Note', exact: true }),
        ).toBeVisible()
        await expect(toggle).toHaveAttribute('aria-labelledby', /\S/)
        await expect(region).toHaveAttribute('id', /\S/)
        const regionID = await region.getAttribute('id')
        await expect(toggle).toHaveAccessibleName('Publishing details Toggle block')
        await expect(region).toHaveAccessibleName('Publishing details')
        await expect(region).toHaveAttribute('aria-labelledby', /\S/)
        await expect(toggle).toHaveAttribute('aria-controls', regionID!)
        await toggle.press('Enter')
        await expect(region).toBeHidden()
        await toggle.press('Space')
        await expect(region).toBeVisible()
      },
    )

    test(
      'should name a collapsible region from its custom Label without a config label',
      { tag: ['@document-editing'] },
      async () => {
        await gotoCreatePost({ page, postsURL })
        const field = page.locator('.collapsible-field').filter({ hasText: 'Editorial details' })
        const region = field.getByRole('region', { name: 'Editorial details', exact: true })
        const toggle = field.locator('.collapsible__toggle')

        await field.scrollIntoViewIfNeeded()
        await expect(field.getByText('Editorial details', { exact: true })).toBeVisible()
        await expect(region).toBeVisible()
        await expect(
          region.getByRole('textbox', { name: 'Custom Label Note', exact: true }),
        ).toBeVisible()
        await expect(toggle).toHaveAccessibleName('Editorial details Toggle block')
        await expect(region).toHaveAttribute('id', /\S/)
        const regionID = await region.getAttribute('id')

        await expect(toggle).toHaveAttribute('aria-controls', regionID!)
        await toggle.press('Enter')
        await expect(region).toBeHidden()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Space')
        await expect(region).toBeVisible()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(region).toHaveAccessibleName('Editorial details')
      },
    )

    test('should name Block and Collapsible group toggles and expose their current state', async () => {
      // PYLD-3792
      test.setTimeout(90000)
      await addTextBlock({ page, postsURL })
      const fields = [
        { name: /text block/i, container: page.locator('#field-layout .collapsible').first() },
        {
          name: /publishing details/i,
          container: page.locator('.collapsible-field').filter({ hasText: 'Publishing details' }),
        },
      ]

      for (const { name, container } of fields) {
        const toggle = container.locator('.collapsible__toggle')
        const content = container.locator('.collapsible__content').first()

        await expect(content).toBeVisible()
        await expect.soft(toggle).toHaveAccessibleName(name)
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'true')
        await toggle.press('Enter')
        await expect(content).toBeHidden()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Space')
        await expect(content).toBeVisible()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'true')
      }
    })

    test(
      'should expose bulk collapse and show state for multiple Array and Blocks rows',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3786
        test.setTimeout(120000)
        await addTextBlock({ page, postsURL })
        await page.locator('#field-layout .array-actions__button').first().click()
        await page.getByRole('menuitem', { name: /duplicate/i }).click()
        await page.locator('#field-items .array-field__add-row').click()
        await page.locator('#field-items .array-field__add-row').click()

        for (const selector of ['#field-items', '#field-layout']) {
          const field = page.locator(selector)
          const contents = field.locator('.collapsible__content')
          const collapse = field.getByRole('button', { name: /collapse all/i })
          const show = field.getByRole('button', { name: /show all/i })

          await expect(contents).toHaveCount(2)
          await expect(field.getByRole('region')).toHaveCount(0)
          for (const content of await contents.all()) {
            await expect(content).toBeVisible()
          }
          for (const command of [collapse, show]) {
            await expect.soft(command).toHaveAttribute('aria-expanded', 'true')
          }
          const rows = field.locator('.array-field__draggable-rows, .blocks-field__rows')
          await expect(rows).toHaveAttribute('id', /\S/)
          const rowsID = await rows.getAttribute('id')
          for (const command of [collapse, show]) {
            await expect(command).toHaveAttribute('aria-controls', rowsID!)
          }
          await field.locator('.collapsible__toggle').first().press('Enter')
          await expect(contents.first()).toBeHidden()
          await expect(contents.nth(1)).toBeVisible()
          for (const command of [collapse, show]) {
            await expect(command).toHaveAttribute('aria-expanded', 'true')
          }
          await collapse.press('Enter')
          for (const content of await contents.all()) {
            await expect(content).toBeHidden()
          }
          for (const command of [collapse, show]) {
            await expect.soft(command).toHaveAttribute('aria-expanded', 'false')
          }
          await show.press('Space')
          for (const content of await contents.all()) {
            await expect(content).toBeVisible()
          }
          for (const command of [collapse, show]) {
            await expect.soft(command).toHaveAttribute('aria-expanded', 'true')
          }
        }
      },
    )

    test(
      'should expose navigation disclosure state while opening and closing the menu',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3803
        test.slow()
        const originalViewport = page.viewportSize()

        try {
          await page.setViewportSize({ height: 900, width: 768 })
          await gotoPostsList({ page, postsURL })
          const toggle = page.locator('.app-header__sidebar-toggle')
          const close = page.getByRole('button', { name: 'Hide sidebar', exact: true })
          const nav = page
            .locator('aside')
            .filter({ has: page.getByRole('navigation', { includeHidden: true }) })

          await expect(nav).toHaveClass(/nav-hydrated/)
          await expect(toggle).toHaveAccessibleName(/open menu/i)
          await expect.soft(toggle).toHaveAttribute('aria-expanded', 'false')
          await toggle.press('Enter')
          await expect(toggle).toBeHidden()
          await expect(close).toBeVisible()
          await expect(close).toHaveAttribute('aria-expanded', 'true')
          await expect(nav).not.toHaveAttribute('inert', '')
          await expect.soft(toggle).toHaveAttribute('aria-expanded', 'true')
          await close.press('Space')
          await expect(toggle).toHaveAccessibleName(/open menu/i)
          await expect(nav).toHaveAttribute('inert', '')
          await expect.soft(toggle).toHaveAttribute('aria-expanded', 'false')
        } finally {
          if (originalViewport) {
            await page.setViewportSize(originalViewport)
          }
        }
      },
    )

    test(
      'should expose the initial and changed More options state on versioned document creation',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3714
        test.slow()
        await gotoCreatePost({ page, postsURL })
        const toggle = page
          .locator('.doc-controls')
          .getByRole('button', { name: 'More options: Publish', exact: true })

        await expect(toggle).toHaveAccessibleName('More options: Publish')
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Enter')
        await expect(page.getByRole('menu')).toBeVisible()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'true')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menu')).toBeHidden()
        await expect(toggle).toBeFocused()
        await expect.soft(toggle).toHaveAttribute('aria-expanded', 'false')
      },
    )

    test('should expose the Global API fullscreen toggle state through both transitions', async () => {
      // PYLD-3622
      test.slow()
      await openGlobalAPI({ page, serverURL })
      const toggle = page.getByRole('button', { name: 'toggle fullscreen', exact: true })
      const view = page.locator('.query-inspector')

      await expect(view).not.toHaveClass(/query-inspector--fullscreen/)
      await expect.soft(toggle).toHaveAttribute('aria-pressed', 'false')
      await toggle.press('Enter')
      await expect(view).toHaveClass(/query-inspector--fullscreen/)
      await expect.soft(toggle).toHaveAttribute('aria-pressed', 'true')
      await toggle.press('Space')
      await expect(view).not.toHaveClass(/query-inspector--fullscreen/)
      await expect.soft(toggle).toHaveAttribute('aria-pressed', 'false')
    })

    test(
      'should expose and operate the All Folders navigation item by keyboard',
      { tag: ['@admin-navigation'] },
      async () => {
        const sidebar = await openNavigationFolders({ page, serverURL })
        const all = sidebar.getByRole('treeitem', { name: /all.*folders/i })
        const parent = sidebar.getByRole('treeitem', { name: 'Accessibility folder', exact: true })

        await expect(sidebar.locator('[role=treeitem][tabindex="0"]')).toHaveCount(1)
        await all.focus()
        await all.press('ArrowDown')
        await expect(parent).toBeFocused()
        await parent.press('ArrowUp')
        await expect(all).toBeFocused()
        await expect(sidebar.locator('[role=treeitem][tabindex="0"]')).toHaveCount(1)
        await all.press('Enter')
        await expect(page).toHaveURL(/\/admin\/collections\/payload-folders(?:\?|$)/)
        await expect(page).toHaveURL(/[?&]view=hierarchy(?:&|$)/)
        await expect(page.locator('.hierarchy-list')).toBeVisible()
      },
    )

    test(
      'should expose and operate hierarchy breadcrumbs by keyboard',
      { tag: ['@admin-navigation'] },
      async () => {
        test.slow()
        const originalViewport = page.viewportSize()

        try {
          await page.setViewportSize({ height: 900, width: 360 })
          const sidebar = await openNavigationFolders({ page, serverURL })
          const parent = sidebar.getByRole('treeitem', {
            name: 'Accessibility folder',
            exact: true,
          })

          await parent.focus()
          await parent.press('ArrowRight')
          await expect(parent).toHaveAttribute('aria-expanded', 'true')
          const child = sidebar.getByRole('treeitem', {
            name: 'Accessibility final child folder',
            exact: true,
          })

          await expect(child).toBeVisible()
          await child.focus()
          await child.press('Enter')
          await expect(
            page.getByRole('heading', { name: 'Accessibility final child folder', exact: true }),
          ).toBeVisible()

          const closeNavigation = page.getByRole('button', { name: 'Hide sidebar', exact: true })

          if (await closeNavigation.isVisible()) {
            await closeNavigation.press('Enter')
          }

          const stepNav = page.locator('.step-nav')

          await expect(
            stepNav.getByText('Accessibility final child folder', { exact: true }),
          ).toBeVisible()
          await expect(
            stepNav.getByRole('link', {
              name: 'Accessibility final child folder',
              exact: true,
            }),
          ).toHaveCount(0)

          const moreOptions = stepNav.getByRole('button', { name: 'More options', exact: true })

          await expect(moreOptions).toBeVisible()
          await moreOptions.press('Enter')
          const collapsedItems = page.getByRole('menuitem')
          const ancestor = page.getByRole('menuitem', {
            name: 'Accessibility folder',
            exact: true,
          })

          await expect(collapsedItems.first()).toBeFocused()
          await page.keyboard.press('ArrowDown')
          await expect(ancestor).toBeFocused()
          await expect(ancestor).toHaveAccessibleName('Accessibility folder')
          await expect(ancestor).toHaveAttribute('href')
          const ancestorHref = await ancestor.getAttribute('href')

          if (!ancestorHref) {
            throw new Error('Accessibility folder breadcrumb is missing its destination')
          }

          const ancestorURL = new URL(ancestorHref, serverURL)

          expect(ancestorURL.searchParams.get('view')).toBe('hierarchy')
          expect(ancestorURL.searchParams.get('_h_payload-folders')).toBeTruthy()

          await page.keyboard.press('Enter')
          await expect(
            page.getByRole('heading', { name: 'Accessibility folder', exact: true }),
          ).toBeVisible()
          await expect
            .poll(() => new URL(page.url()).searchParams.get('_h_payload-folders'))
            .toBe(ancestorURL.searchParams.get('_h_payload-folders'))
          await expect(stepNav.getByText('Accessibility folder', { exact: true })).toBeVisible()
          await expect(
            stepNav.getByRole('link', { name: 'Accessibility folder', exact: true }),
          ).toHaveCount(0)
          await expect(stepNav).not.toContainText('Accessibility final child folder')
        } finally {
          if (originalViewport) {
            await page.setViewportSize(originalViewport)
          }
        }
      },
    )

    test(
      'should identify all navigation routes and preserve keyboard access',
      { tag: ['@admin-navigation'] },
      async () => {
        test.setTimeout(60_000)
        await openMainNavigation({ page, postsURL })
        const selected = page.locator('#nav-posts')

        await expect(selected).toHaveAttribute('aria-current', 'page')
        await expect(selected).toHaveAccessibleName('Posts')
        await expect(page.locator('#nav-users')).not.toHaveAttribute('aria-current', 'page')
        const group = page.locator('.nav-group').filter({ has: selected })

        await group.locator('.nav-group__toggle').focus()
        let hasReachedSelected = false

        for (let index = 0; index < 30; index++) {
          await page.keyboard.press('Tab')
          if (await selected.evaluate((element) => element === document.activeElement)) {
            hasReachedSelected = true
            break
          }
        }
        expect(hasReachedSelected).toBe(true)
        for (const view of ['create', 'edit', 'versions'] as const) {
          if (view === 'create') {
            await gotoCreatePost({ page, postsURL })
          } else if (view === 'edit') {
            await gotoFirstPost({ page, postsURL, serverURL })
          } else {
            await openTableVersionHistory({ kind: 'collection', page, postsURL, serverURL })
          }
          await openNavigation({ page })
          await expect(page.locator('#nav-posts')).toHaveAttribute('aria-current', 'location')
        }
        const toggle = page.locator('.nav-group__toggle').filter({ hasText: /^Collections$/ })

        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await toggle.press('Enter')
        await expect(selected).toBeHidden()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Enter')
        await expect(selected).toBeVisible()
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      },
    )

    test(
      'should expose the upload dropzone without detectable accessibility violations',
      { tag: ['@media'] },
      async ({ browser: _browser }, testInfo) => {
        // PYLD-4166
        await page.goto(`${serverURL}/admin`)
        await expect(page.locator('.upload-dropzone-widget')).toBeVisible()

        const results = await runAxeScan({
          include: ['.upload-dropzone-widget'],
          page,
          testInfo,
        })

        expect(results.violations).toEqual([])
      },
    )

    test(
      'should give the navigation close control an accessible name',
      { tag: ['@admin-navigation'] },
      async () => {
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })

        await expect(page.locator('.nav__close')).toHaveAccessibleName(/hide sidebar/i)
      },
    )

    test(
      'should expose the block date-picker input with its visible Date label',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3740
        const { field, input } = await prepareBlockDateField({ page, postsURL })

        await expect(field.locator('label.field-label')).toHaveText('Date')
        await expect(input).toHaveAccessibleName('Date')
      },
    )

    test(
      'should expose the block date-picker calendar as a descriptively named dialog',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3736
        const { calendar, input } = await prepareBlockDateField({ page, postsURL })

        await input.click()
        await expect(calendar).toBeVisible()
        await expect(calendar).toHaveRole('dialog')
        await expect(calendar).toHaveAccessibleName(/date|calendar|month.*year/i)
      },
    )

    test(
      'should expose table Columns and Group By expansion states',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3781
        // PYLD-3705
        test.setTimeout(60000)
        await gotoPostsList({ page, postsURL })
        for (const name of [/^Columns$/, /^Group by(?: |$)/]) {
          const trigger = page.getByRole('button', { name, exact: true })

          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
          await trigger.click()
          await expect(trigger).toHaveAttribute('aria-expanded', 'true')
          await page.keyboard.press('Escape')
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        }
      },
    )

    test(
      'should give collection and global version tables descriptive names',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3708
        test.setTimeout(60000)
        for (const kind of ['collection', 'global'] as const) {
          const view = await openTableVersionHistory({ kind, page, postsURL, serverURL })

          const grid = view.getByRole('grid', { name: /versions/i })

          await expect(grid).toBeVisible()
          const row = grid.locator('tbody tr').first()

          await expect(row).toHaveAccessibleName('1')
          await row.locator('td').first().focus()
          const cells = row.locator('td')

          for (let columnIndex = 1; columnIndex < (await cells.count()); columnIndex++) {
            await page.keyboard.press('ArrowRight')
            await expect(cells.nth(columnIndex)).toBeFocused()
          }
          await page.keyboard.press('Home')
          await expect(row.locator('td').first()).toBeFocused()
          await page.keyboard.press('Tab')
          await expect
            .poll(() => grid.evaluate((element) => element.contains(document.activeElement)))
            .toBe(false)
        }
      },
    )

    test(
      'should name version table per-page controls with their value and purpose',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3712, PYLD-3713: named control and selected option on both version tables.
        test.setTimeout(60000)
        for (const kind of ['collection', 'global'] as const) {
          const view = await openTableVersionHistory({ kind, page, postsURL, serverURL })
          const button = view.locator('.per-page').getByRole('button')
          const value = (await button.innerText()).trim()

          await expect.soft(button).toHaveAccessibleName(`Per Page: ${value}`)
          await button.click()
          await expect(
            page.getByRole('menuitemradio', { name: value, exact: true }),
          ).toHaveAttribute('aria-checked', 'true')
          await expect(page.getByRole('menuitemradio', { checked: true })).toHaveCount(1)
          await page.keyboard.press('Escape')
        }
      },
    )

    test(
      'should name pagination arrows in collection, version, and drawer tables',
      { tag: ['@admin-navigation', '@document-editing', '@media', '@relationships'] },
      async () => {
        test.setTimeout(120000)
        await test.step('should name both version table pagination arrows', async () => {
          // PYLD-3710
          for (const kind of ['collection', 'global'] as const) {
            await openTableVersionHistory({ kind, page, postsURL, serverURL })
            const url = new URL(page.url())

            try {
              url.searchParams.set('limit', '1')
              await page.goto(url.toString())
              await expect(page.locator('main.versions tbody tr')).toHaveCount(1)
              await expect
                .soft(page.locator('.paginator .clickable-arrow--left'))
                .toHaveAccessibleName('Previous table page')
              await expect
                .soft(page.locator('.paginator .clickable-arrow--right'))
                .toHaveAccessibleName('Next table page')
            } finally {
              url.searchParams.set('limit', '10')
              await page.goto(url.toString())
              await expect(page.locator('main.versions tbody tr')).toHaveCount(3)
            }
          }
        })

        await test.step('should name both collection table pagination arrows', async () => {
          // PYLD-3695
          try {
            await page.goto(`${postsURL.list}?limit=1`)
            await expect(page.locator('tbody tr')).toHaveCount(1)
            await expect
              .soft(page.locator('.paginator .clickable-arrow--left'))
              .toHaveAccessibleName('Previous table page')
            await expect
              .soft(page.locator('.paginator .clickable-arrow--right'))
              .toHaveAccessibleName('Next table page')
          } finally {
            await page.goto(`${postsURL.list}?limit=10`)
            await expect(page.locator('tbody tr')).toHaveCount(3)
          }
        })

        await test.step('should name rich-text selection table pagination arrows', async () => {
          // PYLD-3658
          for (const openDrawer of [openRichTextRelationshipDrawer, openRichTextUploadDrawer]) {
            if (openDrawer === openRichTextUploadDrawer) {
              await openEditImageDialog({ page, serverURL })
            }
            const drawer = await openDrawer({ page, postsURL })

            await expect
              .soft(drawer.locator('.paginator .clickable-arrow--left'))
              .toHaveAccessibleName('Previous table page')
            await expect
              .soft(drawer.locator('.paginator .clickable-arrow--right'))
              .toHaveAccessibleName('Next table page')
          }
        })
      },
    )

    test(
      'should expose required authentication fields and their errors',
      { tag: ['@validation', '@document-editing'] },
      async () => {
        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: '/collections/users/create', serverURL }),
        )
        const fields = [
          { name: 'Email', selector: 'input[name="email"]' },
          { name: 'New Password', selector: 'input[name="password"]' },
          { name: 'Confirm Password', selector: 'input[name="confirm-password"]' },
        ]

        for (const { name, selector } of fields) {
          const input = page.locator(selector)

          await expect(input).toHaveAccessibleName(name)
          await expectRequiredState({ input })
          await expect(input).not.toHaveAttribute('aria-invalid', 'true')
          await expect(input).toHaveAccessibleDescription('')
        }

        await page.getByRole('button', { name: 'Save', exact: true }).click()

        for (const { name, selector } of fields) {
          const input = page.locator(selector)
          const error = page.locator('.field-type').filter({ has: input }).getByRole('tooltip')

          await expect(error).toBeVisible()
          await expect(input).toHaveAccessibleName(name)
          await expect(input).toHaveAttribute('aria-invalid', 'true')
          await expect(input).toHaveAccessibleDescription((await error.innerText()).trim())
          await expectErrorTabOrder({ error, input })
        }
      },
    )

    for (const { label, open } of [
      { label: 'upload', open: openRichTextUploadDrawer },
      { label: 'relationship', open: openRichTextRelationshipDrawer },
    ]) {
      for (const [index, control] of ['field', 'operator'].entries()) {
        test(
          `should expose named ${control} filter options in the rich-text ${label} drawer`,
          { tag: ['@document-editing'] },
          async () => {
            // PYLD-3656

            // Additional coverage for PYLD-3662; NVDA browse-mode output is checked in screen-reader.spec.ts.
            const drawer = await open({ page, postsURL })
            const comboboxes = await openDrawerFilters({
              collectionLabel: label === 'relationship' ? 'Post' : undefined,
              drawer,
            })
            const combobox = comboboxes.nth(index)

            await combobox.focus()
            await combobox.press('ArrowDown')
            await expect(page.getByRole('option').first()).toBeVisible()
            await expectOptionsToHaveAccessibleNames(page.getByRole('option'))
          },
        )
      }
    }

    test(
      'should name the image crop and focal-point controls by their purpose',
      { tag: ['@media'] },
      async () => {
        // PYLD-3577, PYLD-3601
        const dialog = await openEditImageDialog({ page, serverURL })
        const handles = dialog.locator('.ReactCrop__drag-handle')

        await expect(handles).toHaveCount(8)
        const directions = [
          {
            direction: 'nw',
            keys: ['ArrowRight', 'ArrowDown'],
            label: 'Top-left',
          },
          {
            direction: 'n',
            keys: ['ArrowDown'],
            label: 'Top',
          },
          {
            direction: 'ne',
            keys: ['ArrowLeft', 'ArrowDown'],
            label: 'Top-right',
          },
          {
            direction: 'e',
            keys: ['ArrowLeft'],
            label: 'Right',
          },
          {
            direction: 'se',
            keys: ['ArrowLeft', 'ArrowUp'],
            label: 'Bottom-right',
          },
          {
            direction: 's',
            keys: ['ArrowUp'],
            label: 'Bottom',
          },
          {
            direction: 'sw',
            keys: ['ArrowRight', 'ArrowUp'],
            label: 'Bottom-left',
          },
          {
            direction: 'w',
            keys: ['ArrowRight'],
            label: 'Left',
          },
        ]
        const selection = dialog.locator('.ReactCrop__crop-selection')
        for (const { direction, keys, label } of directions) {
          const handle = dialog.locator(`.ReactCrop__drag-handle.ord-${direction}`)
          await expect.soft(handle).toHaveAccessibleName(`${label} crop handle`)
          for (const key of keys) {
            await dialog.getByRole('button', { name: 'Reset: Crop', exact: true }).click()
            const before = await selection.boundingBox()
            const dimension = key === 'ArrowLeft' || key === 'ArrowRight' ? 'width' : 'height'
            await handle.press(key)
            await expect
              .poll(async () => (await selection.boundingBox())![dimension])
              .toBeLessThan(before![dimension])
          }
        }
        await expect
          .soft(dialog.locator('.edit-upload__focalPoint'))
          .toHaveAccessibleName(/focal point/i)
      },
    )

    test(
      'should expose the saved crop size when the image editor reopens',
      { tag: ['@media'] },
      async () => {
        const doc = await createMediaFixture({ page, serverURL })
        const saved = await page.request.patch(
          formatAdminURL({ apiRoute: '/api', path: `/media/${doc.id}`, serverURL }),
          { data: { _transforms: { crop: { height: 600, width: 400, x: 0, y: 0 } } } },
        )

        expect(saved.ok(), 'Save a crop so the editor reopens with it').toBe(true)

        await page.goto(
          formatAdminURL({ adminRoute: '/admin', path: `/collections/media/${doc.id}`, serverURL }),
        )
        await waitForFormReady(page)
        await page.getByRole('button', { name: /edit image/i }).click()
        const dialog = page.locator('.edit-upload__dialog')

        await expect(dialog.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue(
          '400',
        )
        await expect(dialog.getByRole('spinbutton', { name: 'Height', exact: true })).toHaveValue(
          '600',
        )
      },
    )

    test(
      'should expose the active locale as selected rather than disabled',
      { tag: ['@document-editing'] },
      async () => {
        // Additional coverage for PYLD-3699.
        // Additional coverage for PYLD-3700.
        // Additional coverage for PYLD-3730.
        const options = await openLocaleOptions({ page, postsURL })
        const selectedOption = options.filter({ hasText: 'English' })

        await expect(selectedOption).toHaveRole('menuitemradio')
        await expect(selectedOption).toHaveAttribute('aria-checked', 'true')
        await expect(selectedOption).not.toHaveAttribute('aria-disabled', 'true')
      },
    )

    test(
      'should expose the current locale and popup state on the locale selector',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3704: cover the reported versions view as well as the collection list.
        for (const isVersionsView of [false, true]) {
          if (isVersionsView) {
            await openVersionsList({ page, postsURL, serverURL })
          } else {
            await gotoPostsList({ page, postsURL })
          }
          const trigger = page.locator('.localizer .popup__trigger-wrap button')

          await expect(trigger).toHaveAccessibleName('Locale: English (en)')
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
          await trigger.click()
          await expect(trigger).toHaveAttribute('aria-expanded', 'true')
          await page.keyboard.press('Escape')
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        }
      },
    )

    test('should expose menu semantics and state on the Dashboard menu button', async () => {
      // PYLD-3638
      await page.goto(`${serverURL}/admin`)
      const trigger = page.locator('.dashboard-breadcrumb-dropdown .popup__trigger-wrap button')

      await expect(trigger).toHaveAccessibleName('Dashboard')
      await expect(trigger).toHaveAttribute('aria-haspopup', /true|menu/)
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await trigger.click()
      const controlledPopupId = await trigger.getAttribute('aria-controls')
      const menu = page.locator(`#${controlledPopupId}`)
      await expect(menu).toBeVisible()
      await expect(menu).toHaveAttribute('role', 'menu')
      await expect(menu.getByRole('menu')).toHaveCount(0)
      expect(await menu.getByRole('menuitem').count()).toBeGreaterThan(0)
    })

    test(
      'should expose nested User menu triggers as items in one menu',
      { tag: ['@admin-navigation'] },
      async () => {
        // Additional coverage for PYLD-3645 and PYLD-3697.
        await page.goto(`${serverURL}/admin`)
        await openNavigationForUserMenu({ page })
        const trigger = page.locator('.user-menu__trigger')

        await trigger.press('Enter')
        const controlledPopupId = await trigger.getAttribute('aria-controls')
        const menu = page.locator(`#${controlledPopupId}`)

        await expect(menu).toHaveAttribute('role', 'menu')
        await expect(menu.getByRole('menu')).toHaveCount(0)
        await expect(menu.getByRole('menuitem', { name: /theme/i })).toHaveCount(1)
        await expect(menu.getByRole('menuitem', { name: /language/i })).toHaveCount(1)
      },
    )

    test(
      'should give the rich-text relationship per-page control an accessible name',
      { tag: ['@relationships', '@document-editing'] },
      async () => {
        // PYLD-3657
        const drawer = await openRichTextRelationshipDrawer({ page, postsURL })
        await expect(drawer.locator('.per-page .popup__trigger-wrap button')).toHaveAccessibleName(
          /per page/i,
        )
      },
    )

    test(
      'should expose the selected state of active rich-text format buttons',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3670
        await gotoCreatePost({ page, postsURL })
        const editor = page.locator('.rich-text-lexical [contenteditable="true"]')
        await editor.fill('Accessible text')
        await editor.selectText()
        const boldButton = page.locator('.toolbar-popup__button-bold').first()
        await boldButton.click()

        await expect(boldButton).toHaveAttribute('aria-pressed', 'true')
      },
    )

    test(
      'should expose the selected state of active rich-text alignment options',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3673
        await gotoCreatePost({ page, postsURL })
        const alignmentTrigger = page.locator('.toolbar-popup__dropdown-align').first()
        await alignmentTrigger.click()
        const center = page.locator('.toolbar-popup__dropdown-item-alignCenter')
        await center.click()
        await alignmentTrigger.click()

        const selectedCenter = page.locator('.toolbar-popup__dropdown-item-alignCenter')
        await expect(selectedCenter).toHaveAttribute('role', 'menuitemcheckbox')
        await expect(selectedCenter).toHaveAttribute('aria-checked', 'true')
      },
    )

    test('should expose the selected folder as the current creation location', async () => {
      // PYLD-3585: expose the selected folder name, checkbox state, and current location.
      const modal = await openFolderCreationLocation({ page, serverURL })
      const folder = modal.locator('.hierarchy-column-item', {
        hasText: 'Accessibility folder',
      })

      const checkbox = folder.getByRole('checkbox', { name: 'Accessibility folder', exact: true })

      await checkbox.click()
      await expect(checkbox).toBeChecked()
      await expect(folder).toHaveAttribute('aria-current', 'location')
    })

    test(
      'should expose expanded state on rich-text dropdown buttons',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3677
        await gotoCreatePost({ page, postsURL })
        const addDropdown = page.locator('.rich-text-lexical .toolbar-popup__dropdown-add')
        await addDropdown.click()

        await expect(addDropdown).toHaveAttribute('aria-expanded', 'true')
      },
    )

    test(
      'should expose names, selected states, and expansion state for comparison controls',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3719
        // PYLD-3720
        // PYLD-3721
        const trigger = page.locator('.view-version__toggle-locales')

        await openVersionComparison({ page, postsURL, serverURL })
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await trigger.click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        const selected = page.locator('.popup-button-list__button--selected').last()
        await expect(selected).toHaveAttribute('aria-checked', 'true')

        const select = page.locator('.compare-version .rs__control').first()
        await select.click()
        const options = page.locator('.rs__option')
        const accessibleNames = await expectOptionsToHaveAccessibleNames(options, {
          areUnique: true,
        })

        await expect(
          page.getByRole('option', { name: /^Previous Version .+ \d{4}, \d{1,2}:\d{2} [AP]M$/ }),
        ).toBeVisible()
        expect(accessibleNames).toContain('More versions...')
      },
    )

    test(
      'should give date-picker month and year selects accessible names',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3737
        const { monthSelect, yearSelect } = await openBlockDatePicker({ page, postsURL })

        await expect(monthSelect).toHaveAccessibleName(/month/i)
        await expect(yearSelect).toHaveAccessibleName(/year/i)
      },
    )

    test(
      'should give Array and Blocks More options controls unique names and menu state',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3744
        await addTextBlock({ page, postsURL })
        await page.locator('#field-items .array-field__add-row').click()
        const blocksButton = page.locator('#field-layout .array-actions__button').first()
        const arrayButton = page.locator('#field-items .array-actions__button').first()

        await expect(blocksButton).toHaveAccessibleName(/layout|text block/i)
        await expect(arrayButton).toHaveAccessibleName(/item/i)
        await expect(arrayButton).toHaveAttribute('aria-label', /\S/)
        const arrayLabel = await arrayButton.getAttribute('aria-label')

        await expect(blocksButton).not.toHaveAttribute('aria-label', arrayLabel!)
        await expect(blocksButton).toHaveAttribute('aria-haspopup', /true|menu/)
        await expect(arrayButton).toHaveAttribute('aria-haspopup', /true|menu/)
      },
    )

    test(
      'should give filter and bulk-edit controls and options meaningful accessible names',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3752
        // PYLD-3751
        // PYLD-3754
        test.slow()
        const whereBuilder = await openPostsFilter({ page, postsURL })
        const filterComboboxes = whereBuilder.getByRole('combobox')

        await expect(filterComboboxes.first()).toBeVisible()
        await expect
          .soft(whereBuilder.locator('.condition__field').getByRole('combobox'))
          .toHaveAccessibleName(/where|field/i)
        for (let index = 0; index < (await filterComboboxes.count()); index++) {
          await expect.soft(filterComboboxes.nth(index)).toHaveAccessibleName(/\S/)
        }

        await whereBuilder.locator('.condition__field .rs__control').click()
        await expectOptionsToHaveAccessibleNames(page.locator('.rs__option'))

        const fieldSelect = await openBulkEditFieldSelect({ page, postsURL })
        const bulkEditCombobox = fieldSelect.locator('input[role="combobox"]')
        await expect.soft(bulkEditCombobox).toHaveAccessibleName(/select fields to edit/i)
        await bulkEditCombobox.focus()
        await bulkEditCombobox.press('ArrowDown')
        await bulkEditCombobox.press('ArrowDown')
        const bulkEditOptions = page.locator('.rs__option')
        await expectOptionsToHaveAccessibleNames(bulkEditOptions)
      },
    )

    test(
      'should give the bulk-edit clear control an accessible name',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3755
        const fieldSelect = await openBulkEditFieldSelect({ page, postsURL })
        await selectInput({ multiSelect: false, option: 'Title', page, selectLocator: fieldSelect })

        await expect(fieldSelect.locator('.clear-indicator')).toHaveAccessibleName(
          /clear.*select fields to edit/i,
        )
      },
    )

    test(
      'should expose names, menu roles, and state on Group by controls',
      { tag: ['@admin-navigation'] },
      async () => {
        // PYLD-3783
        await gotoPostsList({ page, postsURL })
        const { groupByContent: groupByPopup } = await openGroupBy(page)
        const field = groupByPopup.locator('.group-by-control__select-trigger').first()
        const sort = groupByPopup.locator('.group-by-control__select-trigger').nth(1)

        await expect(page.getByRole('dialog', { name: /group by/i })).toBeVisible()
        await expect(field).toHaveAccessibleName(/field/i)
        await expect(field).toHaveAttribute('aria-haspopup', /true|menu/)
        await expect(field).toHaveAttribute('aria-expanded', 'false')
        await expect(sort).toHaveAccessibleName(/sort/i)
      },
    )

    test(
      'aria-hidden dropdown indicators are not keyboard-focusable',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3812
        await gotoCreatePost({ page, postsURL })
        const indicator = page.locator('#field-accessibilitySelect .dropdown-indicator')

        await expect(indicator).toBeVisible()
        const isHiddenAndFocusable = await indicator.evaluate((element: HTMLButtonElement) => {
          return (
            element.getAttribute('aria-hidden') === 'true' &&
            !element.disabled &&
            element.tabIndex >= 0
          )
        })

        expect(isHiddenAndFocusable).toBe(false)
      },
    )

    test('should expose the live-preview zoom name, expansion, and selected option', async () => {
      // PYLD-3723, PYLD-3725
      await openLivePreview({ page, postsURL, serverURL })
      const trigger = page.locator('.live-preview-toolbar-controls__zoom').getByRole('button')

      await expect(trigger).toHaveAccessibleName(/^Zoom \d+%$/)
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await trigger.click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      const selected = page.getByRole('menuitemradio', { checked: true })

      await expect(selected).toHaveCount(1)
      const originalZoom = (await selected.innerText()).trim()

      await expect(trigger).toHaveAccessibleName(`Zoom ${originalZoom}`)
      const nextZoom = page.getByRole('menuitemradio', { checked: false }).first()
      const nextValue = (await nextZoom.innerText()).trim()

      try {
        await nextZoom.click()
        await expect(trigger).toHaveAccessibleName(`Zoom ${nextValue}`)
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await trigger.click()
        await expect(
          page.getByRole('menuitemradio', { name: nextValue, exact: true }),
        ).toHaveAttribute('aria-checked', 'true')
        await expect(selected).toHaveCount(1)
      } finally {
        if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
          await trigger.click()
        }
        await page.getByRole('menuitemradio', { name: originalZoom, exact: true }).click()
      }
    })

    test('should expose the selected Add Blocks option by name and pressed state', async () => {
      // PYLD-3623, PYLD-3735
      await gotoCreatePost({ page, postsURL })
      await page.locator('#field-layout > .blocks-field__drawer-toggler').click()
      const option = page.locator('button.thumbnail-card[title="Text block"]')

      await expect(option).toHaveAccessibleName('Text block')
      await expect(option).toHaveAttribute('aria-pressed', 'false')
      await option.click()
      await expect(option).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('Escape')
    })

    test('should expose the disabled Paste or Replace action by name and menu role', async () => {
      // PYLD-3743: the action has menuitem semantics, rather than a literal button role.
      const menu = await openFirstBlockActions({ page, postsURL })
      const action = menu.getByRole('menuitem', { name: /paste|replace/i }).first()

      await expect(action).toHaveAccessibleName(/paste|replace/i)
      await expect(action).toHaveAttribute('aria-disabled', 'true')
      await page.keyboard.press('Escape')
    })

    test('should expose named options in the relationship field', async () => {
      // PYLD-3656: cover the direct relationship combobox as well as the flyout filters.
      await gotoCreatePost({ page, postsURL })
      const combobox = page.locator('#field-relatedPost').getByRole('combobox')

      await combobox.focus()
      await combobox.press('ArrowDown')
      await expect(combobox).toHaveAttribute('aria-expanded', 'true')
      await expect(combobox).toHaveAttribute('aria-controls', /\S/)
      const listboxID = await combobox.getAttribute('aria-controls')
      const listbox = page.locator(`[id="${listboxID}"]`)
      const options = listbox.getByRole('option')

      await expect(listbox).toHaveRole('listbox')
      await expect(options.first()).toBeVisible()
      await expectOptionsToHaveAccessibleNames(options, { areUnique: true })
      for (const option of await options.all()) {
        const label = (await option.innerText()).trim()

        await expect(option).toHaveAccessibleName(label)
      }
      await expect(
        listbox.getByRole('option', { name: 'Example post two', exact: true }),
      ).toBeVisible()
    })

    test('should name version table per-page controls and options with their value and purpose', async () => {
      // PYLD-3712
      test.setTimeout(60000)
      for (const kind of ['collection', 'global'] as const) {
        const view = await openTableVersionHistory({ kind, page, postsURL, serverURL })
        const button = view.locator('.per-page').getByRole('button')
        const value = (await button.innerText()).trim()

        await expect(button).toHaveAccessibleName(`Show ${value} per page`)
        await button.click()
        const options = page.getByRole('menuitemradio')

        await expect(options.first()).toBeVisible()
        for (const option of await options.all()) {
          const limit = (await option.innerText()).match(/\d+/)?.[0]

          await expect(option).toHaveAccessibleName(`Show ${limit} per page`)
        }
        await page.keyboard.press('Escape')
        await expect(button).toBeFocused()
      }
    })
  })
  test.describe('4.1.3 Status Messages (AA)', () => {
    test(
      'should preview applied image edits and announce failures without saving',
      { tag: ['@media'] },
      async ({ browser: _browser }, testInfo) => {
        const dialog = await openEditImageDialog({ page, serverURL })
        const documentID = new URL(page.url()).pathname.split('/').pop()
        const before = await (await page.request.get(`${serverURL}/api/media/${documentID}`)).json()
        await dialog.getByRole('spinbutton', { name: 'Width', exact: true }).fill('5')
        await dialog.getByRole('spinbutton', { name: 'Height', exact: true }).fill('6')
        const apply = dialog.getByRole('button', { name: 'Apply Changes', exact: true })
        await apply.focus()
        await apply.press('Enter')
        await expect(dialog).toBeHidden()
        const preview = page.locator('.file-manager .file-preview__main img').first()
        await expect(preview).toHaveAttribute('src', /^blob:/)
        await expect
          .poll(() =>
            preview.evaluate((image: HTMLImageElement) => ({
              height: image.naturalHeight,
              width: image.naturalWidth,
            })),
          )
          .toEqual({ height: 6, width: 5 })
        const upload = page.locator('.file-manager').first()
        await expect(upload).toHaveAttribute('aria-busy', 'false')
        await expect(upload.getByRole('status')).toHaveText('Preview')
        const after = await (await page.request.get(`${serverURL}/api/media/${documentID}`)).json()
        expect(after._transforms).toEqual(before._transforms)
        expect(after.updatedAt).toEqual(before.updatedAt)
        const scan = await runAxeScan({
          include: ['.file-manager [role=status], .file-preview__main img'],
          page,
          testInfo,
        })
        expect(scan.violations).toHaveLength(0)

        await page.route('**/preview-file/**', (route) =>
          route.fulfill({ json: { errors: [{ message: 'Preview failed' }] }, status: 500 }),
        )
        try {
          await page.getByRole('button', { name: /edit image/i }).click()
          await dialog.getByRole('spinbutton', { name: 'Width', exact: true }).fill('4')
          await dialog.getByRole('button', { name: 'Apply Changes', exact: true }).click()
          await expect(dialog).toBeHidden()
          await expect(upload.getByRole('alert')).toContainText('problem previewing')
          await expect(upload).toHaveAttribute('aria-busy', 'false')
          const unsaved = await (
            await page.request.get(`${serverURL}/api/media/${documentID}`)
          ).json()
          expect(unsaved._transforms).toEqual(before._transforms)
        } finally {
          await page.unroute('**/preview-file/**')
        }
      },
    )

    test(
      'should preview repeated edits and clearing a crop before saving',
      { tag: ['@media'] },
      async () => {
        const dialog = await openEditImageDialog({ page, serverURL })
        const preview = page.locator('.file-manager .file-preview__main img').first()
        await dialog.getByRole('spinbutton', { name: 'Width', exact: true }).fill('500')
        await dialog.getByRole('spinbutton', { name: 'Height', exact: true }).fill('600')
        await dialog.getByRole('button', { name: 'Apply Changes', exact: true }).click()
        await expect(preview).toHaveAttribute('src', /^blob:/)
        await expect
          .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
          .toBe(500)

        await page.getByRole('button', { name: /edit image/i }).click()
        await dialog.getByRole('spinbutton', { name: 'Width', exact: true }).fill('800')
        await dialog.getByRole('button', { name: 'Apply Changes', exact: true }).click()
        await expect
          .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
          .toBe(800)

        await page.getByRole('button', { name: /edit image/i }).click()
        await dialog.getByRole('button', { name: 'Reset: Crop', exact: true }).click()
        await dialog.getByRole('button', { name: 'Apply Changes', exact: true }).click()
        await expect
          .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
          .toBe(1600)
        await page.getByRole('button', { name: /edit image/i }).click()
        const src = await preview.getAttribute('src')
        await dialog.getByRole('spinbutton', { name: 'Width', exact: true }).fill('700')
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(preview).toHaveAttribute('src', src!)
      },
    )

    test(
      'should expose a successful document save as a status without moving focus',
      { tag: ['@a11y-workflow', '@document-editing'] },
      async ({ page: workflowPage }) => {
        await prepareWorkflowPage({ page: workflowPage, serverURL })
        await withWorkflowPost({
          action: async ({ id, title }) => {
            const subtitle = workflowPage.getByLabel('Subtitle', { exact: true })
            const updatedValue = `${title} saved subtitle`

            await tabToWorkflowControl({ control: subtitle, page: workflowPage })
            await workflowPage.keyboard.type(updatedValue)
            const saveShortcut = await workflowPage.evaluate(() =>
              navigator.userAgent.includes('Mac OS X') ? 'Meta+s' : 'Control+s',
            )

            await workflowPage.keyboard.press(saveShortcut)
            const notifications = workflowPage.getByRole('region', { name: /notifications/i })
            const success = notifications
              .locator('[data-sonner-toast]')
              .filter({ hasText: /successfully/i })

            await expect(success).toBeVisible()
            await expect(success).toContainText(/updated|saved|published/i)
            await expectToastLiveRegion({ page: workflowPage, region: notifications })
            await expectPersistedWorkflowPost({
              id,
              draft: true,
              page: workflowPage,
              serverURL,
              subtitle: updatedValue,
              title,
            })
            await expect(
              subtitle,
              await workflowPage.evaluate(() => {
                const active = document.activeElement

                return `Focus after save: ${active?.tagName} ${active?.id || active?.getAttribute('aria-label') || ''}`
              }),
            ).toBeFocused()
            await workflowPage.reload()
            await expect(subtitle).toHaveValue(updatedValue)
          },
          page: workflowPage,
          postsURL,
          serverURL,
        })
      },
    )

    test('should announce dashboard widget moves using short positions instead of internal IDs', async () => {
      // pyld-3641
      await openDashboardEditor({ page, serverURL })
      await addCollectionQueryWidget({ page })
      const widget = await addCollectionQueryWidget({ page })
      const id = (await widget.getAttribute('data-slug'))!
      const drag = page
        .locator(`.widget[data-slug="${id}"]`)
        .getByRole('button', { name: 'Drag to reorder', exact: true })
      const status = page.getByRole('status').filter({ hasText: /order/i })

      const widgetsBefore = await page
        .locator('.widget[data-slug]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-slug')))
      const originalPosition = widgetsBefore.indexOf(id)

      await drag.focus()
      await drag.press('Space')
      await expect(page.locator('.drag-overlay')).toBeVisible()
      await expect(drag).toHaveAttribute('aria-pressed', 'true')
      await waitForKeyboardDragActivation({ page })
      await expect(status).toContainText(`Collection Query, Order: ${originalPosition + 1}`)
      await expect(status).not.toContainText(id)
      await drag.press('ArrowLeft')
      await expect(status).toContainText(/moved to.*Order: [1-9]\d*/i)
      if ((await status.textContent())!.endsWith(`Order: ${originalPosition + 1}`)) {
        await drag.press('ArrowLeft')
      }
      await expect(status).not.toContainText(new RegExp(`to.*Order: ${originalPosition + 1}$`))
      await expect(status).not.toContainText(id)
      const moveMessage = await status.textContent()

      await expect(status).toContainText(/^Move:/)
      await drag.press('Space')
      await expect(page.locator('.drag-overlay')).toHaveCount(0)
      await expect(status).toContainText(/moved to.*Order: [1-9]\d*/i)
      await expect(status).not.toHaveText(moveMessage!)
      await expect
        .poll(async () => {
          const order = await page
            .locator('.widget[data-slug]')
            .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-slug')))

          return order.indexOf(id)
        })
        .not.toBe(originalPosition)
      const widgetsAfter = await page
        .locator('.widget[data-slug]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-slug')))
      const finalPosition = widgetsAfter.indexOf(id)

      await expect(status).toContainText(new RegExp(`moved to.*Order: ${finalPosition + 1}$`))
      await expect(status).not.toContainText(/^Move:/)
      await expect(status).not.toContainText(id)
      await drag.focus()
      await drag.press('Space')
      await expect(page.locator('.drag-overlay')).toBeVisible()
      await expect(drag).toHaveAttribute('aria-pressed', 'true')
      await waitForKeyboardDragActivation({ page })
      await expect(status).toContainText(/^Move:/)
      await drag.press('Escape')
      await expect(status).toHaveText(`Cancel: Collection Query, Order: ${finalPosition + 1}`)
      const widgetsAfterCancel = await page
        .locator('.widget[data-slug]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-slug')))

      expect(widgetsAfterCancel).toEqual(widgetsAfter)
      await expect(status).not.toContainText(id)
    })

    test('should expose list updates through a status after filters grouping and columns change', async () => {
      // pyld-3785
      await gotoPostsList({ page, postsURL })
      const status = page.locator('.collection-list__search-status')
      const expectAnnouncementUpdate = async ({
        action,
        expected,
      }: {
        action: () => Promise<unknown>
        expected: RegExp
      }) => {
        await expect(status).toHaveRole('status')
        const observation = await status.evaluateHandle((element) => {
          const messages: string[] = []
          const observer = new MutationObserver(() => {
            const message = element.textContent?.trim()

            if (message) {
              messages.push(message)
            }
          })

          observer.observe(element, { characterData: true, childList: true, subtree: true })
          return { messages, observer }
        })

        try {
          await action()
          await expect
            .poll(() => observation.evaluate(({ messages }) => messages))
            .toContainEqual(expect.stringMatching(expected))
        } finally {
          await observation.evaluate(({ observer }) => observer.disconnect())
          await observation.dispose()
        }
      }
      const filters = await openPostsFilter({ page, postsURL })

      await selectInput({
        multiSelect: false,
        option: 'Title',
        page,
        selectLocator: filters.locator('.condition__field'),
      })
      await selectInput({
        multiSelect: false,
        option: 'equals',
        page,
        selectLocator: filters.locator('.condition__operator'),
      })
      await expectAnnouncementUpdate({
        action: () => filters.locator('input').last().fill('No matching other comp post'),
        expected: /0.*Posts/i,
      })
      await expect(page.locator('.no-results__title')).toBeVisible()
      await gotoPostsList({ page, postsURL })
      await expectAnnouncementUpdate({
        action: () => addGroupBy(page, { fieldLabel: 'Title', fieldPath: 'title' }),
        expected: /3.*Posts/i,
      })
      await expect(page.locator('table')).toHaveCount(3)
      await gotoPostsList({ page, postsURL })
      const columns = await openTableColumns({ page, postsURL })
      const title = columns.getByRole('checkbox', { name: 'Title', exact: true })

      try {
        await expectAnnouncementUpdate({ action: () => title.click(), expected: /3.*Posts/i })
      } finally {
        if (!(await title.isChecked())) {
          await title.click()
        }
      }
    })

    test('should translate row drag names instructions and announcements into Spanish', async () => {
      const cookies = (await page.context().cookies()).filter(({ name }) => name === 'payload-lng')

      try {
        await page.context().addCookies([{ name: 'payload-lng', url: serverURL, value: 'es' }])
        await gotoCreatePost({ page, postsURL })
        const field = page.locator('#field-customLabelRows')

        await field.locator('.array-field__add-row').click()
        await field.locator('.array-field__add-row').click()
        await field.getByRole('button', { name: /contraer todo/i }).click()
        const handle = field.getByRole('button', {
          name: 'Arrastre para reordenar Featured item 1',
          exact: true,
        })
        const status = page.getByRole('status')

        await expect(handle).toHaveAccessibleDescription(
          'Pulse Space o Enter para recoger una fila. Use las flechas para moverla. Con VoiceOver, desactive Quick Nav y use Command + las flechas. Pulse Space o Enter para soltarla, o Escape para cancelar.',
        )
        await handle.focus()
        await page.keyboard.press('Space')
        await expect(status.filter({ hasText: /recogido/ })).toHaveText(
          'Featured item 1 recogido. Posición 1 de 2.',
        )
        await waitForKeyboardDragActivation({ page })
        await page.keyboard.press('ArrowDown')
        await expect(status.filter({ hasText: /Mover abajo/ })).toHaveText(
          'Featured item 1: Mover abajo. Posición 2 de 2.',
        )
        await page.keyboard.press('Space')
        await expect(status.filter({ hasText: /soltado/ })).toHaveText(
          'Featured item 1 soltado. Posición 2 de 2.',
        )
      } finally {
        await page.keyboard.press('Escape')
        await page.context().clearCookies({ name: 'payload-lng' })
        await page.context().addCookies(cookies)
        await page.goto(postsURL.create)
      }
    })

    test('should announce image and ARIA row labels while ignoring decorative text', async () => {
      await gotoCreatePost({ page, postsURL })
      const field = page.locator('#field-customLabelRows')

      await field.locator('.array-field__add-row').click()
      await field.locator('.array-field__add-row').click()
      const rows = field.locator('.array-field__row')

      await expect(rows).toHaveCount(2)
      await field.getByRole('button', { name: /collapse all/i }).click()
      const first = rows
        .first()
        .getByRole('button', { name: 'Drag to reorder Featured item 1', exact: true })
      const status = page.getByRole('status')

      await first.focus()
      await page.keyboard.press('Space')
      await expect(status.filter({ hasText: /picked up/i })).toHaveText(
        'Featured item 1 picked up. Position 1 of 2.',
      )
      await waitForKeyboardDragActivation({ page })
      await page.keyboard.press('ArrowDown')
      await expect(status.filter({ hasText: /move down/i })).toHaveText(
        'Featured item 1: Move Down. Position 2 of 2.',
      )
      await page.keyboard.press('Escape')
      await expect(status.filter({ hasText: /cancelled/i })).toContainText('Featured item 1')
      const second = rows
        .nth(1)
        .getByRole('button', { name: 'Drag to reorder Featured item 2', exact: true })

      await second.focus()
      await page.keyboard.press('Space')
      await expect(status.filter({ hasText: /picked up/i })).toHaveText(
        'Featured item 2 picked up. Position 2 of 2.',
      )
      await waitForKeyboardDragActivation({ page })
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Space')
      await expect(status.filter({ hasText: /dropped/i })).toContainText('Featured item 2')
      await expect(status.filter({ hasText: /dropped/i })).not.toContainText('Decorative')
    })

    test('should announce confirmations during continuous upload progress without repeating the filename', async () => {
      await captureToastNotifications({ page })
      await page.goto(`${postsURL.admin}/status-messages`)
      try {
        await page.getByRole('button', { name: 'Show updating toast and confirmation' }).click()
        await expect
          .poll(
            () =>
              page.evaluate(
                () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
              ),
            { timeout: 2500 },
          )
          .toContain('Background confirmation')
        await expect(
          page.locator('[data-sonner-toast]').filter({ hasText: 'Uploading review file' }),
        ).toContainText(/(?:[5-9]|[1-9]\d)%/)
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements.filter(
                  (message) => message === 'Uploading review file',
                ).length,
            ),
          )
          .toBe(1)
      } finally {
        await page.getByRole('button', { name: 'Stop toast updates' }).click()
      }
    })

    test('should keep the toast close button accessible with its live announcements off', async () => {
      await page.goto(`${postsURL.admin}/status-messages`)
      await page.getByRole('button', { name: 'Show action toast' }).click()
      const region = page.getByRole('region', { name: 'Notifications alt+T' })
      const close = region.getByRole('button', { name: 'Close toast', exact: true })

      await expect(region).toHaveAttribute(
        'aria-live',
        await page.evaluate(() =>
          typeof (document as { ariaNotify?: unknown } & Document).ariaNotify === 'function'
            ? 'off'
            : 'polite',
        ),
      )
      await expect(close).toHaveAttribute('aria-live', 'off')
      await expect(close).toBeVisible()
      await expect
        .poll(async () => {
          const snapshot = await page.locator('body').ariaSnapshot()
          return (snapshot.match(/Action notification/g) ?? []).length
        })
        .toBe(1)
      await close.focus()
      await expect(close).toBeFocused()
      await close.press('Enter')
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    })

    test('should expose toast actions and descriptions in the native live region', async () => {
      await captureToastNotifications({ page })
      await page.goto(`${postsURL.admin}/status-messages`)
      await page.getByRole('button', { name: 'Show action toast' }).click()
      const announcement = page.getByRole('region', { name: 'Notifications alt+T' })

      await expect(announcement).toHaveAttribute('aria-live', 'off')
      await expect(announcement).toContainText('Action notification')
      await expect(announcement).toContainText('Action description')
      await expect(announcement).toContainText('Undo change')
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
          ),
        )
        .toEqual(['Action notification Action description Undo change'])
      await page.getByRole('button', { name: 'Undo change', exact: true }).click()
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    })

    test('should preserve accessible names and controls in the native toast content', async () => {
      // Exact spontaneous speech remains a manual AT check; this guards the native content and controls.
      await captureToastNotifications({ page })
      await page.goto(`${postsURL.admin}/status-messages`)
      await page.getByRole('button', { name: 'Show custom toast' }).click()
      const announcement = page.getByRole('region', { name: 'Notifications alt+T' })

      await expect(announcement).toHaveAttribute('aria-live', 'off')
      await expect(announcement).toContainText('Custom notification')
      await expect(announcement.getByRole('img', { name: 'Upload complete' })).toBeVisible()
      await expect(announcement.getByRole('button', { name: 'Retry upload' })).toBeVisible()
      await expect(announcement).toContainText('View details')
      await expect(announcement.getByRole('button', { name: 'Download file' })).toBeVisible()
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
          ),
        )
        .toEqual(['Custom notification Upload complete Retry upload View details Download file'])
      await page.getByRole('button', { name: 'Retry upload' }).focus()
      await expect(page.getByRole('button', { name: 'Retry upload' })).toBeFocused()
      await page.getByRole('link', { name: 'View details' }).focus()
      await expect(page.getByRole('link', { name: 'View details' })).toBeFocused()
    })

    test('should retain both rapid toast messages in the native live region', async () => {
      await captureToastNotifications({ page })
      await page.goto(`${postsURL.admin}/status-messages`)
      await page.getByRole('button', { name: 'Show rapid toasts' }).click()
      const region = page.getByRole('region', { name: 'Notifications alt+T' })

      await expect(region).toHaveAttribute(
        'aria-live',
        await page.evaluate(() =>
          typeof (document as { ariaNotify?: unknown } & Document).ariaNotify === 'function'
            ? 'off'
            : 'polite',
        ),
      )
      await expect(region.locator('[data-sonner-toast]')).toHaveCount(2)
      await expect(region).toContainText('First rapid notification')
      await expect(region).toContainText('Second rapid notification')
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
          ),
        )
        .toEqual(['First rapid notification', 'Second rapid notification'])
    })

    test('should expose promise toast completion in the native live region', async () => {
      await captureToastNotifications({ page })
      await page.goto(`${postsURL.admin}/status-messages`)
      await page.getByRole('button', { name: 'Start upload' }).click()
      await expect(page.getByRole('region', { name: 'Notifications alt+T' })).toHaveText(
        'Uploading file',
      )
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
          ),
        )
        .toEqual(['Uploading file'])
      await page.getByRole('button', { name: 'Finish upload' }).click()
      await expect(page.getByRole('region', { name: 'Notifications alt+T' })).toHaveText(
        'File uploaded',
      )
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(1)
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
          ),
        )
        .toEqual(['Uploading file', 'File uploaded'])
    })

    test(
      'should keep the unsaved toast close control accessible and operable',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3669: control operation only; spontaneous close-label speech remains open.
        await gotoFirstPost({ page, postsURL, serverURL })
        await page.locator('#field-title').fill('Unsaved toast control regression')
        await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
        await page.locator('#copy-locale-data__button').click()
        const notification = page.locator('[data-sonner-toast]').filter({ hasText: /unsaved/i })
        const close = notification.getByRole('button', { name: 'Close toast', exact: true })

        await expect(notification).toBeVisible()
        await expectToastLiveRegion({
          page,
          region: page.getByRole('region', { name: 'Notifications alt+T' }),
        })
        await expect(close).toHaveAttribute('aria-live', 'off')
        await close.focus()
        await expect(close).toBeFocused()
        await close.press('Enter')
        await expect(notification).toBeHidden()
      },
    )

    test('should give a default toast six seconds before automatic dismissal', async () => {
      // Additional coverage for PYLD-3580; extra reading time does not guarantee virtual cursor persistence.
      await gotoFirstPost({ page, postsURL, serverURL })
      await page.locator('#field-title').fill('Persistent toast regression')
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await page.locator('#copy-locale-data__button').click()
      const notification = page.locator('[data-sonner-toast]').filter({ hasText: /unsaved/i })

      await expect(notification).toBeVisible()
      await page.mouse.move(0, 0)
      // The default must outlast the former four-second timeout without hover or DOM focus.
      await page.waitForTimeout(5000)
      await expect(notification).toBeVisible()
      await expect(notification).toBeHidden({ timeout: 5000 })
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: /unsaved/i })).toHaveCount(
        0,
      )
    })

    test('should expose global API depth stepper changes as a status', async () => {
      // Additional coverage for PYLD-3618; actual speech is tested in screen-reader.spec.ts.
      await page.goto(
        formatAdminURL({ adminRoute: '/admin', path: '/globals/menu/api', serverURL }),
      )
      const depth = page.getByRole('spinbutton', { name: 'Depth', exact: true })
      const initialDepth = Number(await depth.inputValue())
      const field = page.locator('.field-type.number').filter({ has: depth })

      for (const { name, value } of [
        { name: 'Increment', value: initialDepth + 1 },
        { name: 'Decrement', value: initialDepth },
      ]) {
        const stepper = field.getByRole('button', { name, exact: true })
        await stepper.focus()
        await stepper.press('Enter')
        await expect(depth).toHaveValue(String(value))
        await expect(stepper).toBeFocused()
        await expect
          .soft(page.getByRole('status').filter({ hasText: new RegExp(`Depth: ${value}\\b`) }))
          .toBeVisible()
      }
    })

    for (const hasNativeAnnouncements of [true, false]) {
      test(
        `should expose preview loading without moving focus (${hasNativeAnnouncements ? 'native' : 'fallback'})`,
        { tag: ['@document-editing'] },
        async ({ browser }) => {
          const context = await browser.newContext({
            storageState: await page.context().storageState(),
          })
          const previewPage = await context.newPage()
          if (hasNativeAnnouncements) {
            await captureToastNotifications({ page: previewPage })
          } else {
            await context.addInitScript(() => {
              Object.defineProperty(document, 'ariaNotify', {
                configurable: true,
                value: undefined,
              })
            })
          }
          // PYLD-3724
          let releasePreview: () => void = () => {}
          const pendingPreview = new Promise<void>((resolve) => {
            releasePreview = resolve
          })

          const preferenceURL = formatAdminURL({
            apiRoute: '/api',
            path: '/payload-preferences/collection-posts',
            serverURL,
          })
          const previousPreference = await (await previewPage.request.get(preferenceURL)).json()

          try {
            const resetPreference = await previewPage.request.post(preferenceURL, {
              data: { value: { ...previousPreference.value, editViewType: 'default' } },
            })

            expect(resetPreference.ok()).toBe(true)
            await gotoFirstPost({ page: previewPage, postsURL, serverURL })
            const trigger = previewPage.locator('#live-preview-toggler')

            await expect(previewPage.locator('.live-preview-window iframe')).toHaveCount(0)
            await previewPage.route('**/preview/**', async (route) => {
              await pendingPreview
              await route.fulfill({
                body: '<html><body>Preview ready</body></html>',
                contentType: 'text/html',
              })
            })
            await trigger.focus()
            const savedPreference = previewPage.waitForResponse(
              (response) =>
                response.url() === preferenceURL && response.request().method() === 'POST',
            )

            await trigger.press('Enter')
            expect((await savedPreference).ok()).toBe(true)
            const loading = previewPage.locator('.live-preview-window .iframe-loader__loading')
            await expect(loading).toBeVisible()
            await expect(loading).toContainText(/loading/i)
            await expect(trigger).toBeFocused()
            const status = previewPage.locator('.live-preview-loading-status')
            if (hasNativeAnnouncements) {
              await expect
                .poll(() =>
                  previewPage.evaluate(
                    () =>
                      (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
                  ),
                )
                .toContain('Live Preview: Loading')
              await expect(status).toBeEmpty()
            } else {
              await expect(status).toHaveAttribute('role', 'status')
              await expect(status).toHaveAttribute('aria-live', 'polite')
              await expect(status).toHaveText('Live Preview: Loading')
            }
            releasePreview()
            await expect(loading).toBeHidden()
            await expect(status).toBeEmpty()
            await expect(trigger).toBeFocused()
          } finally {
            releasePreview()
            await previewPage.unrouteAll({ behavior: 'wait' })
            const restoredPreference = await previewPage.request.post(preferenceURL, {
              data: { value: previousPreference.value ?? {} },
            })

            expect(restoredPreference.ok()).toBe(true)
            await context.close()
          }
        },
      )
    }

    test(
      'should expose successful Copy to locale as a live status',
      { tag: ['@document-editing'] },
      async () => {
        // PYLD-3686
        const apiURL = formatAdminURL({ apiRoute: '/api', path: '/posts', serverURL })
        const response = await page.request.post(apiURL, {
          data: { title: 'Disposable locale copy regression' },
        })
        expect(response.ok()).toBe(true)
        const { doc } = await response.json()

        try {
          await page.goto(`${postsURL.list}/${doc.id}?locale=en`)
          await waitForFormReady(page)
          await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
          await page.locator('#copy-locale-data__button').click()
          const drawer = page.locator('#copy-locale')
          const combobox = drawer.locator('#field-toLocale input[role="combobox"]')

          await combobox.press('ArrowDown')
          await page.getByRole('option', { name: 'Spanish', exact: true }).click()
          await drawer.getByRole('button', { name: 'Copy', exact: true }).click()
          await expect(page).toHaveURL(/locale=es/)
          await expect(drawer).toBeHidden()
          const notifications = page.getByRole('region', { name: 'Notifications alt+T' })

          await expectToastLiveRegion({ page, region: notifications })
          await expect(
            notifications
              .locator('[data-sonner-toast]')
              .filter({ hasText: /copied|copy.*success/i }),
          ).toBeVisible()
        } finally {
          const cleanup = await page.request.delete(`${apiURL}/${doc.id}?trash=true`)
          expect(cleanup.ok()).toBe(true)
          // Reset the locale preference as well as deleting the copied data.
          await page.goto(`${postsURL.list}?locale=en`)
          await expect(page.locator('.localizer')).toContainText('en')
        }
      },
    )

    test(
      'should expose the password error when a login password is cleared',
      { tag: ['@sign-in', '@auth'] },
      async ({ browser }) => {
        // PYLD-3612
        const loginPage = await browser.newPage({ extraHTTPHeaders: { DisableAutologin: 'true' } })

        try {
          await captureToastNotifications({ page: loginPage })
          await loginPage.goto(formatAdminURL({ adminRoute: '/admin', path: '/login', serverURL }))
          await loginPage.locator('#field-email').fill('dev@payloadcms.com')
          const password = loginPage.locator('#field-password')
          const error = loginPage.locator('.field-error')
          const announcement = loginPage.locator('.password [role="alert"]')

          await expect(announcement).toBeAttached()
          await expect(announcement).toBeEmpty()

          // Validation appears only after a submission; the report omits this prerequisite.
          await loginPage.getByRole('button', { name: 'Login', exact: true }).click()
          await expect(error).toBeVisible()
          await password.fill('test')
          await expect(error).toBeHidden()
          await password.fill('')
          await expect(error).toBeVisible()
          await expect(error).toContainText(/required/i)
          const message = (await error.innerText()).trim()

          await expect
            .poll(() =>
              loginPage.evaluate(
                () => (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements,
              ),
            )
            .toContain(message)
          await expect(announcement).toBeEmpty()
        } finally {
          await loginPage.close()
        }
      },
    )

    test('should expose Add Widget search result changes without moving focus', async () => {
      // PYLD-3593
      const { drawer, trigger } = await openWidgetDrawer({ page, serverURL })
      await trigger.click()
      const search = drawer.getByRole('textbox')
      const cards = drawer.locator('.items-drawer__item')

      await expect(cards.first()).toBeVisible()
      const label = (await cards.first().innerText()).trim()
      for (const query of [label, 'no-such-widget-accessibility', '']) {
        await search.fill(query)
        if (query === label || query === '') {
          await expect(cards.first()).toContainText(label)
        } else {
          await expect(cards).toHaveCount(0)
        }
        await expect(search).toBeFocused()
        const count = await cards.count()
        await expect(drawer.getByRole('status')).toHaveText(
          query ? `Results found for “${query}”: ${count}.` : `Found ${count}`,
        )
      }
    })

    test('should announce folder search results and clear status without moving focus', async () => {
      const sidebar = await openNavigationFolders({ page, serverURL })
      const search = sidebar.getByRole('textbox')
      const status = sidebar.getByRole('status')

      await expect(status).toBeEmpty()
      await search.fill('no-such-navigation-folder')
      await search.press('Enter')
      await expect(status).toContainText('No results for "no-such-navigation-folder"')
      await expect(search).toBeFocused()
      await search.fill('Accessibility child folder')
      await expect(status).toContainText('No results for "no-such-navigation-folder"')
      const originalURL = page.url()

      await search.press('Enter')
      await expect(status).toHaveText('Found 1')
      await expect(sidebar.locator('.hierarchy-search-results__list')).toContainText(
        'Accessibility child folder',
      )
      await expect(search).toBeFocused()
      await expect(page).toHaveURL(originalURL)
      await sidebar.getByRole('button', { name: 'Clear search', exact: true }).click()
      await expect(status).toBeEmpty()
      await expect(sidebar.getByRole('tree')).toBeVisible()
    })

    test(
      'should announce completed collection searches',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async () => {
        await page.clock.install()
        await page.goto(`${postsURL.list}?groupBy=&search=`)
        const search = page.locator('#search-filter-input')
        const status = page.locator('.collection-list__search-status')

        await expect(status).toHaveAttribute('role', 'status')
        await expect(status).toBeEmpty()
        await search.fill('no-matching-accessibility-result')
        await expect(status).toHaveText('Results found for “no-matching-accessibility-result”: 0.')
        await expect(search).toBeFocused()
        const previousMessage = await status.locator('span').elementHandle()

        let releaseResponse!: () => void
        const responseGate = new Promise<void>((resolve) => {
          releaseResponse = resolve
        })
        let hasPendingRequest = false
        const routePattern = (url: URL) =>
          url.pathname === new URL(postsURL.list).pathname ||
          (url.pathname.startsWith('/_serverFn/') &&
            Boolean(url.searchParams.get('payload')?.includes('"collections/posts"')))

        await page.route(routePattern, async (route) => {
          hasPendingRequest = true
          await responseGate
          await route.continue()
        })
        try {
          await page.clock.pauseAt(new Date())
          await search.fill('another-no-matching-accessibility-result')
          await expect(status).toBeEmpty()
          await page.clock.resume()
          await expect.poll(() => hasPendingRequest).toBe(true)
          await expect(status).toBeEmpty()
          releaseResponse()
          await expect(status).toHaveText(
            'Results found for “another-no-matching-accessibility-result”: 0.',
          )
          expect(await previousMessage.evaluate((element) => element.isConnected)).toBe(false)
        } finally {
          await page.clock.resume()
          releaseResponse()
          await page.unrouteAll({ behavior: 'wait' })
        }
        await search.fill('')
        await expect(status).toHaveText('Search cleared.')
        await expect(search).toBeFocused()
        await addGroupBy(page, {
          fieldLabel: 'Accessibility Select',
          fieldPath: 'accessibilitySelect',
        })
        await expect(status).toHaveText(/^\d+ Posts?$/)
        await page.keyboard.press('Escape')
        await clearGroupBy(page)
        await expect(status).toHaveText(/^\d+ Posts?$/)
        await page.keyboard.press('Escape')
        try {
          await search.fill('third version')
          await expect(status).toHaveText('Results found for “third version”: 1.')
          await expect(page.getByRole('status').filter({ hasText: /\S/ })).toHaveCount(1)
          await expect(search).toBeFocused()
          await search.fill('Example')
          await expect(status).toHaveText(/Results found for “Example”: \d+\./)
          for (const groupBy of ['accessibilitySelect', '']) {
            let releaseGrouping!: () => void
            let isGroupingPending = false
            const groupingGate = new Promise<void>((resolve) => {
              releaseGrouping = resolve
            })
            await page.route(routePattern, async (route) => {
              isGroupingPending = true
              await groupingGate
              await route.continue()
            })
            try {
              const { groupByContent } = await openGroupBy(page)
              if (groupBy) {
                await groupByContent.locator('.group-by-control__select-trigger').first().click()
                await page
                  .locator('.popup-button-list .popup-button-list__button')
                  .filter({ hasText: /^Accessibility Select$/ })
                  .click()
              } else {
                await groupByContent.getByRole('button', { name: 'Clear', exact: true }).click()
              }
              await expect.poll(() => isGroupingPending).toBe(true)
              await expect(status).toBeEmpty()
              releaseGrouping()
              await expect(status).toHaveText(/^\d+ Posts?$/)
            } finally {
              releaseGrouping()
              await page.unrouteAll({ behavior: 'wait' })
            }
            await page.keyboard.press('Escape')
          }
        } finally {
          await page.goto(`${postsURL.list}?groupBy=&search=`)
          await expect(search).toHaveValue('')
        }
      },
    )

    test(
      'should expose and dismiss a failed drawer submission notification',
      { tag: ['@document-editing', '@relationships'] },
      async () => {
        const drawer = await openRelationshipCreationDrawer({ page, postsURL })

        await page.route('**/api/posts*', async (route) => {
          if (route.request().method() === 'POST') {
            await route.fulfill({
              body: JSON.stringify({ errors: [{ message: 'Review the document before saving.' }] }),
              contentType: 'application/json',
              status: 400,
            })
          } else {
            await route.continue()
          }
        })
        try {
          await drawer.getByRole('button', { name: /publish in english/i }).click()
          const notification = page.locator('[data-sonner-toast]').filter({
            hasText: 'Review the document before saving.',
          })

          await expect(notification).toBeVisible()
          await expect(drawer).toBeVisible()
          await expect(notification.getByRole('button', { name: /close toast/i })).toBeVisible()
          const close = notification.getByRole('button', { name: /close toast/i })

          await close.focus()
          await expect(close).toBeFocused()
          await close.press('Enter')
          await expect(notification).toBeHidden()
          await expect(drawer).toBeVisible()
        } finally {
          await page.unrouteAll({ behavior: 'wait' })
        }
      },
    )

    test('should pause trash-toast dismissal while its close button has keyboard focus', async () => {
      test.fixme(
        true,
        'PYLD-3580: unpatched Sonner still dismisses keyboard-focused toasts; fix deferred.',
      )
      // PYLD-3580: DOM-focus persistence; virtual-cursor-only persistence needs separate AT verification.
      const apiURL = formatAdminURL({ apiRoute: '/api', path: '/posts', serverURL })
      const response = await page.request.post(apiURL, {
        data: { title: 'Toast keyboard-focus persistence regression' },
      })

      expect(response.ok()).toBe(true)
      const { doc } = await response.json()

      try {
        await gotoPostsList({ page, postsURL })
        const row = page.locator('tbody tr').filter({ hasText: doc.title })

        await row.locator('.cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()
        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        const notification = page
          .locator('[data-sonner-toast]')
          .filter({ hasText: /moved to trash/i })
        const close = notification.getByRole('button', { name: 'Close toast', exact: true })

        await expect(notification).toBeVisible()
        await page.mouse.move(0, 0)
        await close.focus()
        await expect(close).toBeFocused()
        // Real elapsed time must exceed the six-second default while keyboard focus remains inside.
        await page.waitForTimeout(7000)
        await expect(notification).toBeVisible()
        await expect(close).toBeFocused()
        await page.locator('#search-filter-input').focus()
        await expect(close).not.toBeFocused()
        await expect(notification).toBeHidden({ timeout: 7000 })
      } finally {
        const cleanup = await page.request.delete(`${apiURL}/${doc.id}?trash=true`)

        expect(cleanup.ok()).toBe(true)
      }
    })

    test('should announce collection bulk-trash messages without hovering', async () => {
      const apiURL = formatAdminURL({ apiRoute: '/api', path: '/posts', serverURL })
      const response = await page.request.post(apiURL, {
        data: { title: 'Collection toast verification' },
      })
      expect(response.ok()).toBe(true)
      const { doc } = await response.json()

      try {
        await captureToastNotifications({ page })
        await gotoPostsList({ page, postsURL })
        await page
          .getByRole('row')
          .filter({ hasText: 'Collection toast verification' })
          .getByRole('checkbox')
          .check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()
        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await page.mouse.move(0, 0)
        await expect
          .poll(() =>
            page.evaluate(() =>
              (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements.filter(
                (message) => /moved to trash/i.test(message),
              ),
            ),
          )
          .toHaveLength(1)
        const notification = page
          .locator('[data-sonner-toast]')
          .filter({ hasText: /moved to trash/i })
        await expect(notification).toBeVisible()
        await expect(notification.getByRole('button', { name: /close toast/i })).toBeVisible()
      } finally {
        const cleanup = await page.request.delete(`${apiURL}/${doc.id}?trash=true`)
        expect(cleanup.ok()).toBe(true)
      }
    })

    test('should retain the toast live-region fallback when native announcements are unavailable', async ({
      browser,
    }) => {
      const context = await browser.newContext({
        storageState: await page.context().storageState(),
      })
      try {
        await context.addInitScript(() => {
          Object.defineProperty(Document.prototype, 'ariaNotify', {
            configurable: true,
            value: undefined,
          })
        })
        const fallbackPage = await context.newPage()
        await initPage({ page: fallbackPage, serverURL })
        await fallbackPage.goto(`${postsURL.admin}/status-messages`)
        await fallbackPage.getByRole('button', { name: 'Show action toast' }).click()
        const region = fallbackPage.getByRole('region', { name: 'Notifications alt+T' })
        await expect(region).toHaveAttribute('aria-live', 'polite')
        await expect(region).toContainText('Action notification')
        await expect(region.getByRole('button', { name: 'Undo change' })).toBeVisible()
      } finally {
        await context.close()
      }
    })

    test('should announce the trash confirmation after returning to the collection list', async () => {
      // PYLD-3580: exercise the reported action and its route transition.
      const apiURL = formatAdminURL({ apiRoute: '/api', path: '/posts', serverURL })
      const response = await page.request.post(apiURL, {
        data: { title: 'Disposable trash announcement' },
      })

      expect(response.ok()).toBe(true)
      const { doc } = await response.json()

      try {
        await captureToastNotifications({ page })
        await page.goto(`${postsURL.list}/${doc.id}`)
        await waitForFormReady(page)
        await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
        await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
        await page
          .getByRole('alertdialog')
          .filter({ has: page.getByRole('heading', { name: 'Confirm deletion', exact: true }) })
          .locator('[data-dialog-action="confirm"]')
          .click()
        const notification = page
          .locator('[data-sonner-toast]')
          .filter({ hasText: /moved to trash/i })

        await expect(page).toHaveURL((url) => url.pathname === new URL(postsURL.list).pathname)
        await expect(notification).toBeVisible()
        await expect
          .poll(() =>
            page.evaluate(() =>
              (window as unknown as { toastAnnouncements: string[] }).toastAnnouncements.filter(
                (message) => /moved to trash/i.test(message),
              ),
            ),
          )
          .toHaveLength(1)
        await notification.getByRole('button', { name: /close toast/i }).click()
        await expect(notification).toHaveCount(0)
      } finally {
        const cleanup = await page.request.delete(`${apiURL}/${doc.id}?trash=true`)
        expect(cleanup.ok()).toBe(true)
      }
    })

    test('should disable close-control live announcements for the unsaved toast', async () => {
      // Additional coverage for PYLD-3669; spoken output is tested in screen-reader.spec.ts.
      await gotoFirstPost({ page, postsURL, serverURL })
      await page.locator('#field-title').fill('Unsaved toast announcement regression')
      await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
      await page.locator('#copy-locale-data__button').click()
      const notification = page.locator('[data-sonner-toast]').filter({ hasText: /unsaved/i })
      const announcement = page.getByRole('region', { name: 'Notifications alt+T' })

      await expect(notification).toBeVisible()
      await expect(announcement).toBeAttached()
      await expect(announcement).toHaveAttribute(
        'aria-live',
        await page.evaluate(() =>
          typeof (document as { ariaNotify?: unknown } & Document).ariaNotify === 'function'
            ? 'off'
            : 'polite',
        ),
      )
      await expect(notification.getByRole('button', { name: /close toast/i })).toHaveAttribute(
        'aria-live',
        'off',
      )
      await expect(notification.getByRole('button', { name: /close toast/i })).toBeVisible()
    })

    test('should retain search result announcements while using native Mac Chrome option focus', async ({
      browser,
    }) => {
      const context = await browser.newContext({
        storageState: await page.context().storageState(),
      })
      const macPage = await context.newPage()

      try {
        await macPage.addInitScript(() => {
          Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' })
          Object.defineProperty(navigator, 'userAgentData', {
            configurable: true,
            value: undefined,
          })
          if (!('chrome' in window)) {
            Object.defineProperty(window, 'chrome', { configurable: true, value: {} })
          }
        })
        await macPage.goto(`${postsURL.create}?locale=en`)
        await waitForFormReady(macPage)
        const field = macPage.locator('#field-accessibilitySelect')
        const combobox = field.getByRole('combobox')
        const log = field.locator('[role="log"]')

        await combobox.click()
        await expect(combobox).toHaveAttribute('aria-activedescendant', /option/)
        await combobox.fill('no-matching-option-92841')
        await expect(macPage.locator('.rs__menu')).toHaveText('No options')
        await expect(log).toHaveAttribute('aria-live', 'polite')
        await expect(log).not.toHaveAttribute('aria-hidden', 'true')
        expect(await log.ariaSnapshot()).toContain(
          '0 results available for search term no-matching-option-92841',
        )
        await combobox.fill('Value')
        await expect
          .poll(async () => log.ariaSnapshot())
          .toContain('2 results available for search term Value')
        await expect(log.locator('[id="aria-focused"]')).toHaveAttribute('aria-hidden', 'true')
        await combobox.press('ArrowDown')
        await expect(combobox).toHaveAttribute('aria-activedescendant', /option/)
        await combobox.press('Enter')
        expect(await log.ariaSnapshot()).toMatch(/selected/i)
        const multiField = macPage.locator('#field-accessibilitySortableSelect')
        const multiInput = multiField.getByRole('combobox')
        const multiLog = multiField.locator('[role="log"]')

        await multiInput.click()
        await expect(macPage.locator('.rs__menu')).toHaveText('No options')
        await expect(multiInput).not.toHaveAttribute('aria-activedescendant', /option/)
        await expect(multiLog.locator('[id="aria-results"]')).not.toHaveAttribute(
          'aria-hidden',
          'true',
        )
        await expect.poll(async () => multiLog.ariaSnapshot()).toContain('0 results available')
        await multiInput.press('Escape')
        await multiInput.press('ArrowLeft')
        await expect.poll(async () => multiLog.ariaSnapshot()).toMatch(/value Value Two focused/i)
        await multiInput.press('Backspace')
        await expect.poll(async () => multiLog.ariaSnapshot()).toMatch(/Value Two, deselected/i)
        await multiInput.click()
        const unselected = macPage.getByRole('option', { name: 'Value Two', exact: true })

        await unselected.hover()
        await expect(unselected).toHaveClass(/rs__option--is-focused/)
        await expect(unselected).toHaveAttribute('aria-selected', 'false')
        await expect(multiField.locator('.rs__multi-value')).toHaveCount(1)
        await unselected.click()
        await expect(multiField.locator('.rs__multi-value')).toHaveCount(2)
      } finally {
        await context.close()
      }
    })

    test('should expose the highlighted locale natively on Mac when opening an empty or selected field', async ({
      browser,
    }) => {
      const context = await browser.newContext({
        storageState: await page.context().storageState(),
      })
      const macPage = await context.newPage()

      try {
        await macPage.addInitScript(() => {
          Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' })
          Object.defineProperty(navigator, 'userAgentData', {
            configurable: true,
            value: undefined,
          })
        })
        const drawer = await openCopyToLocaleDrawer({ page: macPage, postsURL, serverURL })
        const combobox = drawer.locator('#field-toLocale input[role="combobox"]')
        const spanish = macPage.getByRole('option', { name: 'Spanish', exact: true })
        const french = macPage.getByRole('option', { name: 'French', exact: true })

        await combobox.focus()
        await combobox.press('Space')
        await expect(spanish).toHaveClass(/rs__option--is-focused/)
        await expect(combobox).toHaveAttribute(
          'aria-activedescendant',
          (await spanish.getAttribute('id'))!,
        )
        await expect(spanish).toHaveAttribute('aria-selected', 'true')
        await combobox.press('Enter')
        await expect(combobox).not.toHaveAttribute('aria-activedescendant', /.+/)
        await drawer.getByRole('checkbox').focus()
        await combobox.focus()
        await combobox.press('Space')
        await expect(combobox).toHaveAttribute(
          'aria-activedescendant',
          (await spanish.getAttribute('id'))!,
        )
        await expect(spanish).toHaveAttribute('aria-selected', 'true')
        await combobox.press('ArrowDown')
        await expect(combobox).toHaveAttribute(
          'aria-activedescendant',
          (await french.getAttribute('id'))!,
        )
        await expect(french).toHaveAttribute('aria-selected', 'true')
        await expect(spanish).toHaveAttribute('aria-selected', 'false')
        await expect(combobox).toBeFocused()
        await combobox.press('Escape')
        await expect(drawer.locator('#field-toLocale .rs__single-value')).toHaveText('Spanish')
      } finally {
        await context.close()
      }
    })

    test('should use plain version names in the comparison select live region', async ({
      browser,
    }) => {
      // PYLD-3721: react-select uses live focus text instead of active-descendant on Apple.
      const context = await browser.newContext({
        storageState: await page.context().storageState(),
        timezoneId: 'America/New_York',
      })
      const macPage = await context.newPage()

      try {
        await macPage.addInitScript(() => {
          Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' })
          Object.defineProperty(navigator, 'userAgentData', {
            configurable: true,
            value: undefined,
          })
        })
        await initPage({ page: macPage, serverURL })
        macPage.removeAllListeners('console')
        await openVersionComparison({ page: macPage, postsURL, serverURL, versionIndex: 0 })
        const combobox = macPage.locator('.compare-version').getByRole('combobox')
        const announcement = macPage.locator('.compare-version [aria-live]')

        await combobox.focus()
        await combobox.press('ArrowDown')
        await expect(announcement).toContainText('Previous Version')
        const previous = macPage.getByRole('option').filter({ hasText: 'Previous Version' }).first()
        const visibleLabel = (await previous.innerText()).replace(/\s+/g, ' ').trim()

        await expect(previous).toHaveAccessibleName(visibleLabel)
        await expect(announcement).toContainText(visibleLabel)
        await expect(announcement).not.toContainText('[object Object]')
        await combobox.press('End')
        await expect(announcement).toContainText('More versions...')
        await expect(announcement).not.toContainText('[object Object]')
      } finally {
        await context.close()
      }
    })
  })
})

async function openPendingLabelUploads({ page, serverURL }: { page: Page; serverURL: string }) {
  const addFiles = await openBulkUploadDialog({ page, serverURL })

  await addFiles
    .locator('input[type="file"]')
    .setInputFiles([
      fileURLToPath(new URL('../uploads/image.png', import.meta.url)),
      fileURLToPath(new URL('../uploads/test-image.png', import.meta.url)),
    ])
  const dialog = page.locator('.bulk-upload--file-manager')

  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.file-selections__fileRowContainer')).toHaveCount(2)
  return dialog
}

function getComputedBackgroundColor(element: HTMLElement): string {
  return getComputedStyle(element).backgroundColor
}

function getComputedOpacity(element: HTMLElement): string {
  return getComputedStyle(element).opacity
}

function getPseudoBackgroundColor(element: HTMLElement): string {
  return getComputedStyle(element, '::before').backgroundColor
}

async function compareHeadingWithOriginalSpan({
  heading,
  originalStyle,
}: {
  heading: Locator
  originalStyle: string
}) {
  return heading.evaluate((element, styleText) => {
    const measure = (node: Element) => {
      const style = getComputedStyle(node)
      const bounds = node.getBoundingClientRect()

      return {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        height: bounds.height,
        lineHeight: style.lineHeight,
        margin: style.margin,
        width: bounds.width,
      }
    }
    const after = measure(element)
    const beforeElement = document.createElement('span')

    beforeElement.textContent = element.textContent
    // Keep the baseline independent of the current heading class.
    beforeElement.style.cssText = styleText
    element.replaceWith(beforeElement)
    try {
      return { after, before: measure(beforeElement) }
    } finally {
      beforeElement.replaceWith(element)
    }
  }, originalStyle)
}

function getCallouts({ container }: { container: Locator }) {
  return container.locator('.rich-text-lexical .collapsible').filter({
    has: container.page().locator('input[value$="callout"]'),
  })
}

async function openRichTextContext({
  isDrawer,
  page,
  postsURL,
}: {
  isDrawer: boolean
  page: Page
  postsURL: AdminUrlUtil
}) {
  if (isDrawer) {
    return openRelationshipCreationDrawer({ page, postsURL })
  }
  await gotoCreatePost({ page, postsURL })
  return page.locator('main')
}

async function expectErrorTabOrder({ error, input }: { error: Locator; input: Locator }) {
  await input.focus()
  await input.press('Shift+Tab')
  await expect(error).toBeFocused()
  await expect(error).toHaveCSS('outline-style', 'solid')
  await error.press('Tab')
  await expect(input).toBeFocused()
}

async function expectRequiredState({ input }: { input: Locator }) {
  expect(
    await input.evaluate(
      (element: HTMLInputElement) =>
        element.required || element.getAttribute('aria-required') === 'true',
    ),
  ).toBe(true)
}

async function prepareBlockDateField({ page, postsURL }: { page: Page; postsURL: AdminUrlUtil }) {
  await addTextBlock({ page, postsURL })
  const field = page.locator('#field-layout .blocks-field__row .date-time-field').first()
  const input = field.getByRole('textbox')

  await expect(input).toBeVisible()
  return { calendar: page.locator('.react-datepicker'), field, input }
}

async function openMainNavigation({ page, postsURL }: { page: Page; postsURL: AdminUrlUtil }) {
  await gotoPostsList({ page, postsURL })
  await openNavigation({ page })
  await page.getByRole('tab', { name: /collections/i }).click()
  const group = page.locator('.nav-group').filter({ has: page.locator('#nav-posts') })

  if (!(await page.locator('#nav-posts').isVisible())) {
    await page.locator('.nav-group__toggle').filter({ hasText: 'Collections' }).click()
  }
  await expect(group).toBeVisible()
  await expect(page.locator('#nav-posts')).toBeVisible()
}

async function tabToSignInControl({ control, page }: { control: Locator; page: Page }) {
  await expect(control).toBeVisible()
  await expect(control).toBeEnabled()
  // Bound traversal so a missing/unreachable control fails instead of hanging.
  for (let tabCount = 0; tabCount < 12; tabCount++) {
    if (await control.evaluate((element) => element === element.ownerDocument.activeElement)) {
      return
    }
    await page.keyboard.press(workflowTabKey({ direction: 'Tab', page }))
  }
  await expect(control).toBeFocused()
}

function workflowTabKey({ direction, page }: { direction: 'Shift+Tab' | 'Tab'; page: Page }) {
  // With default macOS settings, Safari uses Option-Tab to include buttons and links.
  return process.platform === 'darwin' &&
    page.context().browser()?.browserType().name() === 'webkit'
    ? `Alt+${direction}`
    : direction
}

async function openWorkflowDeleteDialog({ page }: { page: Page }) {
  const menu = page.locator('.doc-controls__popup .popup__trigger-wrap button')

  await tabToWorkflowControl({ control: menu, page })
  await page.keyboard.press('Enter')
  const trigger = page.getByRole('menuitem', { name: 'Delete', exact: true })

  await expect(trigger).toBeVisible()
  for (let index = 0; index < 12; index++) {
    if (await trigger.evaluate((element) => element === element.ownerDocument.activeElement)) {
      break
    }
    await page.keyboard.press('ArrowDown')
  }
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  const dialog = page.locator('dialog[open][id^="delete-"]')

  await expectFocusInside({ container: dialog, page })
  return { dialog, trigger: menu }
}

async function arrowToWorkflowItem({
  item,
  key = 'ArrowDown',
  page,
}: {
  item: Locator
  key?: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
  page: Page
}) {
  for (let index = 0; index < 20; index++) {
    if (await item.evaluate((element) => element === element.ownerDocument.activeElement)) {
      return
    }
    await page.keyboard.press(key)
  }
  await expect(item).toBeFocused()
}

async function deleteWorkflowPostsByTitle({
  page,
  serverURL,
  title,
}: {
  page: Page
  serverURL: string
  title: string
}) {
  const response = await page.request.get(`${serverURL}/api/posts`, {
    params: { draft: 'true', trash: 'true', 'where[title][equals]': title },
  })

  await expect(response).toBeOK()
  for (const doc of (await response.json()).docs) {
    await expect(await page.request.delete(`${serverURL}/api/posts/${doc.id}?trash=true`)).toBeOK()
  }
}

async function chooseWorkflowUpload({ page }: { page: Page }) {
  const select = page.getByRole('button', { name: /select.*file/i })

  await tabToWorkflowControl({ control: select, page })
  const chooser = page.waitForEvent('filechooser')

  await page.keyboard.press('Enter')
  // Playwright supplies the file at the native picker boundary; in-app controls use the keyboard.
  await (await chooser).setFiles(fileURLToPath(new URL('../uploads/image.png', import.meta.url)))
  await expect(page.locator('.file-manager__selected-preview')).toBeVisible()
}

async function openWorkflowBulkAction({
  name,
  ids,
  page,
  postsURL,
  trash = false,
}: {
  ids: Array<number | string>
  name: 'Delete' | 'Restore'
  page: Page
  postsURL: AdminUrlUtil
  trash?: boolean
}) {
  await page.goto(`${trash ? postsURL.trash : postsURL.list}?where[id][in]=${ids.join(',')}`)
  const grid = page.getByRole('grid', { name: /Posts/i })
  await expect(grid.locator('tbody tr')).toHaveCount(ids.length)
  const select = grid.locator('thead').getByRole('checkbox')
  await expect(select).toHaveAccessibleName(/select/i)
  await enterWorkflowGrid({ grid, page })
  await expect(select).toBeFocused()
  await page.keyboard.press('Space')
  await expect(select).toBeChecked()
  const action = page.locator('.list-selection').getByRole('button', { name, exact: true })
  await tabToWorkflowControl({ control: action, page })
  await page.keyboard.press('Enter')
}

async function enterWorkflowGrid({ grid, page }: { grid: Locator; page: Page }) {
  // The grid has one roving Tab stop; Control+Home moves to its first header control.
  await tabToWorkflowControl({ control: grid.locator('[tabindex="0"]').first(), page })
  await page.keyboard.press('Control+Home')
  await expect(grid.locator('thead').getByRole('checkbox')).toBeFocused()
}

async function expectCountNounClipped({ count }: { count: Locator }) {
  await expect(count.locator('.page-controls__count-window')).toHaveCSS('overflow', 'hidden')
  await expect
    .poll(() =>
      count.evaluate((element) => {
        const text = element.querySelector('.page-controls__count-text')
        const clip = element.querySelector('.page-controls__count-window')
        const node = text?.firstChild

        if (
          !text ||
          !clip ||
          !node ||
          text.childNodes.length !== 1 ||
          node.nodeType !== Node.TEXT_NODE
        ) {
          return false
        }
        const content = node.textContent || ''
        const prefix = content.replace(/\s+items?$/i, '')
        const range = document.createRange()

        range.setStart(node, 0)
        range.setEnd(node, prefix.length)
        const visible = range.getBoundingClientRect()
        const windowBox = clip.getBoundingClientRect()

        range.setStart(node, prefix.length + 1)
        range.setEnd(node, content.length)
        const noun = range.getBoundingClientRect()

        return (
          visible.left >= windowBox.left - 1 &&
          visible.right <= windowBox.right + 1 &&
          (noun.left >= windowBox.right - 1 || noun.right <= windowBox.left + 1)
        )
      }),
    )
    .toBe(true)
}

async function captureToastNotifications({ page }: { page: Page }) {
  await page.addInitScript(() => {
    const doc = document as Document & {
      ariaNotify?: (message: string, options?: { priority: string }) => void
    }
    if (
      Array.isArray((window as unknown as { toastAnnouncements?: string[] }).toastAnnouncements)
    ) {
      return
    }
    const notify = doc.ariaNotify
    const messages: string[] = []
    ;(window as unknown as { toastAnnouncements: string[] }).toastAnnouncements = messages
    Object.defineProperty(doc, 'ariaNotify', {
      configurable: true,
      value: (message: string, options: { priority: string }) => {
        messages.push(message)
        notify?.call(doc, message, options)
      },
    })
  })
}
