import { screenReaderTest as test } from '@guidepup/playwright'
import { expect } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatAdminURL } from 'payload/shared'

import { openGroupBy } from '../__helpers/e2e/groupBy/index.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { devUser } from '../credentials.js'
import {
  addCollectionQueryWidget,
  captureScreenReader,
  captureScreenReaderOutput,
  gotoPostsList,
  navigateScreenReaderTo,
  openDashboardEditor,
  openDragReorderField,
  openNavigationFolders,
  openVersionComparison,
  openWidgetDrawer,
  waitForKeyboardDragActivation,
} from './helpers.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

test.describe('WCAG 2.2 Level AA — Screen readers', () => {
  let postsURL: AdminUrlUtil
  let serverURL: string

  test.use({ screenReaderStartOptions: { capture: true } })

  test.beforeAll(async ({ browser: _browser }) => {
    ;({ serverURL } = await initPayloadE2ENoConfig({ dirname }))
    postsURL = new AdminUrlUtil(serverURL, 'posts')
  })

  test.beforeEach(async ({ page, screenReader }) => {
    const loginResponse = await page.request.post(
      formatAdminURL({ apiRoute: '/api', path: '/users/login', serverURL }),
      { data: devUser },
    )

    expect(loginResponse.ok()).toBe(true)
    await initPage({ page, serverURL })
    page.removeAllListeners('console')
    await screenReader.navigateToWebContent()
  })

  test.describe('1.3.1 Info and Relationships (A)', () => {
    for (const kind of ['Array', 'Blocks'] as const) {
      test(`should announce relative direction and position while dragging the ${kind} row`, async ({
        page,
        screenReader,
      }) => {
        // PYLD-3626
        const { handle } = await openDragReorderField({ kind, page, postsURL })

        await handle.focus()
        await screenReader.press('Space')
        await expect(handle).toHaveAttribute('aria-pressed', 'true')
        await waitForKeyboardDragActivation({ page })
        try {
          const output = await captureScreenReaderOutput({
            action: () =>
              page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'ArrowDown'),
            screenReader,
          })

          expect.soft(output).toMatch(/down|after|below/i)
          expect(output).toMatch(/(?:position|order)(?:\s*:\s*|\s+)2|2 (?:of|out of) 2|second/i)
        } finally {
          await screenReader.press('Escape')
        }
      })
    }

    test('should communicate removed version text while browsing the comparison', async ({
      page,
      screenReader,
    }) => {
      // PYLD-3722
      await openVersionComparison({ page, postsURL, serverURL, versionIndex: 0 })
      const removed = page.locator('.text-diff [data-match-type="delete"]').first()

      await expect(removed).toBeVisible()
      await expect(removed).toHaveCSS('text-decoration-line', 'line-through')
      const removedText = (
        await removed.evaluate((element) =>
          [...element.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent)
            .join(''),
        )
      ).trim()

      expect(removedText).not.toBe('')
      const oldGroup = await navigateScreenReaderTo({
        matches: /Comparing against.*group|group.*Comparing against/i,
        screenReader,
      })

      expect(oldGroup).toMatch(/Comparing against/i)
      const capture = await captureScreenReader({
        action: async () => {
          let hasReadStartBoundary = false
          let hasReadRemovedText = false
          let hasReadEndBoundary = false

          for (let index = 0; index < 30; index++) {
            await screenReader.next()
            const item = await screenReader.itemText()

            hasReadStartBoundary ||= /(?<!end )\bdeleted text\b/i.test(item.replace(/\s+/g, ' '))
            hasReadRemovedText ||= hasReadStartBoundary && item.includes(removedText)
            hasReadEndBoundary ||= /End deleted text/i.test(item)

            if (hasReadStartBoundary && hasReadRemovedText && hasReadEndBoundary) {
              return
            }
          }
          throw new Error(`Did not reach removed text: ${removedText}`)
        },
        screenReader,
      })

      expect(capture.spokenPhrase).toContain(removedText)
      const spoken = capture.spokenPhrase.replace(/\s+/g, ' ')
      const startIndex = spoken.search(/(?<!end )\bdeleted text\b/i)
      const removedIndex = spoken.indexOf(removedText, startIndex)
      const endIndex = spoken
        .toLowerCase()
        .indexOf('end deleted text', removedIndex + removedText.length)

      expect(startIndex).toBeGreaterThanOrEqual(0)
      expect(removedIndex).toBeGreaterThan(startIndex)
      expect(endIndex).toBeGreaterThan(removedIndex)
      const newGroup = await navigateScreenReaderTo({
        matches: /Currently viewing.*group|group.*Currently viewing/i,
        screenReader,
      })

      expect(newGroup).not.toMatch(/Comparing against/i)
    })
  })
  test.describe('2.1.1 Keyboard (A)', () => {
    for (const kind of ['Array', 'Blocks'] as const) {
      test(`should drop the ${kind} row with the screen reader active`, async ({
        page,
        screenReader,
      }) => {
        // PYLD-3625
        let postID: number | string | undefined

        if (kind === 'Array') {
          // Row creation is fixture setup; this regression exercises dragging with VoiceOver active.
          const response = await page.request.post(
            formatAdminURL({ apiRoute: '/api', path: '/posts', serverURL }),
            {
              data: {
                _status: 'draft',
                title: 'Screen-reader Array drop fixture',
                items: [{ label: 'First drag row' }, { label: 'Second drag row' }],
              },
            },
          )

          await expect(response).toBeOK()
          const { doc } = await response.json()

          postID = doc.id
        }

        try {
          const { handle, rows, values } = await openDragReorderField({
            kind,
            page,
            postsURL,
            postID,
          })

          await handle.focus()
          try {
            await screenReader.press('Space')
            await expect(handle).toHaveAttribute('aria-pressed', 'true')
            await waitForKeyboardDragActivation({ page })
            await screenReader.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'ArrowDown')
            // Viewport coordinates can change as VoiceOver scrolls the focused row.
            await expect(
              page.getByRole('status').filter({ hasText: /Move Down\. Position 2 of 2\./ }),
            ).toHaveCount(1)
            await screenReader.press('Space')
            await expect(values.nth(0)).toHaveValue('Second drag row')
            await expect(values.nth(1)).toHaveValue('First drag row')
            await expect(
              rows.nth(1).getByRole('button', { name: /drag to reorder/i }),
            ).toBeFocused()
            await expect(page.locator('body')).not.toHaveClass(/is-dragging/)
          } finally {
            await screenReader.press('Escape')
          }
        } finally {
          if (postID !== undefined) {
            const cleanup = await page.request.delete(
              formatAdminURL({ apiRoute: '/api', path: `/posts/${postID}?trash=true`, serverURL }),
            )

            await expect(cleanup).toBeOK()
          }
        }
      })
    }
  })

  test.describe('2.4.3 Focus Order (A)', () => {
    test.describe('Safari and VoiceOver report', () => {
      test.skip(process.platform !== 'darwin', 'Safari and VoiceOver report')

      test('should reach widget edit size and remove controls with the VoiceOver cursor', async ({
        page,
        screenReader,
      }) => {
        // PYLD-3573
        await openDashboardEditor({ page, serverURL })
        const widget = await addCollectionQueryWidget({ page })
        await widget.locator('.draggable').focus()
        await navigateScreenReaderTo({
          matches: /edit.*collection query/i,
          maxSteps: 8,
          screenReader,
          shouldMoveCursorToKeyboardFocus: true,
          shouldResetCursor: false,
          startAt: widget.locator('.draggable'),
        })
        expect(await screenReader.itemText()).toMatch(/edit.*collection query/i)
        await screenReader.act()
        await expect(page.locator('[id^="widget-editor-"]:visible')).toHaveCount(1)
        await page.keyboard.press('Escape')
        const sizeText = (await widget.locator('.widget-wrapper__size-btn').innerText()).trim()
        await navigateScreenReaderTo({
          matches: /edit.*collection query/i,
          maxSteps: 8,
          screenReader,
          shouldMoveCursorToKeyboardFocus: true,
          shouldResetCursor: false,
          startAt: widget.locator('.draggable'),
        })
        let hasReachedSize = false
        for (let index = 0; index < 8; index++) {
          await screenReader.next()
          const output = await screenReader.itemText()
          if (
            output.toLowerCase().includes(sizeText.toLowerCase()) &&
            /resize.*collection query/i.test(output) &&
            /button/i.test(output)
          ) {
            hasReachedSize = true
            break
          }
          if (/delete.*collection query/i.test(output)) {
            break
          }
        }
        expect(hasReachedSize).toBe(true)
        await screenReader.act()
        await expect(widget.locator('.widget-wrapper__size-btn')).toHaveAttribute(
          'aria-expanded',
          'true',
        )
        await page.keyboard.press('Escape')
        await navigateScreenReaderTo({
          matches: /delete.*collection query/i,
          maxSteps: 8,
          screenReader,
          shouldMoveCursorToKeyboardFocus: true,
          shouldResetCursor: false,
          startAt: widget.locator('.draggable'),
        })
        expect(await screenReader.itemText()).toMatch(/delete.*collection query/i)
        await screenReader.act()
        await expect(widget).toHaveCount(0)
      })
    })

    test('should move the screen-reader cursor into the add-widget drawer upon opening', async ({
      page,
      screenReader,
    }) => {
      // PYLD-3644
      const { drawer, trigger } = await openWidgetDrawer({ page, serverURL })

      await trigger.focus()
      const capture = await captureScreenReader({
        action: () => trigger.press('Enter'),
        screenReader,
      })

      await expect(drawer).toBeVisible()
      expect(capture.itemText).toMatch(/close|add widget|search widgets/i)
      expect(capture.spokenPhrase).not.toMatch(/editing dashboard|save changes/i)
    })

    test(
      'should keep the disabled Group by sort control in screen-reader navigation',
      { tag: ['@admin-navigation'] },
      async ({ page, screenReader }) => {
        // PYLD-3784
        await gotoPostsList({ page, postsURL })
        const { groupByContent } = await openGroupBy(page)

        await expect(
          groupByContent.getByRole('button', { name: 'Sort', exact: true }),
        ).toHaveAttribute('aria-disabled', 'true')
        const output = await navigateScreenReaderTo({
          matches: /sort.*(?:button|pop.?up)|(?:button|pop.?up).*sort/i,
          maxSteps: 12,
          screenReader,
          shouldEnterDialogs: true,
          shouldMoveCursorToKeyboardFocus: true,
          startAt: groupByContent.getByRole('button', { name: 'Close', exact: true }),
        })

        expect(output).toMatch(/dimmed|disabled|unavailable/i)
      },
    )
  })

  test.describe('4.1.3 Status Messages (AA)', () => {
    test('should announce global API depth changes while focus stays on the stepper', async ({
      page,
      screenReader,
    }) => {
      // PYLD-3618
      await page.goto(
        formatAdminURL({
          adminRoute: '/admin',
          path: '/globals/menu/api',
          serverURL,
        }),
      )
      const depth = page.getByRole('spinbutton', {
        name: 'Depth',
        exact: true,
      })
      await expect(depth).toBeVisible()
      await screenReader.navigateToWebContent()
      const initialDepth = Number(await depth.inputValue())
      const field = page.locator('.field-type.number').filter({ has: depth })

      for (const { name, value } of [
        { name: 'Increment', value: initialDepth + 1 },
        { name: 'Decrement', value: initialDepth },
      ]) {
        const stepper = field.getByRole('button', { name, exact: true })
        await stepper.focus()
        const capture = await captureScreenReader({
          action: async () => {
            await stepper.press('Enter')
            await expect(depth).toHaveValue(String(value))
          },
          screenReader,
        })
        await expect(stepper).toBeFocused()
        expect.soft(capture.spokenPhrase).toMatch(new RegExp(`\\b${value}\\b`))
      }
    })

    test(
      'should announce table search result changes without moving focus',
      { tag: ['@collection-navigation', '@admin-navigation'] },
      async ({ page, screenReader }) => {
        // PYLD-3696, PYLD-3773: result-announcement coverage complements the browser search-hint checks.
        test.setTimeout(60000)
        await gotoPostsList({ page, postsURL })
        const search = page.getByRole('textbox', { name: /search/i }).first()

        await search.focus()
        for (const { count, query, speech } of [
          {
            count: 1,
            query: 'Example post two',
            speech: /results found for.*(?:1|one)/i,
          },
          {
            count: 0,
            query: 'no-such-accessibility-post',
            speech: /results found for.*(?:0|zero)/i,
          },
        ]) {
          const capture = await captureScreenReader({
            action: async () => {
              await search.fill(query)
              await expect(page.locator('tbody tr')).toHaveCount(count)
              await expect(page.getByRole('status').filter({ hasText: query })).toContainText(
                String(count),
              )
            },
            screenReader,
          })

          await expect(search).toBeFocused()
          expect(capture.spokenPhrase).toMatch(speech)
        }
      },
    )

    test(
      'should announce navigation folder search results without moving focus',
      { tag: ['@admin-navigation'] },
      async ({ page, screenReader }) => {
        // PYLD-3582
        const sidebar = await openNavigationFolders({ page, serverURL })
        const search = sidebar.getByRole('textbox')
        const originalURL = page.url()

        await search.fill('Accessibility child folder')
        const capture = await captureScreenReader({
          action: async () => {
            await search.press('Enter')
            await expect(sidebar.locator('.hierarchy-search-results__list')).toContainText(
              'Accessibility child folder',
            )
          },
          screenReader,
        })

        await expect(search).toBeFocused()
        await expect(page).toHaveURL(originalURL)
        expect(capture.spokenPhrase).toMatch(
          /(?:1|one)\s+(?:search\s+)?result|(?:1|one)\s+folder|found\s+(?:1|one)|showing\s+(?:1|one)\s+of\s+(?:1|one)/i,
        )
      },
    )

    test('should announce the collection trash result without hovering', async ({
      page,
      screenReader,
    }) => {
      // PYLD-3580: verify automatic speech for the collection-view notification.
      const apiURL = formatAdminURL({ apiRoute: '/api', path: '/posts', serverURL })
      const response = await page.request.post(apiURL, {
        data: { title: 'Toast cursor persistence regression' },
      })
      expect(response.ok()).toBe(true)
      const { doc } = await response.json()

      try {
        await gotoPostsList({ page, postsURL })
        const row = page
          .locator('tbody tr')
          .filter({ hasText: 'Toast cursor persistence regression' })
        await row.locator('.cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()
        await screenReader.navigateToWebContent()
        const capture = await captureScreenReader({
          action: () =>
            page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click(),
          screenReader,
        })
        expect(capture.spokenPhrase).toMatch(/moved to trash/i)
        await page.mouse.move(0, 0)
        const notification = page
          .locator('[data-sonner-toast]')
          .filter({ hasText: /moved to trash/i })

        await expect(notification).toBeVisible()
        await notification.getByRole('button', { name: /close toast/i }).click()
        await expect(notification).toHaveCount(0)
        await expect(page.getByRole('status').filter({ hasText: /moved to trash/i })).toHaveCount(0)
      } finally {
        const cleanup = await page.request.delete(`${apiURL}/${doc.id}?trash=true`)
        expect(cleanup.ok()).toBe(true)
      }
    })
  })
})
