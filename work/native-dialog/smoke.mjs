import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const baseURL = process.env.NATIVE_DIALOG_URL || 'http://localhost:3015'
const evidence = new URL('./evidence/', import.meta.url)
await mkdir(evidence, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.setDefaultTimeout(10000)
page.on('dialog', (dialog) => dialog.accept())
const results = { browser: browser.version(), baseURL, checks: [] }

async function check(name, run) {
  try {
    const detail = await run()
    results.checks.push({ name, passed: true, detail })
  } catch (error) {
    results.checks.push({ name, passed: false, error: String(error) })
    throw error
  }
}

try {
  await page.goto(baseURL + '/admin/custom-modal-ids')
  await expect(page.locator('#custom-parent-id')).toBeAttached()
  await check('native nesting, focus isolation, Escape, and return focus', async () => {
    const trigger = page.getByRole('button', { name: 'Open parent', exact: true })
    const parent = page.locator('#custom-parent-id')
    const child = page.locator('#custom-child-id')
    await trigger.press('Enter')
    await expect(parent).toBeVisible()
    assert(
      await parent.evaluate((element) => {
        document.querySelector('button').focus()
        return (
          element.matches(':modal') &&
          element.contains(document.activeElement) &&
          !!element.getAttribute('aria-labelledby') &&
          !element.hasAttribute('tabindex')
        )
      }),
    )
    const nested = parent.getByRole('button', { name: 'Open child' })
    await nested.click()
    await expect(child).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(child).toBeHidden()
    await expect(nested).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(parent).toBeHidden()
    await expect(trigger).toBeFocused()
  })
  await check('native cancel prevention and independently closable child', async () => {
    await page.getByRole('button', { name: 'Open locked dialog' }).click()
    const locked = page.locator('#locked-slug')
    const child = page.locator('#custom-child-id')
    await expect(locked).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(locked).toBeVisible()
    await locked.getByRole('button', { name: 'Open child' }).click()
    await expect(child).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(child).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(locked).toBeVisible()
    await locked.getByRole('button', { name: 'Close locked dialog' }).click()
    await expect(locked).toBeHidden()
  })
  await check('popup restoration with surviving and removed openers', async () => {
    const trigger = page.getByRole('button', { name: 'Confirmation actions', exact: true })
    const submenu = page.getByRole('menuitem', { name: 'More confirmation actions' })
    const confirmation = page.getByRole('dialog', { name: 'Popup confirmation', exact: true })
    await trigger.press('Enter')
    await submenu.press('ArrowRight')
    await page
      .getByRole('menuitem', { name: 'Open popup confirmation', exact: true })
      .press('Enter')
    await expect(confirmation).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirmation).toBeHidden()
    await expect(submenu).toBeFocused()
    await submenu.press('ArrowRight')
    await page.getByRole('menuitem', { name: 'Open and remove opener', exact: true }).press('Enter')
    await expect(confirmation).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirmation).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  await page.goto(baseURL + '/admin/collections/posts/create')
  await expect(page.locator('[data-form-ready="true"]').first()).toBeVisible()
  await check('viewport drawer and nested select portal', async () => {
    await page.locator('#relatedPost-add-new button').first().click()
    const parent = page.locator('dialog[id^="doc-drawer_posts_"]').first()
    await expect(parent).toBeVisible()
    await expect(parent.locator('[data-form-ready="true"]').first()).toBeVisible()
    const geometry = await parent.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      viewport: innerHeight,
      scrollHeight: element.querySelector('.drawer__content-children').scrollHeight,
    }))
    assert.equal(geometry.height, geometry.viewport)
    assert(geometry.scrollHeight > geometry.viewport)
    await parent.getByRole('combobox', { name: 'Accessibility Select', exact: true }).click()
    const option = page.getByRole('option', { name: 'Value Two', exact: true })
    await expect(option).toBeVisible()
    assert(await option.evaluate((element) => !!element.closest('dialog:modal')))
    await option.click()
    return geometry
  })
  await check('nested drawer isolation and focus restoration', async () => {
    const parent = page.locator('dialog[id^="doc-drawer_posts_"]').first()
    const nested = parent.locator('#relatedPost-add-new button')
    await nested.click()
    const child = page.locator('dialog[id^="doc-drawer_posts_2_"]')
    await expect(child).toBeVisible()
    await expect(child.locator('[data-form-ready="true"]').first()).toBeVisible()
    assert(
      await child.evaluate((element) => {
        document.querySelector('dialog.drawer button').focus()
        return element.contains(document.activeElement)
      }),
    )
    await page.keyboard.press('Escape')
    await expect(child).toBeHidden()
    await expect(nested).toBeFocused()
  })
  await check('drawer popup keyboard focus and independent Escape', async () => {
    const drawer = page.locator('dialog:modal')
    const trigger = drawer.getByRole('button', { name: 'More options: Publish', exact: true })
    await trigger.press('Enter')
    const popup = drawer.locator('[popover]:popover-open')
    await expect(popup).toBeVisible()
    await expect
      .poll(() =>
        popup.evaluate(
          (element) =>
            element.tagName === 'DIV' &&
            !!element.closest('dialog:modal') &&
            element.contains(document.activeElement),
        ),
      )
      .toBe(true)
    await page.keyboard.press('Escape')
    await expect(popup).toBeHidden()
    await expect(page.locator('dialog:modal')).toHaveCount(1)
    await expect(trigger).toBeFocused()
    await page.screenshot({ path: fileURLToPath(new URL('drawer.png', evidence)) })
  })
  await check('drawer WCAG A/AA axe checkpoint', async () => {
    await page.addScriptTag({
      path: fileURLToPath(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url)),
    })
    const axe = await page.evaluate(async () => {
      const result = await window.axe.run(document.querySelector('dialog:modal'), {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      })
      return {
        violations: result.violations,
        passes: result.passes.length,
        incomplete: result.incomplete.map(({ id, nodes }) => ({
          id,
          targets: nodes.map((node) => node.target),
        })),
      }
    })
    await writeFile(new URL('axe-drawer.json', evidence), JSON.stringify(axe, null, 2) + '\n')
    assert.equal(axe.violations.length, 0)
    return { violations: 0, passes: axe.passes, incomplete: axe.incomplete.map(({ id }) => id) }
  })
  await check('delete confirmation starts on Cancel without deleting data', async () => {
    const response = await page.request.get(baseURL + '/api/posts?limit=1&depth=0')
    assert(response.ok())
    const { docs } = await response.json()
    assert(docs.length > 0)
    await page.goto(baseURL + '/admin/collections/posts/' + docs[0].id)
    await expect(page.locator('[data-form-ready="true"]').first()).toBeVisible()
    const menu = page.locator('.doc-controls__popup .popup__trigger-wrap button')
    await menu.press('Enter')
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).press('Enter')
    const dialog = page.locator('dialog[open][id^="delete-"]')
    await expect(dialog).toBeVisible()
    const cancel = dialog.locator('[data-dialog-action="cancel"]')
    await expect(cancel).toBeFocused()
    await cancel.click()
    await expect(dialog).toBeHidden()
    await expect(menu).toBeFocused()
  })
} finally {
  await writeFile(new URL('browser-checks.json', evidence), JSON.stringify(results, null, 2) + '\n')
  await browser.close()
}
console.log(JSON.stringify(results, null, 2))
