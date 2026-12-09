import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { folderFieldName, foldersSlug, localizedPagesSlug, pagesSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

let payload: PayloadTestSDK<Config>
let serverURL: string

test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(TEST_TIMEOUT_LONG)
  ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
  const existingUsers = await payload.find({
    collection: 'users',
    overrideAccess: true,
    where: { email: { equals: 'dev@payloadcms.com' } },
  })
  if (existingUsers.docs.length === 0) {
    await payload.create({
      collection: 'users',
      data: { email: 'dev@payloadcms.com', password: 'test' },
      overrideAccess: true,
    })
  }
})

test('bulk deleting a hierarchy item trashes it and its descendants', async ({ page }) => {
  const parent = await payload.create({
    collection: foldersSlug,
    data: { title: 'Bulk trash parent' },
    overrideAccess: true,
  })
  const child = await payload.create({
    collection: foldersSlug,
    data: { title: 'Bulk trash child', [folderFieldName]: parent.id },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    await expect(confirmation).toContainText('trash')
    await expect(confirmation.locator('#delete-forever')).toBeVisible()
    await confirmation.locator('[data-dialog-action="confirm"]').click()

    await expect
      .poll(
        async () =>
          (await payload.findByID({ collection: foldersSlug, id: parent.id, trash: true }))
            .deletedAt,
      )
      .toBeTruthy()
    await expect
      .poll(
        async () =>
          (await payload.findByID({ collection: foldersSlug, id: child.id, trash: true }))
            .deletedAt,
      )
      .toBeTruthy()
  } finally {
    await payload
      .delete({ collection: foldersSlug, id: parent.id, overrideAccess: true, trash: true })
      .catch(() => {})
  }
})

test('bulk deleting a hierarchy page previews and trashes its descendants', async ({ page }) => {
  const parent = await payload.create({
    collection: pagesSlug,
    data: { title: 'Bulk preview parent' },
    overrideAccess: true,
  })
  const child = await payload.create({
    collection: pagesSlug,
    data: { title: 'Bulk preview child', parent: parent.id },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, pagesSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    await expect(
      confirmation.locator('.hierarchy-deletion-warning__title', { hasText: child.title }),
    ).toBeVisible()
    await confirmation.locator('[data-dialog-action="confirm"]').click()
    await expect
      .poll(
        async () =>
          (await payload.findByID({ collection: pagesSlug, id: child.id, trash: true })).deletedAt,
      )
      .toBeTruthy()
  } finally {
    await payload
      .delete({ collection: pagesSlug, id: parent.id, overrideAccess: true, trash: true })
      .catch(() => {})
  }
})

test('keeps the impact list visible while permanent deletion preview refreshes', async ({
  page,
}) => {
  const parent = await payload.create({
    collection: foldersSlug,
    data: { title: 'Permanent preview folder' },
    overrideAccess: true,
  })
  const child = await payload.create({
    collection: localizedPagesSlug,
    data: { [folderFieldName]: parent.id, title: 'About page' },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const childRow = confirmation.locator('.hierarchy-deletion-warning__row', {
      hasText: child.title,
    })
    await expect(childRow.locator('.deletion-page-icon .icon--document')).toBeVisible()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText('Trash')

    let finishPreview: (() => void) | undefined
    const previewCanFinish = new Promise<void>((resolve) => {
      finishPreview = resolve
    })
    await page.route('**/api/hierarchy/deletion-preview', async (route) => {
      await previewCanFinish
      await route.continue()
    })
    const refreshedPreview = page.waitForResponse('**/api/hierarchy/deletion-preview')

    try {
      await confirmation.locator('#delete-forever').check()
      await expect(confirmation.locator('.hierarchy-deletion-warning__overlay')).toBeVisible()
      await expect(childRow).toBeVisible()
    } finally {
      finishPreview?.()
      await refreshedPreview
      await page.unroute('**/api/hierarchy/deletion-preview')
    }

    await expect(confirmation.locator('.hierarchy-deletion-warning__overlay')).toBeHidden()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText('Delete')
    await confirmation.locator('[data-dialog-action="confirm"]').click()
    await expect
      .poll(
        async () =>
          (
            await payload.find({
              collection: localizedPagesSlug,
              trash: true,
              where: { id: { equals: child.id } },
            })
          ).docs.length,
      )
      .toBe(0)
  } finally {
    await payload
      .delete({ collection: localizedPagesSlug, id: child.id, overrideAccess: true, trash: true })
      .catch(() => {})
    await payload
      .delete({ collection: foldersSlug, id: parent.id, overrideAccess: true, trash: true })
      .catch(() => {})
  }
})
