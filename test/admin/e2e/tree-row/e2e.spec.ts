import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatAdminURL } from 'payload/shared'

import { runAxeScan } from '../../../__helpers/e2e/runAxeScan.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../../../__setup/e2e/initPage.js'

const dirname = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

test.beforeEach(async ({ page }) => {
  const { serverURL } = await initPayloadE2ENoConfig({ dirname })
  await initPage({ page, serverURL })
  await page.goto(formatAdminURL({ adminRoute: '/admin', path: '/tree-row', serverURL }))
})

for (const layout of ['Connected', 'Floating']) {
  test(`${layout} rows support keyboard disclosure, custom toggles, and continuation content`, async ({
    page,
  }, testInfo) => {
    const tree = page.getByRole('region', { name: `${layout} tree` })
    const parent = tree.locator('.tree-row').first()
    const toggle = parent.getByRole('button')
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(tree.getByText('Child document', { exact: true })).toBeVisible()
    await expect(toggle).toBeFocused()

    const start = () =>
      parent
        .locator(':scope > span')
        .last()
        .evaluate((element) => element.getBoundingClientRect().left)
    const originalStart = await start()
    await tree.getByRole('checkbox', { name: 'Custom toggle' }).check()
    await expect(toggle).toHaveClass(/btn--style-secondary/)
    await expect.poll(start).toBe(originalStart)
    await expect(toggle).toHaveAttribute('type', 'button')

    await tree.getByRole('checkbox', { name: 'Pending', exact: true }).check()
    await expect(parent).toHaveAttribute('aria-busy', 'true')
    await expect(toggle.locator('.icon--spinner')).toBeVisible()
    await expect(toggle).toBeEnabled()
    await tree.getByRole('checkbox', { name: 'Pending', exact: true }).uncheck()

    await tree.getByRole('button', { name: 'Load more', exact: true }).click()
    await expect(tree.getByText('Next child document', { exact: true })).toBeVisible()
    await expect(tree.getByText('Next child document', { exact: true })).toBeFocused()
    await expect(tree.locator('[data-variant="continuation"]')).toHaveCount(0)
    await expect(tree.locator('.tree-connectors')).toHaveCount(layout === 'Connected' ? 3 : 0)

    const results = await runAxeScan({ include: ['.tree-row-test'], page, testInfo })
    // eslint-disable-next-line payload/no-flaky-assertions -- Axe returns a completed scan snapshot.
    expect(results.violations).toEqual([])
    await toggle.focus()
    await page.keyboard.press('Space')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(tree.getByText('Child document', { exact: true })).toHaveCount(0)
    await expect(toggle).toBeFocused()
  })
}

test('connected rows align toggle centers and connector columns with custom widths in LTR and RTL', async ({
  page,
}) => {
  const tree = page.getByRole('region', { name: 'Connected tree' })
  await tree.getByRole('button', { name: 'Expand: Parent document' }).click()
  for (const direction of ['ltr', 'rtl']) {
    await tree.evaluate((element, value) => element.setAttribute('dir', value), direction)
    for (const wide of [false, true]) {
      await tree.getByRole('checkbox', { name: 'Wide toggle slot' }).setChecked(wide)
      await expect
        .poll(() =>
          tree.evaluate((element) => {
            const rows = element.querySelectorAll('.tree-row')
            const center = (node: Element) => {
              const bounds = node.getBoundingClientRect()
              return bounds.left + bounds.width / 2
            }
            const stem = rows.item(0).querySelector('.tree-connectors__stem')!
            return Math.max(
              Math.abs(center(stem) - center(rows.item(0).querySelector('button')!)),
              Math.abs(
                center(stem) - center(rows.item(1).querySelector('.tree-connectors__incoming')!),
              ),
            )
          }),
        )
        .toBeLessThan(1)
    }
  }
})
