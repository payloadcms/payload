import type { LinkNode } from '@payloadcms/richtext-lexical/client'
import type { LexicalEditor } from '@payloadcms/richtext-lexical/lexical'

import { expect, test } from '@playwright/test'
import path from 'path'
import { formatAdminURL } from 'payload/shared'
import { fileURLToPath } from 'url'

import { saveDocAndAssert, waitForFormReady } from '../../../__helpers/e2e/helpers.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { TEST_TIMEOUT_LONG } from '../../../playwright.config.js'
import { lexicalLinkFeatureSlug } from '../../slugs.js'
import { LexicalHelpers } from '../utils.js'
import { openNestedUploadDrawer } from './utils.js'
const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

const { beforeAll, beforeEach, describe } = test

// Keep these tests read-only so they can run in parallel.
// PLEASE do not reset the database or perform any operations that modify it in this file.
// TODO: Enable parallel mode again when ensureCompilationIsDone is extracted into a playwright hook. Otherwise,
// it runs multiple times in parallel, for each single test, which causes the tests to fail occasionally in CI.
// test.describe.configure({ mode: 'parallel' })

const { serverURL } = await initPayloadE2ENoConfig({
  dirname,
})

describe('Lexical Link Feature', () => {
  const createdDocIDs: string[] = []

  test.afterEach(async ({ page }) => {
    const idsToDelete = createdDocIDs.splice(0, createdDocIDs.length)

    for (const id of idsToDelete) {
      const response = await page.request.delete(
        formatAdminURL({
          apiRoute: '/api',
          path: `/${lexicalLinkFeatureSlug}/${id}`,
          serverURL,
        }),
        { timeout: 15_000 },
      )

      if (!response.ok()) {
        const body = await response.text()
        throw new Error(
          `Failed to clean up ${lexicalLinkFeatureSlug} doc ${id}: ${response.status()} ${body}`,
        )
      }
    }
  })

  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)

    await ensureCompilationIsDone({ browser, serverURL })
  })
  beforeEach(async ({ page }) => {
    const url = new AdminUrlUtil(serverURL, lexicalLinkFeatureSlug)
    const lexical = new LexicalHelpers(page)
    await page.goto(url.create)
    await waitForFormReady(page)
    await expect(lexical.editor.first()).toBeVisible()
    await lexical.editor.first().focus()
  })

  test('can add new custom fields in link feature modal', async ({ page }) => {
    const lexical = new LexicalHelpers(page)

    await lexical.editor.fill('link')
    await lexical.editor.selectText()

    const linkButtonClass = `.rich-text-lexical__wrap .fixed-toolbar .toolbar-popup__button-link`
    const linkButton = page.locator(linkButtonClass).first()

    await linkButton.click()

    const customField = lexical.drawer.locator('input[name="someText"]')

    await expect(customField).toBeVisible()
  })

  test('can set default value of newTab checkbox to checked', async ({ page }) => {
    const lexical = new LexicalHelpers(page)

    await lexical.editor.fill('link')
    await lexical.editor.selectText()

    const linkButtonClass = `.rich-text-lexical__wrap .fixed-toolbar .toolbar-popup__button-link`
    const linkButton = page.locator(linkButtonClass).first()

    await linkButton.click()

    const checkboxField = lexical.drawer.locator(`[id^="field-newTab"]`)

    await expect(checkboxField).toBeChecked()
  })

  test('long link on right stays within editor bounds', async ({ page }) => {
    const lexical = new LexicalHelpers(page)

    // Create a long paragraph to push link to the right
    const longText =
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad '
    await lexical.editor.fill(longText + 'link')

    // Select the word 'link' at the end
    await page.keyboard.press('End')
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+ArrowLeft')
    }

    const linkButton = page
      .locator('.rich-text-lexical__wrap .fixed-toolbar .toolbar-popup__button-link')
      .first()
    await linkButton.click()

    const longUrl =
      'https://example.com/some/very/long/path/that/should/cause/the/tooltip/to/overflow/when/displayed/in/the/editor/with/many/more/segments/to/make/it/even/longer'
    const urlField = lexical.drawer.locator('input[name="url"]')
    await urlField.click()
    await urlField.clear()
    await urlField.pressSequentially(longUrl)
    await lexical.save('drawer')

    const linkElement = lexical.editor.locator('a').first()
    await expect(linkElement).toBeVisible()

    // Trigger tooltip by dispatching mouseover event
    await page.evaluate(() => {
      const link = document.querySelector('a')
      if (link) {
        const rect = link.getBoundingClientRect()
        link.dispatchEvent(
          new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            view: window,
          }),
        )
      }
    })

    const tooltip = page.locator('.link-editor')
    await expect(tooltip).toBeVisible()

    // Assert tooltip stays within editor bounds
    await expect
      .poll(async () => {
        const editorRect = await lexical.editor.evaluate((el) => {
          const parent = el.parentElement
          if (!parent) {
            throw new Error('Editor parent not found')
          }
          return parent.getBoundingClientRect()
        })

        const tooltipRect = await tooltip.evaluate((el) => el.getBoundingClientRect())

        return {
          leftInBounds: tooltipRect.left >= editorRect.left - 10,
          rightInBounds: tooltipRect.right <= editorRect.right + 10,
          topInBounds: tooltipRect.top >= editorRect.top - 100,
        }
      })
      .toEqual({
        leftInBounds: true,
        rightInBounds: true,
        topInBounds: true,
      })
  })

  test('long link on left stays within editor bounds', async ({ page }) => {
    const lexical = new LexicalHelpers(page)

    await lexical.editor.fill('link')
    await lexical.editor.selectText()

    const linkButton = page
      .locator('.rich-text-lexical__wrap .fixed-toolbar .toolbar-popup__button-link')
      .first()
    await linkButton.click()

    const longUrl =
      'https://example.com/some/very/long/path/that/should/cause/the/tooltip/to/overflow/when/displayed/in/the/editor/with/many/more/segments/to/make/it/even/longer'
    const urlField = lexical.drawer.locator('input[name="url"]')
    await urlField.click()
    await urlField.clear()
    await urlField.pressSequentially(longUrl)
    await lexical.save('drawer')

    const linkElement = lexical.editor.locator('a').first()
    await expect(linkElement).toBeVisible()

    // Trigger tooltip by dispatching mouseover event
    await page.evaluate(() => {
      const link = document.querySelector('a')
      if (link) {
        const rect = link.getBoundingClientRect()
        link.dispatchEvent(
          new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            view: window,
          }),
        )
      }
    })

    const tooltip = page.locator('.link-editor')
    await expect(tooltip).toBeVisible()

    // Assert tooltip stays within editor bounds
    await expect
      .poll(async () => {
        const editorRect = await lexical.editor.evaluate((el) => {
          const parent = el.parentElement
          if (!parent) {
            throw new Error('Editor parent not found')
          }
          return parent.getBoundingClientRect()
        })

        const tooltipRect = await tooltip.evaluate((el) => el.getBoundingClientRect())

        return {
          leftInBounds: tooltipRect.left >= editorRect.left - 10,
          rightInBounds: tooltipRect.right <= editorRect.right + 10,
        }
      })
      .toEqual({
        leftInBounds: true,
        rightInBounds: true,
      })
  })

  test('short link on left uses natural width', async ({ page }) => {
    const lexical = new LexicalHelpers(page)

    await lexical.editor.fill('link')
    await lexical.editor.selectText()

    const linkButton = page
      .locator('.rich-text-lexical__wrap .fixed-toolbar .toolbar-popup__button-link')
      .first()
    await linkButton.click()

    const shortUrl = 'https://google.com'
    const urlField = lexical.drawer.locator('input[name="url"]')
    await urlField.click()
    await urlField.clear()
    await urlField.pressSequentially(shortUrl)
    await lexical.save('drawer')

    const linkElement = lexical.editor.locator('a').first()
    await expect(linkElement).toBeVisible()

    // Trigger tooltip
    await page.evaluate(() => {
      const link = document.querySelector('a')
      if (link) {
        const rect = link.getBoundingClientRect()
        link.dispatchEvent(
          new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            view: window,
          }),
        )
      }
    })

    const tooltip = page.locator('.link-editor')
    await expect(tooltip).toBeVisible()

    // Assert tooltip is not spanning full width
    await expect
      .poll(async () => {
        const editorRect = await lexical.editor.evaluate((el) => {
          const parent = el.parentElement
          if (!parent) {
            throw new Error('Editor parent not found')
          }
          return parent.getBoundingClientRect()
        })

        const tooltipRect = await tooltip.evaluate((el) => el.getBoundingClientRect())
        const editorWidth = editorRect.right - editorRect.left

        // Tooltip should be much smaller than full editor width
        return tooltipRect.width < editorWidth * 0.5
      })
      .toBe(true)
  })

  test('short link on right uses natural width', async ({ page }) => {
    const lexical = new LexicalHelpers(page)

    // Push link to right side
    const longText =
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad '
    await lexical.editor.fill(longText + 'link')

    await page.keyboard.press('End')
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+ArrowLeft')
    }

    const linkButton = page
      .locator('.rich-text-lexical__wrap .fixed-toolbar .toolbar-popup__button-link')
      .first()
    await linkButton.click()

    const shortUrl = 'https://google.com'
    const urlField = lexical.drawer.locator('input[name="url"]')
    await urlField.click()
    await urlField.clear()
    await urlField.pressSequentially(shortUrl)
    await lexical.save('drawer')

    const linkElement = lexical.editor.locator('a').last()
    await expect(linkElement).toBeVisible()

    // Trigger tooltip
    await page.evaluate(() => {
      const links = document.querySelectorAll('a')
      const link = links[links.length - 1]
      if (link) {
        const rect = link.getBoundingClientRect()
        link.dispatchEvent(
          new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            view: window,
          }),
        )
      }
    })

    const tooltip = page.locator('.link-editor')
    await expect(tooltip).toBeVisible()

    // Assert tooltip is not spanning full width
    await expect
      .poll(async () => {
        const editorRect = await lexical.editor.evaluate((el) => {
          const parent = el.parentElement
          if (!parent) {
            throw new Error('Editor parent not found')
          }
          return parent.getBoundingClientRect()
        })

        const tooltipRect = await tooltip.evaluate((el) => el.getBoundingClientRect())
        const editorWidth = editorRect.right - editorRect.left

        // Tooltip should be much smaller than full editor width
        return tooltipRect.width < editorWidth * 0.5
      })
      .toBe(true)
  })

  test('should sanitize updated link URLs while preserving supported and relative links', async ({
    page,
  }) => {
    test.setTimeout(TEST_TIMEOUT_LONG)

    const lexical = new LexicalHelpers(page)
    const drawer = page.locator('.lexical-link-edit-drawer')

    await lexical.editor.fill('Protocol test link')
    await lexical.editor.selectText()
    await lexical.inlineToolbar.getByRole('button', { name: 'Link', exact: true }).click()
    await drawer
      .getByRole('textbox', { name: 'Enter a URL', exact: true })
      .fill('https://example.com')
    await lexical.save('drawer')

    const link = lexical.editor.getByRole('link', { name: 'Protocol test link' })
    const originalLink = await link.elementHandle()

    for (const [url, expected] of [
      ['javascript:alert(1)', 'about:blank'],
      ['data:text/html,test', 'about:blank'],
      ['http://[', 'about:blank'],
      ['https://example.com/updated', 'https://example.com/updated'],
      ['http://example.com/updated', 'http://example.com/updated'],
      ['mailto:test@example.com', 'mailto:test@example.com'],
      ['tel:+15555555555', 'tel:+15555555555'],
      ['sms:+15555555555', 'sms:+15555555555'],
      ['/relative/path', '/relative/path'],
      ['//example.com/path', '//example.com/path'],
      ['#section', '#section'],
    ] as const) {
      await link.dispatchEvent('mouseover')
      await page.getByRole('button', { name: 'Edit link', exact: true }).click()
      await drawer.getByRole('textbox', { name: 'Enter a URL', exact: true }).fill(url)
      await lexical.save('drawer')
      await expect(link).toHaveAttribute('href', expected)
      await expect.poll(() => originalLink!.evaluate((element) => element.isConnected)).toBe(true)
    }
  })

  test('should remove the previous href when a link URL is omitted', async ({ page }) => {
    const lexical = new LexicalHelpers(page)
    const drawer = page.locator('.lexical-link-edit-drawer')

    await lexical.editor.fill('Link without a URL')
    await lexical.editor.selectText()
    await lexical.inlineToolbar.getByRole('button', { name: 'Link', exact: true }).click()
    await drawer
      .getByRole('textbox', { name: 'Enter a URL', exact: true })
      .fill('https://example.com')
    await lexical.save('drawer')

    const anchor = lexical.editor.locator('a')
    const originalAnchor = await anchor.elementHandle()

    await lexical.editor.evaluate((element) => {
      const editor = (element as { __lexicalEditor: LexicalEditor } & HTMLElement).__lexicalEditor

      editor.update(() => {
        const node = [...editor.getEditorState()._nodeMap.values()].find(
          (node) => node.getType() === 'link',
        ) as LinkNode
        const { url: _url, ...fields } = node.getFields()

        node.setFields(fields)
      })
    })

    await expect(anchor).not.toHaveAttribute('href')
    await expect.poll(() => originalAnchor!.evaluate((element) => element.isConnected)).toBe(true)
  })

  test('should retain link fields omitted by drawer read access', async ({ page }) => {
    const lexical = new LexicalHelpers(page)
    const drawer = page.locator('.lexical-link-edit-drawer')

    await lexical.editor.fill('Restricted link')
    await lexical.editor.selectText()
    await lexical.inlineToolbar.getByRole('button', { name: 'Link', exact: true }).click()
    await drawer
      .getByRole('textbox', { name: 'Enter a URL', exact: true })
      .fill('https://example.com')
    await drawer.locator('input[name="someText"]').fill('Stored restricted value')
    await drawer.getByRole('button', { name: 'Add Hyperlink' }).click()

    const blockDrawer = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('heading', { name: 'Add Hyperlink' }) })

    await blockDrawer.getByRole('button', { name: 'Asset Link Block', exact: true }).click()
    await blockDrawer.getByRole('button', { name: 'Insert', exact: true }).click()
    await drawer.getByLabel('Label', { exact: true }).fill('Stored row value')
    await lexical.save('drawer')

    await page.setExtraHTTPHeaders({ 'x-hide-lexical-fields': 'true' })
    await lexical.editor.getByRole('link', { name: 'Restricted link' }).dispatchEvent('mouseover')
    await page.getByRole('button', { name: 'Edit link', exact: true }).click()
    await expect(drawer.getByRole('textbox', { name: 'Enter a URL', exact: true })).toBeVisible()
    await expect(drawer.locator('input[name="someText"]')).toHaveValue('')
    await expect(drawer.getByLabel('Label', { exact: true })).toHaveValue('')
    await drawer.getByRole('button', { name: 'Close' }).first().click()
    await page.setExtraHTTPHeaders({})

    await lexical.editor.getByRole('link', { name: 'Restricted link' }).dispatchEvent('mouseover')
    await page.getByRole('button', { name: 'Edit link', exact: true }).click()
    await expect(drawer.locator('input[name="someText"]')).toHaveValue('Stored restricted value')
    await expect(drawer.getByLabel('Label', { exact: true })).toHaveValue('Stored row value')
  })

  test('should preserve unsaved link fields when resizing with a nested upload drawer open', async ({
    page,
  }) => {
    const finalizedURL = 'https://example.com/nested-link'
    const { lexical, linkDrawer, assetLabelField, selectedFilename, uploadDocumentDrawer } =
      await openNestedUploadDrawer({ page, finalizedURL })

    await page.setViewportSize({ width: 1100, height: 800 })
    await expect(uploadDocumentDrawer).toBeVisible()
    await expect(assetLabelField).toHaveValue('Client asset')
    await expect(selectedFilename).toHaveText(/payload.*\.jpg/)

    await uploadDocumentDrawer.getByRole('button', { name: 'Close' }).first().click()
    await expect(uploadDocumentDrawer).toBeHidden()
    await linkDrawer.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(lexical.editor.getByRole('link', { name: 'custom link' })).toHaveAttribute(
      'href',
      finalizedURL,
    )

    const createdLink = lexical.editor.getByRole('link', { name: 'custom link' })

    await createdLink.dispatchEvent('mouseover')
    await page.getByRole('button', { name: 'Edit link', exact: true }).click()
    await expect(assetLabelField).toHaveValue('Client asset')
    await expect(selectedFilename).toHaveText(/payload.*\.jpg/)
    await assetLabelField.fill('Discard this edit')
    await page.keyboard.press('Escape')
    await expect(linkDrawer).toBeHidden()
    await createdLink.dispatchEvent('mouseover')
    await page.getByRole('button', { name: 'Edit link', exact: true }).click()
    await expect(assetLabelField).toHaveValue('Client asset')
    await expect(linkDrawer.getByRole('textbox', { name: 'Enter a URL', exact: true })).toHaveValue(
      finalizedURL,
    )
  })

  test('should not mark the form dirty when opening the link drawer on a saved link (#20114)', async ({
    page,
  }) => {
    const lexical = new LexicalHelpers(page)
    const drawer = page.locator('.lexical-link-edit-drawer')

    await lexical.editor.fill('Saved link')
    await lexical.editor.selectText()
    await lexical.inlineToolbar.getByRole('button', { name: 'Link', exact: true }).click()
    await drawer
      .getByRole('textbox', { name: 'Enter a URL', exact: true })
      .fill('https://example.com')
    await lexical.save('drawer')

    await saveDocAndAssert(page)
    await waitForFormReady(page)
    await expect(page).not.toHaveURL(/\/create$/)
    const createdDocID = page.url().split('/').pop()!
    createdDocIDs.push(createdDocID)

    const saveButton = page.locator('#action-save')
    await expect(saveButton).toBeDisabled()

    const savedLink = lexical.editor.getByRole('link', { name: 'Saved link' })
    await expect(savedLink).toBeVisible()
    await savedLink.locator('..').click({ position: { x: 10, y: 10 } })
    await page.getByRole('button', { name: 'Edit link', exact: true }).click()
    await expect(drawer.getByRole('textbox', { name: 'Enter a URL', exact: true })).toHaveValue(
      'https://example.com',
    )

    // Allow Field.tsx's deprioritized onChange (500ms requestIdleCallback) and React re-render to flush.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestIdleCallback(() => requestAnimationFrame(() => resolve()), { timeout: 700 })
        }),
    )
    await expect(saveButton).toBeDisabled()

    await drawer.getByRole('button', { name: 'Close' }).first().click()
    await expect(drawer).toBeHidden()
    await expect(saveButton).toBeDisabled()
  })
})
