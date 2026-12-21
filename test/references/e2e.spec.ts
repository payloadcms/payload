import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import { dirname } from 'path'
import { formatAdminURL } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { Config } from './payload-types.js'

import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { regularUser } from '../credentials.js'

test('a North Studio editor sees the northern and shared editions without the southern tenant name', async ({
  page,
}) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const {
    docs: [photo],
  } = await payload.find({
    overrideAccess: true,
    collection: 'assets',
    where: { title: { equals: 'Field atlas photograph' } },
  })
  await initPage({ page, serverURL })
  const login = await page.request.post(
    formatAdminURL({ serverURL, apiRoute: '/api', path: '/users/login' }),
    { data: regularUser },
  )
  await expect(login).toBeOK()
  await page.goto(new AdminUrlUtil(serverURL, 'assets').edit(photo!.id))
  await page.getByRole('link', { name: 'References', exact: true }).click()
  const view = page.locator('.reference-view')
  await expect(view.getByRole('link', { name: 'Mountain field guide' })).toBeVisible()
  await expect(view.getByRole('link', { name: 'Shared survey index' })).toBeVisible()
  await expect(view.getByRole('link', { name: 'Coastal field guide' })).toHaveCount(0)
  await expect(view.getByText('South Studio', { exact: true })).toHaveCount(0)
})

test('opens a polymorphic upload source without duplicate React keys', async ({ page }) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const {
    docs: [photo],
  } = await payload.find({
    collection: 'assets',
    overrideAccess: true,
    where: { title: { equals: 'Field atlas photograph' } },
  })
  const keyWarnings: string[] = []
  page.on('console', (message) => {
    if (/same key|unique ["']?key/i.test(message.text())) {
      keyWarnings.push(message.text())
    }
  })
  await initPage({ page, serverURL })
  await page.goto(new AdminUrlUtil(serverURL, 'assets').edit(photo!.id))
  await page.getByRole('link', { name: 'References', exact: true }).click()
  await page.getByRole('link', { name: 'Mountain field guide', exact: true }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.locator('#field-mixedUploads .upload-field-card')).toHaveCount(2)
  await drawer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(() => keyWarnings).toEqual([])
})

test('switches a single source to French and opens the labeled field without changing the page locale', async ({
  page,
}) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const {
    docs: [photo],
  } = await payload.find({
    collection: 'assets',
    overrideAccess: true,
    where: { title: { equals: 'Field atlas photograph' } },
  })
  const url = new URL(new AdminUrlUtil(serverURL, 'assets').edit(photo!.id))
  url.searchParams.set('locale', 'en')
  await initPage({ page, serverURL })
  await page.goto(url.toString())
  await page.getByRole('link', { name: 'References', exact: true }).click()
  const view = page.locator('.reference-view')
  const mountain = view
    .locator('.reference-view__groups > li')
    .filter({ has: page.getByRole('link', { name: 'Mountain field guide' }) })
  const coastal = view
    .locator('.reference-view__groups > li')
    .filter({ has: page.getByRole('link', { name: 'Coastal field guide' }) })
  await expect(mountain).toContainText(/Locales.*2/)
  await mountain.getByRole('button', { name: /Mountain field guide.*locations/i }).click()
  const selector = mountain.getByRole('combobox', { name: 'Locale', exact: true })
  await expect(
    mountain.getByRole('link', { name: 'Mountain field guide', exact: true }),
  ).toHaveAttribute('href', /locale=en/)
  await selector.press('ArrowDown')
  await expect(page.getByRole('option')).toHaveCount(2)
  await page.getByRole('option', { name: /^French / }).click()
  await coastal.getByRole('button', { name: /Coastal field guide.*locations/i }).click()
  await expect(coastal.getByText('Locale · French', { exact: true })).toBeVisible()
  await expect(coastal.getByRole('combobox')).toHaveCount(0)
  await expect(coastal.getByRole('link', { name: 'Edition artwork', exact: true })).toHaveAttribute(
    'href',
    /locale=fr/,
  )
  await expectAccessible({ page, selector: '.reference-view' })
  await page
    .locator('html')
    .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
  await expectAccessible({ page, selector: '.reference-view' })
  await page
    .locator('html')
    .evaluate((element) => element.removeAttribute('data-enhanced-contrast'))
  const source = mountain.getByRole('link', { name: 'Mountain field guide', exact: true })
  await expect(source).toHaveAttribute('href', /locale=fr/)
  await source.click()
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /Introduction/ })).toHaveValue(
    'Carnet de montagne',
  )
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(source).toHaveAttribute('href', /locale=fr/)
  await expect(page).toHaveURL(/locale=en/)
})

test('keeps a nested Body group together when more locations are loaded', async ({ page }) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const {
    docs: [photo],
  } = await payload.find({
    collection: 'assets',
    overrideAccess: true,
    where: { title: { equals: 'Field atlas photograph' } },
  })
  const url = new URL(new AdminUrlUtil(serverURL, 'assets').edit(photo!.id))
  url.searchParams.set('locale', 'en')
  await initPage({ page, serverURL })
  await page.goto(url.toString())
  await page.getByRole('link', { name: 'References', exact: true }).click()
  const mountain = page
    .locator('.reference-view__groups > li')
    .filter({ has: page.getByRole('link', { name: 'Mountain field guide' }) })
  await mountain.getByRole('button', { name: /Mountain field guide.*locations/i }).click()
  const fields = mountain.locator('.reference-view__field')
  await expect(fields.first()).toHaveText('Portrait')
  const body = mountain.getByRole('list', { name: 'Body', exact: true })
  await expect(body.getByRole('link')).toHaveCount(1)
  const more = mountain.getByRole('button', { name: 'Load more' })
  await more.press('Enter')
  await expect(fields).toHaveCount(26)
  await expect(body.getByRole('link')).toHaveCount(6)
  await expect(body.getByRole('link').nth(1)).toHaveText('Cited work')
  await expect(body.getByRole('link').nth(2)).toHaveText('Upload')
  await expect(body.getByRole('link').nth(4)).toHaveText('Lead photograph')
  await expect(mountain.getByRole('heading', { name: 'Body', exact: true })).toHaveCount(1)
  const child = body.getByRole('link', { name: 'Body › Cited work' })
  await expect(child).toBeFocused()
  await child.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('[data-field-path="body"]')).toBeFocused()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(child).toBeFocused()
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => body.evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true)
  await expectAccessible({ page, selector: '.reference-view' })
})

test('groups repeated nested slide fields under their shared ancestors', async ({ page }) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const {
    docs: [photo],
  } = await payload.find({
    collection: 'assets',
    depth: 0,
    overrideAccess: true,
    where: { title: { equals: 'Field atlas photograph' } },
  })
  const edition = await payload.create({
    collection: 'editions',
    overrideAccess: true,
    data: {
      title: 'Nested slide group',
      tenant: photo!.tenant,
      layout: [{ blockType: 'gallery', slides: [{ image: photo!.id }, { image: photo!.id }] }],
    },
  })
  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, 'assets').edit(photo!.id))
    await page.getByRole('link', { name: 'References', exact: true }).click()
    await page.getByRole('button', { name: /Nested slide group.*locations/i }).click()
    const layout = page.getByRole('list', { name: 'Layout', exact: true })
    const slides = layout.getByRole('list', { name: 'Gallery › Slides', exact: true })
    await expect(
      slides.getByRole('link', { name: 'Layout › Gallery › Slides › Image', exact: true }),
    ).toHaveCount(2)
    await expect(slides.getByRole('link').first()).toHaveText('Image')
  } finally {
    await payload.delete({ collection: 'editions', id: edition.id, overrideAccess: true })
  }
})

test('shows both tenants for a shared photograph and opens a French field in its own locale', async ({
  page,
}) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const {
    docs: [photo],
  } = await payload.find({
    overrideAccess: true,
    collection: 'assets',
    where: { title: { equals: 'Field atlas photograph' } },
  })
  const url = new URL(new AdminUrlUtil(serverURL, 'assets').edit(photo!.id))
  url.searchParams.set('locale', 'fr')
  await initPage({ page, serverURL })
  await page.goto(url.toString())
  await page.getByRole('link', { name: 'References', exact: true }).click()
  const view = page.locator('.reference-view')
  const shared = view.locator('.reference-view__source').filter({ hasText: 'Shared survey index' })
  await expect(shared.getByText('North Studio', { exact: true })).toBeVisible()
  await expect(shared.getByText('South Studio', { exact: true })).toBeVisible()
  await view.getByRole('button', { name: /Coastal field guide.*locations/i }).click()
  const use = view.getByRole('link', { name: 'Edition artwork', exact: true })
  await expect(use).toHaveAttribute('href', /locale=fr/)
  await use.click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('textbox', { name: /Introduction/ })).toHaveValue(
    'Étude des marées',
  )
  await drawer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(use).toBeFocused()
  await page.setViewportSize({ width: 320, height: 720 })
  const sharedTitle = shared.getByRole('link', { name: 'Shared survey index' })
  await expect(sharedTitle).toBeInViewport()
  await expect
    .poll(() => sharedTitle.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true)
  await expect
    .poll(() => shared.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true)
  url.searchParams.set('locale', 'en')
  await page.goto(url.toString())
})

async function expectAccessible({ page, selector }: { page: Page; selector: string }) {
  await expect
    .poll(async () => {
      const { violations } = await runAxeScan({ include: [selector], page, testInfo: test.info() })
      return violations
    })
    .toEqual([])
}

test('shows the total and expands a named source from the keyboard on a narrow screen', async ({
  page,
}) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const [cover, unused] = await Promise.all(
    ['Field notes cover', 'Alternate cover'].map(async (title) => {
      const { docs } = await payload.find({
        collection: 'media',
        overrideAccess: true,
        where: { title: { equals: title } },
      })
      return docs[0]!
    }),
  )
  const media = new AdminUrlUtil(serverURL, 'media')
  await page.setViewportSize({ width: 390, height: 844 })
  await initPage({ page, serverURL })
  const coverURL = new URL(media.edit(cover!.id))
  coverURL.searchParams.set('locale', 'en')
  await page.goto(coverURL.toString())
  await page.getByRole('link', { name: 'References', exact: true }).click()
  const view = page.locator('.reference-view')
  await expect(view.locator('.reference-view__heading')).toHaveText(/8 locations/)
  const toggle = view.getByRole('button', { name: /Field notes.*3 locations/i })
  await toggle.focus()
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(view.getByRole('link', { name: 'Body › Image', exact: true })).toBeVisible()
  await expect(view.getByText('Published', { exact: true })).toHaveCount(3)
  await expectAccessible({ page, selector: '.reference-view' })
  const referencesURL = page.url()
  await page.setViewportSize({ width: 390, height: 460 })
  const location = view.getByRole('link', { name: 'Body › Image', exact: true })
  await location.press('Enter')
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('textbox', { name: 'Title' })).toHaveValue('Field notes')
  await expect(drawer.locator('[data-field-path="body"]')).toBeInViewport()
  await expect(drawer.locator('[data-field-path="body"]')).toBeFocused()
  await expect(page).toHaveURL(referencesURL)
  await drawer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(location).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const globalTitle = view.getByRole('link', { name: 'Settings', exact: true })
  await globalTitle.click()
  await expect(drawer.locator('.global-edit--settings')).toBeVisible()
  await expect(page).toHaveURL(referencesURL)
  await page.keyboard.press('Escape')
  await expect(globalTitle).toBeFocused()
  await toggle.press('Space')
  await expect(toggle).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(view.getByRole('link', { name: 'Body › Image', exact: true })).toBeHidden()
  await page.goto(media.edit(unused!.id))
  await page.getByRole('link', { name: 'References', exact: true }).click()
  await expect(view.getByRole('status')).toHaveText('No uses are visible to you.')
})

test('opens a reference location and confirms moving the referenced document to Trash', async ({
  page,
}) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const media = await payload.create({
    overrideAccess: true,
    collection: 'media',
    data: { title: 'Test cover' },
  })
  const source = await payload.create({
    overrideAccess: true,
    collection: 'articles',
    data: {
      _status: 'published',
      title: 'Reference browser test',
      hero: media.id,
      gallery: [{ image: media.id }],
    },
  })

  await initPage({ page, serverURL })
  const mediaURL = new AdminUrlUtil(serverURL, 'media')
  await page.goto(mediaURL.edit(media.id))
  await page.getByRole('link', { name: 'References', exact: true }).click()
  const sourceLink = page.getByRole('link', { name: source.title, exact: true })
  await expect(sourceLink).toHaveAttribute(
    'href',
    new RegExp(`/collections/articles/${source.id}\\?locale=en$`),
  )
  await page.getByRole('button', { name: /2 locations/i }).click()
  await expect(page.getByRole('link', { name: 'Gallery › Image', exact: true })).toBeVisible()
  const referencesURL = page.url()
  await sourceLink.click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('textbox', { name: 'Title' })).toHaveValue(source.title)
  await expect(page).toHaveURL(referencesURL)
  const updatedTitle = 'Updated reference browser test'
  await drawer.getByRole('textbox', { name: 'Title' }).fill(updatedTitle)
  await drawer.locator('#action-save').click()
  const updatedSourceLink = page
    .locator('.reference-view')
    .getByRole('link', { name: updatedTitle, exact: true, includeHidden: true })
  await expect(updatedSourceLink).toHaveCount(1)
  await drawer.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(updatedSourceLink).toBeFocused()
  await expect(page).toHaveURL(referencesURL)
  await page.goto(mediaURL.edit(media.id))
  await page.locator('.doc-controls__popup').click()
  await page.locator('#action-delete').click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await expect(dialog.getByRole('link', { name: 'View uses' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Continue anyway' })).toBeVisible()
  await expectAccessible({ page, selector: '[role="alertdialog"]' })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.locator('.doc-controls__popup button').first()).toBeFocused()
  await page.locator('.doc-controls__popup').click()
  await page.locator('#action-delete').click()
  await dialog.getByRole('button', { name: 'Continue anyway' }).click()
  await expect(page).toHaveURL((url) => url.pathname === new URL(mediaURL.list).pathname)
  await expect
    .poll(
      async () =>
        (
          await payload.findByID({
            collection: 'media',
            id: media.id,
            overrideAccess: true,
            trash: true,
          })
        ).deletedAt,
    )
    .toBeTruthy()
  await page.goto(mediaURL.trashEdit(media.id))
  await page.locator('#action-permanently-delete').click()
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await dialog.getByRole('link', { name: 'View uses' }).click()
  await expect(updatedSourceLink).toBeVisible()
  await page.goBack()
  await page.locator('#action-permanently-delete').click()
  await dialog.getByRole('button', { name: 'Continue anyway' }).click()
  await expect(page).toHaveURL((url) => url.pathname === new URL(mediaURL.trash).pathname)
  await expect
    .poll(
      async () =>
        (
          await payload.find({
            collection: 'media',
            overrideAccess: true,
            trash: true,
            where: { id: { equals: media.id } },
          })
        ).docs.length,
    )
    .toBe(0)
})

test('continues a bulk delete for reviewed targets only', async ({ page }) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({
    dirname: dirname(fileURLToPath(import.meta.url)),
  })
  const target = await payload.create({
    collection: 'media',
    data: { title: 'Bulk reference test' },
    overrideAccess: true,
  })
  await payload.create({
    collection: 'articles',
    data: { _status: 'published', title: 'Bulk source', hero: target.id },
    overrideAccess: true,
  })
  const url = new AdminUrlUtil(serverURL, 'media')
  await initPage({ page, serverURL })
  await page.goto(url.list)
  const row = page
    .getByRole('row')
    .filter({ has: page.locator(`a[href="/admin/collections/media/${target.id}"]`) })
  await row.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog
    .getByRole('button', { name: 'Continue with documents that do not need confirmation' })
    .click({ timeout: 6000 })
  await expect(dialog.getByRole('link', { name: String(target.id), exact: true })).toHaveAttribute(
    'href',
    new RegExp(`/media/${target.id}/references$`),
  )
  await dialog.getByRole('button', { name: 'Continue anyway' }).click()
  await expect(dialog).toBeHidden()
  await expect
    .poll(
      async () =>
        (
          await payload.findByID({
            collection: 'media',
            id: target.id,
            overrideAccess: true,
            trash: true,
          })
        ).deletedAt,
    )
    .toBeTruthy()
})
