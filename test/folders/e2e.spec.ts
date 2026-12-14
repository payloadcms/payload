import { expect, test } from '@playwright/test'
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
      await page.getByRole('button', { exact: true, name: first.filename }).press('Space')
      await page.getByRole('button', { exact: true, name: second.filename }).press('Space')
      await page.getByRole('button', { exact: true, name: 'Edit' }).click()

      const drawer = page.locator('#edit-media')
      await drawer.getByRole('combobox').click()
      await page.getByRole('option', { exact: true, name: 'Folder' }).click()

      const selectFolder = drawer.getByRole('button', { exact: true, name: 'Select Folder' })
      await expect(selectFolder).toBeEnabled()
      await selectFolder.press('Enter')

      const picker = page.getByRole('dialog', { name: 'Select a value' })
      await expect(picker).toBeVisible()
      await expect(
        picker.getByRole('checkbox', { exact: true, name: 'Documentation' }),
      ).toBeDisabled()
      await picker.getByRole('button', { exact: true, name: 'Marketing' }).click()
      await picker.getByRole('checkbox', { exact: true, name: 'Landing Pages' }).check()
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
