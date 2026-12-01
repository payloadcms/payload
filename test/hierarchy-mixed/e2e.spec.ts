import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'

import type { Config } from './payload-types.js'

import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

test('should refresh joined hierarchy layout preferences and retain Grid after Back', async ({
  page,
}) => {
  const { payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname })
  await initPage({ page, serverURL })
  const { docs } = await payload.find({
    collection: 'demo-folders',
    where: { title: { equals: 'Mixed collection demo' } },
  })
  const folder = docs[0]
  const listURL = `${serverURL}${formatAdminURL({
    adminRoute: '/admin',
    path: '/collections/demo-folders',
  })}${qs.stringify({ parentFolder: folder.id, view: 'hierarchy' }, { addQueryPrefix: true })}`
  await page.goto(listURL)
  await expect(page.getByRole('table')).toHaveCount(1)
  await expect(page.getByRole('radio', { name: 'Table', exact: true })).toBeChecked()

  const preferenceSaved = page.waitForResponse(
    (response) =>
      response.url().includes('/api/payload-preferences/collection-demo-folders') &&
      response.request().method() === 'POST' &&
      response.ok(),
  )
  const listRefreshed = page.waitForResponse(
    (response) =>
      response.url().startsWith(listURL) &&
      response.request().headers().rsc === '1' &&
      response.ok(),
  )
  await page.getByRole('radio', { name: 'Grid', exact: true }).click()
  await preferenceSaved
  await listRefreshed
  await expect(page.getByRole('list', { name: 'Documents', exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Note 14: planning checklist', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Note 14: planning checklist' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(listURL)
  await expect(page.getByRole('radio', { name: 'Grid', exact: true })).toBeChecked()
  await expect(page.getByRole('list', { name: 'Documents', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Grid', exact: true })).toBeChecked()
})
