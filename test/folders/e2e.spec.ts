import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Config } from './payload-types.js'

import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { folderSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

test('should assign selected Media to a folder chosen in bulk Edit', async ({ page }) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname })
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
      await initPage({ page, serverURL })
      await page.goto(`${serverURL}/admin/collections/media`)
      for (const filename of [first.filename, second.filename]) {
        const card = page.getByRole('button', { exact: true, name: filename })
        const rowCheckbox = page.getByRole('checkbox', { name: `Select ${filename}, Row` })
        await expect(async () => {
          const isGrid = await card.isVisible()
          if (isGrid && (await card.getAttribute('aria-pressed')) !== 'true') {
            await card.getByRole('img').click({ timeout: 750 })
          } else if (!isGrid) {
            await rowCheckbox.check({ timeout: 750 })
          }

          const isSelected = isGrid
            ? (await card.getAttribute('aria-pressed')) === 'true'
            : await rowCheckbox.isChecked()
          expect(isSelected).toBe(true)
        }).toPass({ timeout: 5000 })
      }
      await page.getByRole('button', { exact: true, name: 'Edit' }).click()

      const drawer = page.getByRole('dialog', { name: 'Editing 2 Media' })
      await drawer.getByRole('combobox').click()
      await page.getByRole('option', { exact: true, name: 'Folder' }).click()

      const selectFolder = drawer.getByRole('button', { exact: true, name: 'Select Folder' })
      await expect(selectFolder.locator('.colored-folder-icon')).toHaveAttribute(
        'data-placement',
        'hierarchy-field',
      )
      await expect(selectFolder).toBeEnabled()
      await selectFolder.press('Enter')

      const picker = page.getByRole('dialog', { name: 'Select a value' })
      await expect(picker).toBeVisible()
      await expect(
        picker.getByRole('checkbox', { exact: true, name: 'Documentation' }),
      ).toBeDisabled()
      await picker.getByRole('button', { exact: true, name: 'Marketing' }).click()
      await picker.getByRole('checkbox', { exact: true, name: 'Landing Pages' }).check()
      await expect(picker.locator('.colored-folder-icon').first()).toHaveAttribute(
        'data-placement',
        'move-drawer',
      )
      await picker.getByRole('button', { exact: true, name: 'Confirm' }).click()
      await expect(picker).toBeHidden()

      await expect
        .poll(async () => {
          const { folder } = await payload.findByID({
            collection: 'media',
            depth: 0,
            id: first.id,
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
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname })
  const filenames = ['cover-art.png', 'editorial-thumbnail.png']
  const buffer = await readFile(path.resolve(dirname, 'seed/image.png'))
  const {
    docs: [landingPages],
  } = await payload.find({ collection: folderSlug, where: { name: { equals: 'Landing Pages' } } })
  const {
    docs: [brandAssets],
  } = await payload.find({ collection: folderSlug, where: { name: { equals: 'Brand Assets' } } })

  const findUploads = () =>
    payload.find({ collection: 'media', depth: 0, where: { filename: { in: filenames } } })

  try {
    await initPage({ page, serverURL })
    await page.goto(`${serverURL}/admin/collections/media`)
    await page.getByRole('button', { exact: true, name: 'Bulk Upload' }).click()
    await page
      .locator('.dropzone input[type="file"]')
      .setInputFiles(filenames.map((name) => ({ buffer, mimeType: 'image/png', name })))

    const upload = page.getByRole('dialog', { name: 'Bulk Upload' })
    const selectFolder = upload.getByRole('button', { exact: true, name: 'Select Folder' })
    await expect(selectFolder.locator('.colored-folder-icon')).toHaveAttribute(
      'data-placement',
      'hierarchy-field',
    )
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
    await expect(editAllPicker.locator('.colored-folder-icon')).toHaveAttribute(
      'data-placement',
      'hierarchy-field',
    )
    await editAllPicker.click()

    const picker = page.getByRole('dialog', { name: 'Select a value' })
    await picker.getByRole('button', { exact: true, name: 'Marketing' }).click()
    await picker.getByRole('checkbox', { exact: true, name: 'Landing Pages' }).check()
    await expect(picker.locator('.colored-folder-icon').first()).toHaveAttribute(
      'data-placement',
      'move-drawer',
    )
    await picker.getByRole('button', { exact: true, name: 'Confirm' }).click()
    await editAll.getByRole('button', { exact: true, name: 'Apply Changes' }).click()
    await expect(editAll).toBeHidden()
    await expect.poll(async () => (await findUploads()).totalDocs).toBe(0)

    await upload.getByRole('button', { name: /^editorial-thumbnail\.png/ }).click()
    await expect(upload.getByText('Landing Pages', { exact: true })).toBeVisible()
    await expect(selectFolder).toBeEnabled()
    await selectFolder.press('Enter')
    await picker.getByRole('checkbox', { exact: true, name: 'Brand Assets' }).check()
    await expect(picker.locator('.colored-folder-icon').first()).toHaveAttribute(
      'data-placement',
      'move-drawer',
    )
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
    await Promise.all(docs.map(({ id }) => payload.delete({ collection: 'media', id })))
  }
})
