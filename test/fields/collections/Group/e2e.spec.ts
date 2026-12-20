import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'
import type { Config } from '../../payload-types.js'

import { runAxeScan } from '../../../__helpers/e2e/runAxeScan.js'
import { openDocDrawer } from '../../../__helpers/e2e/toggleDocDrawer.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { reInitializeDB } from '../../../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../../../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../../../playwright.config.js'
import { groupFieldsSlug, relationshipFieldsSlug } from '../../slugs.js'
import { namedGroupDoc } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

const { beforeAll, beforeEach, describe } = test

let payload: PayloadTestSDK<Config>
let page: Page
let serverURL: string
// If we want to make this run in parallel: test.describe.configure({ mode: 'parallel' })
let url: AdminUrlUtil

describe('Group', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({
      dirname,
      // prebuild,
    }))
    url = new AdminUrlUtil(serverURL, groupFieldsSlug)

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  beforeEach(async () => {
    await reInitializeDB({
      serverURL,
    })
    await ensureCompilationIsDone({ page, serverURL })
  })

  describe('Named', () => {
    test('should display field in list view', async () => {
      await page.goto(url.list)

      const textCell = page.locator('.row-1 .cell-group')

      await expect(textCell).toContainText(JSON.stringify(namedGroupDoc.group?.text), {
        useInnerText: true,
      })
    })

    test('should render descriptions without a label or empty header spacing', async () => {
      await page.goto(url.create)

      const staticGroup = page.locator('#field-groupWithStaticDescription')
      const functionGroup = page.locator('#field-groupWithFunctionDescription')
      const emptyGroup = page.locator('#field-groupWithEmptyDescription')

      await staticGroup.scrollIntoViewIfNeeded()
      await expect.soft(staticGroup.getByText('Static group description')).toBeVisible()
      await expect.soft(staticGroup.locator('h3')).toHaveCount(0)

      await functionGroup.scrollIntoViewIfNeeded()
      await expect.soft(functionGroup.getByText('Function group description')).toBeVisible()
      await expect.soft(functionGroup.locator('h3')).toHaveCount(0)

      await emptyGroup.scrollIntoViewIfNeeded()
      await expect(emptyGroup.getByRole('textbox', { name: 'Text', exact: true })).toBeVisible()
      await expect.soft(emptyGroup.locator('h3')).toHaveCount(0)
      await expect
        .poll(() =>
          emptyGroup
            .locator('.group-field__header')
            .evaluateAll((headers) => headers.some((header) => header.getClientRects().length > 0)),
        )
        .toBe(false)
    })

    test('should render consecutive group divider above the second group label inside a collapsible', async () => {
      await page.goto(url.create)

      const firstGroup = page.locator('#field-collapsibleFirstGroup')
      const secondGroup = page.locator('#field-collapsibleSecondGroup')
      const secondGroupHeader = secondGroup.locator('> .group-field__wrap > .group-field__header')

      await secondGroup.scrollIntoViewIfNeeded()
      await expect(firstGroup).toBeVisible()
      await expect(secondGroup).toBeVisible()
      await expect(secondGroupHeader).toContainText('Collapsible Second Group')

      await expect(async () => {
        const geometry = await secondGroup.evaluate((groupEl) => {
          const headerEl = groupEl.querySelector(
            ':scope > .group-field__wrap > .group-field__header',
          )
          if (!headerEl) {
            throw new Error('Missing .group-field__header')
          }

          const beforeStyle = getComputedStyle(groupEl, '::before')
          const groupRect = groupEl.getBoundingClientRect()
          const headerRect = headerEl.getBoundingClientRect()
          const beforeTop = groupRect.top + parseFloat(beforeStyle.top)
          const beforeBottom = beforeTop + parseFloat(beforeStyle.borderTopWidth)

          return {
            beforeBottom,
            beforeDisplay: beforeStyle.display,
            headerTop: headerRect.top,
          }
        })

        expect(geometry.beforeDisplay).not.toBe('none')
        expect(geometry.beforeBottom).toBeLessThanOrEqual(geometry.headerTop)
      }).toPass()
    })
  })

  describe('Unnamed', () => {
    test('should display field in list view', async () => {
      await page.goto(url.list)

      const textCell = page.locator('.row-1 .cell-insideUnnamedGroup')

      await expect(textCell).toContainText(namedGroupDoc?.insideUnnamedGroup ?? '', {
        useInnerText: true,
      })
    })

    test('should display field in list view deeply nested', async () => {
      await page.goto(url.list)

      const textCell = page.locator('.row-1 .cell-deeplyNestedGroup')

      await expect(textCell).toContainText(JSON.stringify(namedGroupDoc.deeplyNestedGroup), {
        useInnerText: true,
      })
    })

    test('should display field visually within nested groups', async () => {
      await page.goto(url.create)

      // Makes sure the fields are rendered
      await page.mouse.wheel(0, 2000)

      const unnamedGroupSelector = `.field-type.group-field #field-insideUnnamedGroup`
      const unnamedGroupField = page.locator(unnamedGroupSelector)

      await expect(unnamedGroupField).toBeVisible()

      // Makes sure the fields are rendered
      await page.mouse.wheel(0, 2000)

      // A bit repetitive but this selector should fail if the group is not nested
      const unnamedNestedGroupSelector = `.field-type.group-field .field-type.group-field .field-type.group-field .field-type.group-field .field-type.group-field #field-deeplyNestedGroup__insideNestedUnnamedGroup`
      const unnamedNestedGroupField = page.locator(unnamedNestedGroupSelector)
      await expect(unnamedNestedGroupField).toBeVisible()
    })

    test('should display with no label when label is undefined', async () => {
      await page.goto(url.create)

      // Makes sure the fields are rendered
      await page.mouse.wheel(0, 2000)

      const nolabelGroupSelector = `.field-type.group-field#field-_index-14 .group-field__header`
      const nolabelGroupField = page.locator(nolabelGroupSelector)

      await expect(nolabelGroupField).toBeHidden()

      // Makes sure the fields are rendered
      await page.mouse.wheel(0, 2000)

      // Children should render even if the group has no label
      const nolabelGroupChildSelector = `.field-type.group-field#field-_index-14 #field-insideGroupWithNoLabel`
      const nolabelGroupChildField = page.locator(nolabelGroupChildSelector)

      await expect(nolabelGroupChildField).toBeVisible()
    })
  })

  test('should render fields of groups below the fold in a document drawer', async () => {
    const {
      docs: [relatedDoc],
    } = await payload.find({ collection: groupFieldsSlug, limit: 1 })
    const {
      docs: [relationshipDoc],
    } = await payload.find({ collection: relationshipFieldsSlug, limit: 1 })
    await payload.update({
      collection: relationshipFieldsSlug,
      id: relationshipDoc!.id,
      data: { relationToGroup: relatedDoc!.id },
    })

    await page.goto(new AdminUrlUtil(serverURL, relationshipFieldsSlug).edit(relationshipDoc!.id))
    await openDocDrawer({
      page,
      selector: '#field-relationToGroup button.relationship--single-value__drawer-toggler',
    })

    // These groups sit below the visible area of the drawer, which is not scrolled
    const drawer = page.locator('[id^=doc-drawer_group-fields_1_]')
    const unnamedGroupField = drawer.locator('input[name="insideUnnamedGroup"]')
    const nestedGroupField = drawer.locator(
      'input[name="deeplyNestedGroup.insideNestedUnnamedGroup"]',
    )

    await expect(unnamedGroupField).toHaveValue(namedGroupDoc.insideUnnamedGroup ?? '')
    await expect(nestedGroupField).toHaveValue(
      namedGroupDoc.deeplyNestedGroup?.insideNestedUnnamedGroup ?? '',
    )

    await nestedGroupField.fill('nested text in drawer')
    await expect(nestedGroupField).toHaveValue('nested text in drawer')
  })

  describe.skip('A11y', () => {
    test.fixme('Edit view should have no accessibility violations', async ({}, testInfo) => {
      await page.goto(url.create)
      await page.locator('#field-group__text').waitFor()

      const scanResults = await runAxeScan({
        include: ['.collection-edit__main'],
        page,
        testInfo,
      })

      expect(scanResults.violations.length).toBe(0)
    })
  })
})
