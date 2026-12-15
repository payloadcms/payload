import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { folderSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const folderFieldIcon = `.collection-icon[data-collection="${folderSlug}"][data-placement="hierarchy-field"] .colored-folder-icon`
const moveDrawerIcon = `.collection-icon[data-collection="${folderSlug}"][data-placement="move-drawer"] .colored-folder-icon`

let payload: PayloadTestSDK<Config>
let serverURL: string

test.beforeAll(async ({ browser }, testInfo) => {
  testInfo.setTimeout(TEST_TIMEOUT_LONG)
  ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
  // Compile the media route before the first test's navigation timeout starts.
  const context = await browser.newContext()
  try {
    const { page } = await initPage({ context, serverURL })
    await page.goto(`${serverURL}/admin/collections/media`, { timeout: TEST_TIMEOUT_LONG })
  } finally {
    await context.close()
  }
})

async function openBulkFolderPicker({
  filenames,
  page,
}: {
  filenames: (null | string | undefined)[]
  page: Page
}) {
  await initPage({ page, serverURL })
  await page.goto(`${serverURL}/admin/collections/media`, { waitUntil: 'domcontentloaded' })
  for (const filename of filenames) {
    assert(filename, 'Expected a filename for the uploaded media')
    const card = page.getByRole('button', { exact: true, name: filename })
    const rowCheckbox = page.getByRole('checkbox', { name: `Select ${filename}, Row` })
    await expect(card.or(rowCheckbox)).toBeVisible()
    if (await card.isVisible()) {
      await card.press('Space')
      await expect(card).toHaveAttribute('aria-pressed', 'true')
    } else {
      await rowCheckbox.check()
    }
  }
  await page.getByRole('button', { exact: true, name: 'Edit' }).click()

  const drawer = page.getByRole('dialog', { name: `Editing ${filenames.length} Media` })
  await drawer.getByRole('combobox').click()
  await page.getByRole('option', { exact: true, name: 'Folder' }).click()

  const selectFolder = drawer.getByRole('button', { exact: true, name: 'Select Folder' })
  await expect(selectFolder.locator(folderFieldIcon)).toBeVisible()
  await expect(selectFolder).toBeEnabled()
  await selectFolder.press('Enter')

  return { drawer, picker: page.getByRole('dialog', { name: 'Select a value' }) }
}

test('should use the folder header picker when creating a folder from bulk Edit', async ({
  page,
}) => {
  const {
    docs: [media],
  } = await payload.find({ collection: 'media', limit: 1, overrideAccess: true })
  assert(media, 'Expected seeded media')
  const { picker } = await openBulkFolderPicker({ filenames: [media.filename], page })
  await picker.getByRole('button', { name: 'New Folder All' }).click()

  const folder = page.getByRole('dialog', { name: 'Creating new Folder' })
  await folder.getByRole('combobox', { name: 'Allowed types' }).click()
  await page.getByRole('option', { exact: true, name: 'Media' }).click()
  await folder.getByRole('textbox', { exact: true, name: 'Name' }).click()
  await expect(folder.getByRole('combobox', { name: 'Parent' })).toHaveCount(0)
  await folder.getByRole('button', { name: /Folder location/ }).click()

  const parent = page.getByRole('dialog', { name: 'Select a value' })
  await expect(parent.getByRole('checkbox', { name: 'Documentation' })).toBeDisabled()
  await parent.getByRole('button', { exact: true, name: 'Marketing' }).click()
  await expect(parent.getByRole('checkbox', { name: 'Landing Pages' })).toBeEnabled()
})

test('should assign selected Media to a folder chosen in bulk Edit', async ({ page }) => {
  const {
    docs: [brandAssets],
  } = await payload.find({
    collection: folderSlug,
    overrideAccess: true,
    where: { name: { equals: 'Brand Assets' } },
  })
  const {
    docs: [landingPages],
  } = await payload.find({
    collection: folderSlug,
    overrideAccess: true,
    where: { name: { equals: 'Landing Pages' } },
  })
  assert(brandAssets && landingPages, 'Expected both seeded folders')

  const filePath = path.resolve(dirname, 'seed/image.png')
  const first = await payload.create({
    collection: 'media',
    data: { folder: brandAssets.id },
    filePath,
    overrideAccess: true,
  })

  try {
    const second = await payload.create({
      collection: 'media',
      data: {},
      filePath,
      overrideAccess: true,
    })

    try {
      const { drawer, picker } = await openBulkFolderPicker({
        filenames: [first.filename, second.filename],
        page,
      })
      await expect(picker).toBeVisible()
      await expect(
        picker.getByRole('checkbox', { exact: true, name: 'Documentation' }),
      ).toBeDisabled()
      await picker.getByRole('button', { exact: true, name: 'Marketing' }).click()
      await picker.getByRole('checkbox', { exact: true, name: 'Landing Pages' }).check()
      await expect(picker.locator(moveDrawerIcon).first()).toBeVisible()
      await picker.getByRole('button', { exact: true, name: 'Confirm' }).click()
      await expect(picker).toBeHidden()

      await expect
        .poll(async () => {
          const { folder } = await payload.findByID({
            collection: 'media',
            depth: 0,
            id: first.id,
            overrideAccess: true,
          })
          return folder
        })
        .toBe(brandAssets.id)

      await drawer.getByRole('button', { exact: true, name: 'Save' }).click()
      await expect(drawer).toBeHidden()

      await expect
        .poll(async () => {
          const { docs } = await payload.find({
            collection: 'media',
            depth: 0,
            overrideAccess: true,
            where: { id: { in: [first.id, second.id] } },
          })
          return docs.map(({ folder }) => folder)
        })
        .toEqual([landingPages.id, landingPages.id])
    } finally {
      await payload.delete({ collection: 'media', id: second.id, overrideAccess: true })
    }
  } finally {
    await payload.delete({ collection: 'media', id: first.id, overrideAccess: true })
  }
})

test('should set folders for queued Media in bulk Upload', async ({ page }) => {
  test.slow()
  const filenames = ['cover-art.png', 'editorial-thumbnail.png']
  const buffer = await readFile(path.resolve(dirname, 'seed/image.png'))
  const {
    docs: [landingPages],
  } = await payload.find({
    collection: folderSlug,
    overrideAccess: true,
    where: { name: { equals: 'Landing Pages' } },
  })
  const {
    docs: [brandAssets],
  } = await payload.find({
    collection: folderSlug,
    overrideAccess: true,
    where: { name: { equals: 'Brand Assets' } },
  })

  assert(brandAssets && landingPages, 'Expected both seeded folders')

  const findUploads = () =>
    payload.find({
      collection: 'media',
      depth: 0,
      overrideAccess: true,
      where: { filename: { in: filenames } },
    })

  try {
    await initPage({ page, serverURL })
    await page.goto(`${serverURL}/admin/collections/media`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { exact: true, name: 'Bulk Upload' }).click()
    await page
      .locator('.dropzone input[type="file"]')
      .setInputFiles(filenames.map((name) => ({ buffer, mimeType: 'image/png', name })))

    const upload = page.getByRole('dialog', { name: 'Bulk Upload' })
    const selectFolder = upload.getByRole('button', { exact: true, name: 'Select Folder' })
    await expect(selectFolder.locator(folderFieldIcon)).toBeVisible()
    const thumbnailField = upload.getByRole('textbox', {
      exact: true,
      name: 'Test Admin Thumbnail',
    })
    await thumbnailField.fill('Hide Folder')
    await expect(selectFolder).toBeHidden()
    await thumbnailField.clear()
    await expect(selectFolder).toBeEnabled()
    await upload.getByRole('button', { exact: true, name: 'Edit all' }).click()

    const editAll = page.getByRole('dialog', { name: 'Editing 2 Media' })
    await editAll.getByRole('combobox', { name: 'Select fields to edit' }).click()
    await page.getByRole('option', { exact: true, name: 'Folder' }).click()
    const editAllPicker = editAll.getByRole('button', { exact: true, name: 'Select Folder' })
    await expect(editAllPicker.locator(folderFieldIcon)).toBeVisible()
    await editAllPicker.click()

    const picker = page.getByRole('dialog', { name: 'Select a value' })
    await picker.getByRole('button', { exact: true, name: 'Marketing' }).click()
    await picker.getByRole('checkbox', { exact: true, name: 'Landing Pages' }).check()
    await expect(picker.locator(moveDrawerIcon).first()).toBeVisible()
    await picker.getByRole('button', { exact: true, name: 'Confirm' }).click()
    await editAll.getByRole('button', { exact: true, name: 'Apply Changes' }).click()
    await expect(editAll).toBeHidden()
    await expect.poll(async () => (await findUploads()).totalDocs).toBe(0)

    await upload.getByRole('button', { name: /^editorial-thumbnail\.png/ }).click()
    await expect(upload.getByText('Landing Pages', { exact: true })).toBeVisible()
    await expect(selectFolder).toBeEnabled()
    await selectFolder.press('Enter')
    await picker.getByRole('checkbox', { exact: true, name: 'Brand Assets' }).check()
    await expect(picker.locator(moveDrawerIcon).first()).toBeVisible()
    await picker.getByRole('button', { exact: true, name: 'Confirm' }).click()
    await upload.getByRole('button', { exact: true, name: 'Save' }).click()

    await expect
      .poll(async () => {
        const { docs } = await findUploads()
        return Object.fromEntries(docs.map(({ filename, folder }) => [filename, folder]))
      })
      .toEqual({ 'cover-art.png': landingPages.id, 'editorial-thumbnail.png': brandAssets.id })
  } finally {
    const { docs } = await findUploads()
    await Promise.all(
      docs.map(({ id }) => payload.delete({ collection: 'media', id, overrideAccess: true })),
    )
  }
})
