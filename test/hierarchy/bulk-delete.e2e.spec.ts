import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatAdminURL } from 'payload/shared'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { foldersSlug } from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))
let payload: PayloadTestSDK<Config>
let serverURL: string
let urls: AdminUrlUtil
const folderIDs: (number | string)[] = []
let deniedUserID: number | string

test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(TEST_TIMEOUT_LONG)
  ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
  urls = new AdminUrlUtil(serverURL, foldersSlug)
  const deniedUser = await payload.create({
    collection: 'users',
    data: { email: 'hierarchy-no-delete@payloadcms.com', password: 'test' },
    overrideAccess: true,
  })
  deniedUserID = deniedUser.id
})

test.afterAll(async () => {
  for (const id of folderIDs) {
    await payload
      .delete({ id, collection: foldersSlug, overrideAccess: true, trash: true })
      .catch(() => {})
  }
  if (deniedUserID) {
    await payload.delete({ id: deniedUserID, collection: 'users', overrideAccess: true })
  }
})

test('hierarchy bulk delete should trash selected items through a keyboard confirmation', async ({
  page,
}) => {
  const folder = await payload.create({
    collection: foldersSlug,
    data: { name: 'Bulk trash keyboard example' },
    overrideAccess: true,
  })
  folderIDs.push(folder.id)
  await initPage({ page, serverURL })
  await page.goto(urls.hierarchy)
  await page
    .getByRole('row', { name: new RegExp(folder.name) })
    .getByRole('checkbox')
    .check()
  const button = page.getByRole('button', { name: 'Delete', exact: true })
  await button.focus()
  await page.keyboard.press('Enter')
  const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
  await expect(confirmation).toBeVisible()
  await expect(confirmation).toContainText('trash')
  await expect(confirmation.locator('#delete-forever')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirmation).toBeHidden()
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(confirmation).toBeVisible()
  await confirmation.locator('[data-dialog-action="confirm"]').click()
  await expect
    .poll(
      async () =>
        (
          await payload.findByID({
            id: folder.id,
            collection: foldersSlug,
            overrideAccess: true,
            trash: true,
          })
        ).deletedAt,
    )
    .toBeTruthy()
})

test('hierarchy bulk delete should permanently delete Trash selections and retain live items', async ({
  page,
}) => {
  const live = await payload.create({
    collection: foldersSlug,
    data: { name: 'Live folder outside Trash selection' },
    overrideAccess: true,
  })
  const trashed = await payload.create({
    collection: foldersSlug,
    data: { name: 'Trashed folder selected for deletion' },
    overrideAccess: true,
  })
  folderIDs.push(live.id, trashed.id)
  await payload.update({
    id: trashed.id,
    collection: foldersSlug,
    data: { deletedAt: new Date().toISOString() },
    overrideAccess: true,
  })
  await initPage({ page, serverURL })
  await page.goto(urls.trash)
  await page.locator('tr', { hasText: trashed.name }).getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation).toBeVisible()
  await expect(confirmation).toContainText('permanent')
  await confirmation.locator('[data-dialog-action="confirm"]').click()
  await expect
    .poll(
      async () =>
        (
          await payload.find({
            collection: foldersSlug,
            overrideAccess: true,
            trash: true,
            where: { id: { equals: trashed.id } },
          })
        ).totalDocs,
    )
    .toBe(0)
  await expect
    .poll(
      async () =>
        (await payload.findByID({ id: live.id, collection: foldersSlug, overrideAccess: true }))
          .deletedAt,
    )
    .toBeFalsy()
})

test('hierarchy bulk delete should hide the action without delete permission', async ({ page }) => {
  const folder = await payload.create({
    collection: foldersSlug,
    data: { name: 'Folder with restricted bulk delete' },
    overrideAccess: true,
  })
  folderIDs.push(folder.id)
  const login = await page.request.post(
    formatAdminURL({ apiRoute: '/api', path: '/users/login', serverURL }),
    {
      data: { email: 'hierarchy-no-delete@payloadcms.com', password: 'test' },
    },
  )
  await expect(login).toBeOK()
  await initPage({ page, serverURL, readyURL: urls.admin })
  await page.goto(urls.hierarchy)
  await page
    .getByRole('row', { name: new RegExp(folder.name) })
    .getByRole('checkbox')
    .check()
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
})
