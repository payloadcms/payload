import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { articlesSlug, pagesSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
let serverURL: string
let payload: PayloadTestSDK<Config>
let savedCollectionPreferences: unknown
let aboutID: number | string

test.describe('Nested document tree', () => {
  test.beforeAll(async ({ browser }) => {
    ;({ serverURL, payload } = await initPayloadE2ENoConfig<Config>({ dirname }))
    const {
      docs: [about],
    } = await payload.find({ collection: pagesSlug, where: { title: { equals: 'About us' } } })
    aboutID = about.id
    const page = await browser.newPage()
    try {
      await initPage({ page, serverURL })
      const response = await page.request.get(
        `${serverURL}/api/payload-preferences/collection-${pagesSlug}`,
      )
      savedCollectionPreferences = response.ok() ? (await response.json()).value : undefined
    } finally {
      await page.close()
    }
  })

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage()
    try {
      await initPage({ page, serverURL })
      const preferenceURL = `${serverURL}/api/payload-preferences/collection-${pagesSlug}`
      const response =
        savedCollectionPreferences === undefined
          ? await page.request.delete(preferenceURL)
          : await page.request.post(preferenceURL, { data: { value: savedCollectionPreferences } })
      expect(response.ok()).toBe(true)
    } finally {
      await page.close()
    }
  })

  test.beforeEach(async ({ page }) => {
    await initPage({ page, serverURL })
    await page.goto(`${serverURL}/admin/collections/${pagesSlug}?sort=-title&limit=10`)
    await page.getByRole('radio', { name: 'Tree', exact: true }).check()
  })

  test('should enter a real tree from saved Table grouping and preset without erasing them', async ({
    page,
  }) => {
    const preferenceURL = `${serverURL}/api/payload-preferences/collection-${pagesSlug}`
    const originalPreferences = (await (await page.request.get(preferenceURL)).json()).value
    const preset = await payload.create({
      collection: 'payload-query-presets',
      data: {
        access: { read: { constraint: 'everyone' } },
        isShared: true,
        relatedCollection: pagesSlug,
        title: 'Nested transition preset',
        where: { title: { equals: 'Careers' } },
      },
    })
    try {
      await page.getByRole('radio', { name: 'Table', exact: true }).check()
      const savedPreferences = (await (await page.request.get(preferenceURL)).json()).value
      const response = await page.request.post(preferenceURL, {
        data: {
          value: {
            ...savedPreferences,
            documentLayout: 'table',
            groupBy: 'title',
            preset: preset.id,
          },
        },
      })

      expect(response.ok()).toBe(true)
      await page.goto(
        `${serverURL}/admin/collections/${pagesSlug}?search=Careers&where[title][equals]=Careers`,
      )
      await page.getByRole('radio', { name: 'Tree', exact: true }).check()

      await expect(
        page.getByRole('button', { name: 'Expand: About us', exact: true }),
      ).toBeVisible()
      await expect(page.locator('.table--nested-docs')).toBeVisible()
      await expect(page.locator('.collection-list__tree-search-banner')).toHaveCount(0)
      await expect.poll(() => new URL(page.url()).searchParams.has('search')).toBe(false)
      for (const key of ['groupBy', 'preset', 'where']) {
        expect(new URL(page.url()).searchParams.has(key)).toBe(false)
      }

      const treePreferences = (await (await page.request.get(preferenceURL)).json()).value

      expect(treePreferences.groupBy).toBe('title')
      expect(treePreferences.preset).toBe(preset.id)

      await page.getByRole('radio', { name: 'Table', exact: true }).check()
      await expect(page.getByRole('link', { name: 'Careers', exact: true })).toBeVisible()
      await expect.poll(() => new URL(page.url()).searchParams.get('groupBy')).toBe('title')
    } finally {
      await page.request.post(preferenceURL, { data: { value: originalPreferences } })
      await payload.delete({ collection: 'payload-query-presets', id: preset.id })
    }
  })

  test('should keep branch loading from changing saved collection preferences', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 480 })
    const preferenceURL = `${serverURL}/api/payload-preferences/collection-${pagesSlug}`
    const savedPreferences = (await (await page.request.get(preferenceURL)).json()).value
    const expectedPreferences = { ...savedPreferences, limit: 7, sort: 'title' }

    expect(
      (await page.request.post(preferenceURL, { data: { value: expectedPreferences } })).ok(),
    ).toBe(true)

    try {
      await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
      await page
        .getByRole('button', { name: 'Load more: About us', exact: true })
        .scrollIntoViewIfNeeded()
      await expect(page.getByRole('link', { name: 'Department 01', exact: true })).toBeVisible()

      const afterLoading = (await (await page.request.get(preferenceURL)).json()).value

      expect(afterLoading).toEqual(expectedPreferences)
    } finally {
      await page.request.post(preferenceURL, { data: { value: savedPreferences } })
    }
  })

  test('should keep Trash in the flat list with Tree saved', async ({ page }) => {
    const article = await payload.create({
      collection: articlesSlug,
      data: { deletedAt: new Date().toISOString(), title: 'Trashed nested article' },
    })
    const preferenceURL = `${serverURL}/api/payload-preferences/collection-${articlesSlug}`
    const preferenceResponse = await page.request.get(preferenceURL)
    const savedPreferences = preferenceResponse.ok()
      ? (await preferenceResponse.json()).value
      : undefined

    try {
      expect(
        (
          await page.request.post(preferenceURL, {
            data: { value: { ...(savedPreferences ?? {}), documentLayout: 'tree' } },
          })
        ).ok(),
      ).toBe(true)
      await page.goto(`${serverURL}/admin/collections/${articlesSlug}/trash`)

      await expect(page.getByRole('radio', { name: 'Tree', exact: true })).toHaveCount(0)
      await expect(page.locator(`.table tr[data-id="${article.id}"]`)).toBeVisible()
      await expect(page.locator('.table--nested-docs')).toHaveCount(0)
    } finally {
      await payload.delete({ collection: articlesSlug, id: article.id, trash: true })
      if (savedPreferences === undefined) {
        await page.request.delete(preferenceURL)
      } else {
        await page.request.post(preferenceURL, { data: { value: savedPreferences } })
      }
    }
  })

  test('should restore reachable expanded branches without requesting unknown or offscreen IDs', async ({
    page,
  }) => {
    const {
      docs: [about],
    } = await payload.find({ collection: pagesSlug, where: { title: { equals: 'About us' } } })
    const {
      docs: [team],
    } = await payload.find({ collection: pagesSlug, where: { title: { equals: 'Our team' } } })
    const offscreen = await payload.create({
      collection: pagesSlug,
      data: { title: 'A offscreen parent' },
    })
    const child = await payload.create({
      collection: pagesSlug,
      data: { title: 'Offscreen child', parent: offscreen.id },
    })
    const fillerIDs: number[] = []
    for (let index = 0; index < 8; index++) {
      const filler = await payload.create({
        collection: pagesSlug,
        data: { title: `Abc filler ${index}` },
      })
      fillerIDs.push(filler.id)
    }
    const requests: string[] = []

    page.on('request', (request) => {
      const body = request.postData()
      if (body?.includes('table-state')) {
        requests.push(body)
      }
    })
    try {
      await page.setViewportSize({ width: 1280, height: 480 })
      await page.goto(
        `${serverURL}/admin/collections/${pagesSlug}?sort=-title&treeExpanded[0]=${about.id}&treeExpanded[1]=${team.id}&treeExpanded[2]=${offscreen.id}&treeExpanded[3]=999999`,
      )
      await expect(page.getByRole('link', { name: 'Careers', exact: true })).toBeVisible()
      const requestedParents = requests.flatMap((body) =>
        [...body.matchAll(/"parentID":\s*"?(\d+)"?/g)].map((match) => match[1]),
      )
      expect(requestedParents).toContain(String(about.id))
      expect(requestedParents).toContain(String(team.id))
      expect(requestedParents).not.toContain(String(offscreen.id))
      expect(requestedParents).not.toContain('999999')
      expect(requests.length).toBeLessThanOrEqual(3)
      await expect(page.getByRole('link', { name: 'Offscreen child', exact: true })).toHaveCount(0)
    } finally {
      await payload.delete({ collection: pagesSlug, id: child.id })
      await payload.delete({ collection: pagesSlug, id: offscreen.id })
      await payload.delete({ collection: pagesSlug, where: { id: { in: fillerIDs } } })
    }
  })

  test('should indent child connectors and titles by one tree column', async ({ page }) => {
    await page.goto(
      `${serverURL}/admin/collections/${pagesSlug}?sort=title&treeExpanded=${aboutID}`,
    )
    const parent = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: 'About us', exact: true }) })
    const child = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: 'Department 01', exact: true }) })
    await expect(child).toBeVisible()
    const connectorX = (row: typeof parent) =>
      row.locator('.tree-connectors__incoming').evaluate((line) => line.getBoundingClientRect().x)
    const parentX = await connectorX(parent)
    const childX = await connectorX(child)
    const parentPadding = await parent
      .locator('.tree-item')
      .evaluate((cell) => parseFloat(getComputedStyle(cell).paddingInlineStart))
    const childPadding = await child
      .locator('.tree-item')
      .evaluate((cell) => parseFloat(getComputedStyle(cell).paddingInlineStart))
    expect(parentPadding).toBeGreaterThan(0)
    expect(childX - parentX).toBeGreaterThan(0)
    expect(childPadding - parentPadding).toBeCloseTo(childX - parentX, 0)
    const childTitleX = await child
      .getByRole('link', { name: 'Department 01', exact: true })
      .evaluate((link) => link.getBoundingClientRect().x)
    expect(childTitleX).toBeGreaterThan(childX)
  })

  test('should continue root guides only when another root follows the expanded branch', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 480 })
    await page.goto(
      `${serverURL}/admin/collections/${pagesSlug}?sort=title&treeExpanded=${aboutID}`,
    )
    const followedChild = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: 'Department 01', exact: true }) })

    await expect(followedChild).toBeVisible()
    await expect(followedChild.locator('.tree-connectors__ancestor[data-level="0"]')).toHaveCount(1)
    await expect(
      page.locator(`tr[data-id="load-node:${aboutID}"] .tree-connectors__ancestor[data-level="0"]`),
    ).toHaveCount(1)
    await page.goto(
      `${serverURL}/admin/collections/${pagesSlug}?sort=-title&treeExpanded=${aboutID}`,
    )
    const terminalChild = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: 'Department 12', exact: true }) })

    await expect(terminalChild).toBeVisible()
    await expect(terminalChild.locator('.tree-connectors__ancestor[data-level="0"]')).toHaveCount(0)
    await expect(
      page.locator(`tr[data-id="load-node:${aboutID}"] .tree-connectors__ancestor[data-level="0"]`),
    ).toHaveCount(0)
  })

  test('should match document link styling between Tree and Table layouts', async ({ page }) => {
    const treeLink = page.locator('.table').getByRole('link', { name: 'Contact', exact: true })
    await expect(treeLink).toHaveCSS('text-decoration-line', 'underline')
    const readStyles = (element: HTMLElement) => {
      const style = getComputedStyle(element)
      return {
        color: style.textDecorationColor,
        decoration: style.textDecorationLine,
        offset: style.textUnderlineOffset,
        position: style.textUnderlinePosition,
        weight: style.fontWeight,
      }
    }
    const treeStyles = await treeLink.evaluate(readStyles)
    await page.getByRole('radio', { name: 'Table', exact: true }).check()
    await page.goto(`${serverURL}/admin/collections/${pagesSlug}?search=Contact&limit=10`)
    const tableLink = page.locator('.table').getByRole('link', { name: 'Contact', exact: true })
    await expect(tableLink).toBeVisible()
    expect(await tableLink.evaluate(readStyles)).toEqual(treeStyles)
  })

  test('should retain Grid browsing for nested document collections', async ({ page }) => {
    await page.getByRole('textbox', { name: 'Search', exact: true }).fill('Contact')
    await page.getByRole('radio', { name: 'Grid', exact: true }).check()
    await expect(
      page.locator('.card-grid').getByRole('link', { name: 'Contact', exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Expand: About us', exact: true })).toHaveCount(0)
  })

  test('should retain keyboard focus while switching layouts', async ({ page }, testInfo) => {
    const tableToggle = page.getByRole('radio', { name: 'Table', exact: true })
    await tableToggle.focus()
    await tableToggle.press('Space')
    await expect(page.getByRole('button', { name: 'Expand: About us', exact: true })).toHaveCount(0)
    await expect(tableToggle).toBeFocused()
    const treeToggle = page.getByRole('radio', { name: 'Tree', exact: true })
    await treeToggle.focus()
    await treeToggle.press('Space')
    await expect(page.getByRole('button', { name: 'Expand: About us', exact: true })).toBeVisible()
    await expect(treeToggle).toBeFocused()
    await page
      .locator('html')
      .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
    await expect(page.locator('html')).toHaveAttribute('data-enhanced-contrast', '')
    const results = await runAxeScan({
      page,
      testInfo,
      include: ['.collection-list'],
      screenshotViolations: false,
    })
    expect(results.violations).toEqual([])
  })

  test('should expand with the keyboard, append children on scroll and retain focus', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 480 })
    const expand = page.getByRole('button', { name: 'Expand: About us', exact: true })

    await expand.focus()
    await expect(expand).toBeFocused()
    await expand.press('Enter')

    const collapse = page.getByRole('button', { name: 'Collapse: About us', exact: true })

    await expect(collapse).toHaveAttribute('aria-expanded', 'true')
    await expect(collapse).toBeFocused()
    await page
      .getByRole('button', { name: 'Load more: About us', exact: true })
      .scrollIntoViewIfNeeded()
    await expect(page.getByRole('link', { name: 'Department 01', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Expand: Our team', exact: true }).click()
    await expect(page.getByRole('link', { name: 'Careers', exact: true })).toBeVisible()
    await expect(
      page
        .getByRole('gridcell')
        .filter({ has: page.getByRole('link', { name: 'Careers', exact: true }) }),
    ).toHaveAccessibleName('Parent document: Our team. Careers')
    await expect(
      page.getByRole('button', { name: 'Load more: About us', exact: true }),
    ).toHaveCount(0)

    await collapse.click()
    await expect(page.getByRole('link', { name: 'Careers', exact: true })).toHaveCount(0)
  })

  test('should keep the parent stable and show one aligned placeholder while a branch loads', async ({
    page,
  }) => {
    let release = () => {}
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })

    await page.route('**/admin/collections/nested-pages**', async (route) => {
      if (route.request().postData()?.includes('table-state')) {
        await pending
      }
      await route.continue()
    })
    try {
      const expand = page.getByRole('button', { name: 'Expand: About us', exact: true })
      const before = await expand.boundingBox()

      await expand.click()
      const collapse = page.getByRole('button', { name: 'Collapse: About us', exact: true })
      const loadingRow = page.locator('.nested-docs-continuation-row--pending')

      await expect(loadingRow.locator('.nested-docs-continuation-row__skeleton')).toBeVisible()
      await expect(collapse.locator('.icon--spinner')).toBeVisible()
      await expect(collapse).toBeFocused()
      expect(await collapse.boundingBox()).toEqual(before)
      await expect(loadingRow).toHaveCount(1)
      await expect(loadingRow.getByRole('gridcell')).toHaveCount(
        await page.locator('.table thead th').count(),
      )

      const parentRow = page.locator('tr').filter({ has: collapse })
      const parentHeight = (await parentRow.boundingBox())!.height
      const loadingHeight = (await loadingRow.boundingBox())!.height

      expect(Math.abs(parentHeight - loadingHeight)).toBeLessThanOrEqual(1)
      release()
      await expect(page.getByRole('link', { name: 'Our team', exact: true })).toBeVisible()
      await expect(loadingRow).toHaveCount(0)
      await expect(collapse.locator('.icon--spinner')).toHaveCount(0)
      await expect(collapse).toBeFocused()
    } finally {
      release()
    }
  })

  test('should reopen a cached branch without another request or list navigation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 480 })
    const requests: string[] = []
    page.on('request', (request) => {
      if (
        request.postData()?.includes('table-state') ||
        (request.method() === 'GET' && request.headers().rsc === '1')
      ) {
        requests.push(request.url())
      }
    })
    await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Expand: Our team', exact: true })).toBeVisible()
    const firstLoad = requests.length

    expect(firstLoad).toBeGreaterThan(0)
    await page.getByRole('button', { name: 'Collapse: About us', exact: true }).click()
    await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Expand: Our team', exact: true })).toBeVisible()
    expect(requests).toHaveLength(firstLoad)
  })

  test('should load more with the keyboard when automatic scrolling is unavailable', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const Observer = window.IntersectionObserver

      window.IntersectionObserver = class extends Observer {
        observe(target: Element) {
          if (!target.matches('.nested-docs-continuation-row')) {
            super.observe(target)
          }
        }
      }
    })
    await page.goto(`${serverURL}/admin/collections/${pagesSlug}?sort=-title&limit=10`)
    await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
    const loadMore = page.getByRole('button', { name: 'Load more: About us', exact: true })

    await expect(loadMore).toHaveText('Load more')
    await loadMore.focus()
    await loadMore.press('Enter')
    await expect(page.getByRole('link', { name: 'Department 01', exact: true })).toBeVisible()
    await expect
      .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.table'))))
      .toBe(true)
  })

  test('should append root documents on scroll and include them in select all', async ({
    page,
  }) => {
    const { totalDocs: rootCount } = await payload.find({
      collection: pagesSlug,
      draft: true,
      limit: 1,
      where: {
        or: [{ parent: { exists: false } }, { parent: { equals: null } }],
      },
    })
    const ids: number[] = []
    try {
      for (let index = 1; index <= 12; index++) {
        const doc = await payload.create({
          collection: pagesSlug,
          data: { title: `Scroll root ${String(index).padStart(2, '0')}` },
          overrideAccess: true,
        })
        ids.push(doc.id)
      }
      await page.setViewportSize({ width: 1280, height: 480 })
      await page.goto(`${serverURL}/admin/collections/${pagesSlug}?sort=-title&limit=10`)
      await expect(page.getByRole('button', { name: 'Next table page' })).toHaveCount(0)
      await page
        .getByRole('button', { name: 'Load more: Nested Pages', exact: true })
        .scrollIntoViewIfNeeded()
      await expect(page.getByRole('link', { name: 'About us', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: /^Scroll root/ })).toHaveCount(12)
      await page.getByRole('checkbox', { name: 'Select all rows', exact: true }).check()
      await expect(page.locator('.table tbody input[type="checkbox"]:checked')).toHaveCount(
        rootCount + ids.length,
      )
      await page.getByRole('checkbox', { name: 'Deselect all rows', exact: true }).press('Space')
      await expect(page.locator('.table tbody input[type="checkbox"]:checked')).toHaveCount(0)
    } finally {
      await payload.delete({
        collection: pagesSlug,
        where: { id: { in: ids } },
        overrideAccess: true,
      })
    }
  })

  test('should respect the collection base filter when loading a branch', async ({ page }) => {
    const {
      docs: [about],
    } = await payload.find({
      collection: pagesSlug,
      where: { title: { equals: 'About us' } },
      overrideAccess: true,
    })
    const hidden = await payload.create({
      collection: pagesSlug,
      data: { title: 'Hidden from tree', parent: about.id },
      overrideAccess: true,
    })
    try {
      await page.goto(`${serverURL}/admin/collections/${pagesSlug}?sort=-title&limit=10`)
      await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
      await expect(
        page.getByRole('button', { name: 'Expand: Our team', exact: true }),
      ).toBeVisible()
      await expect(page.getByRole('link', { name: 'Hidden from tree', exact: true })).toHaveCount(0)
    } finally {
      await payload.delete({ collection: pagesSlug, id: hidden.id, overrideAccess: true })
    }
  })

  test('should allow retry after a branch request fails', async ({ page }) => {
    let shouldFail = true
    await page.route('**/admin/collections/nested-pages**', async (route) => {
      if (shouldFail && route.request().postData()?.includes('table-state')) {
        shouldFail = false
        await route.abort()
      } else {
        await route.continue()
      }
    })
    await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
    const message = page.locator('.nested-docs-continuation-row [role="alert"]')
    const retry = page.getByRole('button', { name: 'Retry: About us', exact: true })

    await expect(message).toHaveText("Couldn't load items.")
    await expect
      .poll(async () => {
        const messageBox = (await message.boundingBox())!
        const retryBox = (await retry.boundingBox())!

        return Math.abs(messageBox.y + messageBox.height / 2 - retryBox.y - retryBox.height / 2)
      })
      .toBeLessThanOrEqual(1)
    await retry.click()
    await expect(page.getByRole('button', { name: 'Expand: Our team', exact: true })).toBeVisible()
    await expect(page.locator('.nested-docs-continuation-row [role="alert"]')).toHaveCount(0)
  })

  test('should open the real document editor with independent parent and folder controls', async ({
    page,
  }) => {
    await page.getByRole('radio', { name: 'Table', exact: true }).check()
    await page.getByRole('textbox', { name: 'Search', exact: true }).fill('Careers')
    await page.getByRole('link', { name: 'Careers', exact: true }).click()

    const editor = page.locator('.collection-edit')

    await expect(editor.getByLabel('Title', { exact: false })).toHaveValue('Careers')
    await expect(editor.locator('#field-parent')).toBeVisible()
    await expect(
      editor.locator('.relationship').filter({ hasText: 'Parent document' }),
    ).toBeVisible()
    await expect(
      editor.getByRole('button', { name: 'Folder location: None', exact: true }),
    ).toBeVisible()
  })

  test('should find descendants while searching and restore the expanded tree when cleared', async ({
    page,
  }, testInfo) => {
    await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
    await page.getByRole('textbox', { name: 'Search', exact: true }).fill('Careers')
    await expect(
      page.getByRole('status').filter({ hasText: 'Showing matching documents' }),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Careers', exact: true })).toBeVisible()
    await expect(page.locator('.collection-list__tree-search-banner .banner')).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('tree-search-banner.png') })
    await expect(page.getByRole('button', { name: 'Collapse: About us', exact: true })).toHaveCount(
      0,
    )

    await page.getByRole('button', { name: 'Clear All', exact: true }).click()
    await expect(page.locator('.collection-list__tree-search-banner')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Search', exact: true })).toHaveValue('')
    await expect(
      page.getByRole('button', { name: 'Collapse: About us', exact: true }),
    ).toBeVisible()
  })

  test('should move a selected parent and child directly under the same destination', async ({
    page,
  }) => {
    const {
      docs: [team],
    } = await payload.find({
      collection: pagesSlug,
      where: { title: { equals: 'Our team' } },
    })
    const {
      docs: [contact],
    } = await payload.find({
      collection: pagesSlug,
      where: { title: { equals: 'Contact' } },
    })
    const move = page.getByRole('button', { exact: true, name: 'Move' })

    await expect(move).toHaveCount(0)
    await page.getByRole('button', { exact: true, name: 'Expand: About us' }).click()
    await page.getByRole('checkbox', { name: /^Select About us/ }).check()
    await page.getByRole('checkbox', { name: /^Select Our team/ }).check()
    await move.press('Enter')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Move 2 Nested Pages', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { exact: true, name: 'About us' })).toBeDisabled()
    await dialog.getByRole('checkbox', { exact: true, name: 'Contact' }).check()

    try {
      await dialog.getByRole('button', { exact: true, name: 'Save Draft' }).click()
      await expect(dialog).toBeHidden()
      await page.getByRole('button', { exact: true, name: 'Expand: Contact' }).click()
      await expect(page.getByRole('link', { exact: true, name: 'About us' })).toBeVisible()
      await page.getByRole('button', { exact: true, name: 'Expand: Our team' }).click()
      await expect(page.getByRole('link', { exact: true, name: 'Careers' })).toBeVisible()

      const movedTeam = await payload.findByID({
        collection: pagesSlug,
        depth: 0,
        draft: true,
        id: team.id,
      })
      expect(movedTeam.parent).toBe(contact.id)
      const publishedTeam = await payload.findByID({
        collection: pagesSlug,
        depth: 0,
        id: team.id,
      })
      expect(publishedTeam.parent).toBe(aboutID)
    } finally {
      await payload.update({
        collection: pagesSlug,
        data: { parent: null },
        draft: true,
        id: aboutID,
      })
      await payload.update({
        collection: pagesSlug,
        data: { parent: aboutID },
        draft: true,
        id: team.id,
      })
    }
  })

  test('should include Parent in bulk Edit', async ({ page }) => {
    await page.getByRole('checkbox', { name: /^Select About us/ }).check()
    await page.getByRole('checkbox', { name: /^Select Contact/ }).check()
    await page.getByRole('button', { exact: true, name: 'Edit' }).click()

    const drawer = page.locator(`#edit-${pagesSlug}`)
    await drawer.getByRole('combobox').click()
    await expect(page.getByRole('option', { exact: true, name: 'Parent document' })).toBeVisible()
  })

  test('should move a selected parent in the draft tree and keep its child attached', async ({
    page,
  }) => {
    await page.getByRole('checkbox', { name: /^Select About us/ }).check()
    await page.getByRole('button', { exact: true, name: 'Move' }).press('Enter')

    const dialog = page.getByRole('dialog')
    const ownDestination = dialog.getByRole('button', { exact: true, name: 'About us' })

    await expect(ownDestination).toBeDisabled()
    await dialog.getByRole('checkbox', { exact: true, name: 'Contact' }).check()
    const saveDraft = dialog.getByRole('button', { exact: true, name: 'Save Draft' })

    try {
      await saveDraft.click()
      await expect(dialog).toBeHidden()
      await expect(page.getByRole('link', { exact: true, name: 'About us' })).toHaveCount(0)
      await page.getByRole('button', { exact: true, name: 'Expand: Contact' }).click()
      await page.getByRole('button', { exact: true, name: 'Expand: About us' }).click()
      await expect(page.getByRole('link', { exact: true, name: 'Our team' })).toBeVisible()

      const publishedAbout = await payload.findByID({ collection: pagesSlug, id: aboutID })
      expect(publishedAbout.parent).toBeFalsy()
    } finally {
      await payload.update({
        collection: pagesSlug,
        data: { parent: null },
        draft: true,
        id: aboutID,
      })
    }
  })

  test('should wait for confirmation before moving a page to the root', async ({ page }) => {
    const {
      docs: [team],
    } = await payload.find({
      collection: pagesSlug,
      where: { title: { equals: 'Our team' } },
    })
    await page.getByRole('button', { exact: true, name: 'Expand: About us' }).click()
    await page.getByRole('checkbox', { name: /^Select Our team/ }).check()

    const move = page.getByRole('button', { exact: true, name: 'Move' })
    const dialog = page.getByRole('dialog')
    const root = dialog.getByRole('button', { exact: true, name: 'Move to Root' })
    const confirm = dialog.getByRole('button', { exact: true, name: 'Save Draft' })

    await move.press('Enter')
    await expect(confirm).toBeDisabled()
    await root.press('Enter')
    await expect(root).toHaveAttribute('aria-pressed', 'true')
    await expect(confirm).toBeEnabled()
    await expect(dialog.getByText('No Parent', { exact: true })).toBeVisible()

    const pendingTeam = await payload.findByID({ collection: pagesSlug, draft: true, id: team.id })
    expect(
      typeof pendingTeam.parent === 'object' ? pendingTeam.parent?.id : pendingTeam.parent,
    ).toBe(aboutID)

    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()
    await move.click()
    await expect(confirm).toBeDisabled()

    try {
      await root.click()
      await confirm.click()
      await expect(dialog).toBeHidden()
      await expect(
        page.getByRole('button', { exact: true, name: 'Expand: Our team' }),
      ).toBeVisible()

      const movedTeam = await payload.findByID({ collection: pagesSlug, draft: true, id: team.id })
      expect(movedTeam.parent).toBeFalsy()
    } finally {
      await payload.update({
        collection: pagesSlug,
        data: { parent: aboutID },
        draft: true,
        id: team.id,
      })
    }
  })

  test('should clear a hidden child selection when its branch closes', async ({ page }) => {
    await page.getByRole('button', { name: 'Expand: About us', exact: true }).click()
    await page.getByRole('checkbox', { name: /^Select Department 12/ }).check()
    await expect(page.locator('.list-selection__count')).toContainText('1 selected')

    await page.getByRole('button', { name: 'Collapse: About us', exact: true }).click()

    await expect(page.locator('.list-selection__count')).toHaveCount(0)
  })
})
