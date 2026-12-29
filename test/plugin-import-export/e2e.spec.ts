import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { runJobsQueue, saveDocAndAssert } from '../__helpers/e2e/helpers.js'
import { getSelectMenu } from '../__helpers/e2e/selectInput.js'
import { setPerPageLimit } from '../__helpers/e2e/setPerPageLimit.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { readCSV } from './helpers.js'
import {
  batchRefFieldName,
  postsWithColumnMapSlug,
  postsWithHooksSlug,
  postsWithS3ExportSlug,
  postsWithS3ImportSlug,
  postsWithS3Slug,
} from './shared.js'

test.describe('Import Export Plugin', () => {
  let page: Page
  let exportsURL: AdminUrlUtil
  let importsURL: AdminUrlUtil
  let postsURL: AdminUrlUtil
  let customIdPagesURL: AdminUrlUtil
  let postsWithHooksURL: AdminUrlUtil
  let s3ExportsURL: AdminUrlUtil
  let s3ImportsURL: AdminUrlUtil
  let payload: PayloadTestSDK<Config>
  let serverURL: string

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    fs.mkdirSync(path.join(__dirname, 'uploads'), { recursive: true })
    const { payload: payloadFromInit, serverURL: url } = await initPayloadE2ENoConfig<Config>({
      dirname: __dirname,
    })
    serverURL = url
    exportsURL = new AdminUrlUtil(serverURL, 'exports')
    importsURL = new AdminUrlUtil(serverURL, 'imports')
    postsURL = new AdminUrlUtil(serverURL, 'posts')
    customIdPagesURL = new AdminUrlUtil(serverURL, 'custom-id-pages')
    postsWithHooksURL = new AdminUrlUtil(serverURL, postsWithHooksSlug)
    s3ExportsURL = new AdminUrlUtil(serverURL, postsWithS3ExportSlug)
    s3ImportsURL = new AdminUrlUtil(serverURL, postsWithS3ImportSlug)

    payload = payloadFromInit

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  test('content branching keeps import and export actions available', async () => {
    const branch = await payload.create({
      collection: 'payload-branches',
      data: { name: 'Catalog' },
      overrideAccess: true,
    })
    try {
      await page.goto(postsURL.list)
      for (const name of ['Catalog', 'main']) {
        await page.locator('.branch-selector__trigger').click()
        await page
          .locator('.branch-selector__popup .combobox__entry', { hasText: name })
          .first()
          .click()
        await expect(page).toHaveURL(
          (url) => url.searchParams.get('branch') === (name === 'main' ? null : name),
        )
        await page.getByRole('button', { name: 'More options', exact: true }).press('Enter')
        for (const action of ['Import Posts', 'Export Posts']) {
          const item = page.getByRole('menuitem', { name: action, exact: true })
          await expect(item).toBeVisible()
          await expect(item).toBeEnabled()
        }
        if (name === 'Catalog') {
          const preview = page.waitForResponse((response) =>
            new URL(response.url()).pathname.endsWith('/export-preview'),
          )
          await page.getByRole('menuitem', { name: 'Export Posts', exact: true }).press('Enter')
          const response = await preview
          expect(response.ok()).toBe(true)
          expect(new URL(response.url()).searchParams.get('branch')).toBe(name)
          await expect(page.locator('.export-preview')).toBeVisible()
        }
        await page.keyboard.press('Escape')
      }
    } finally {
      await payload.delete({ id: branch.id, collection: 'payload-branches', overrideAccess: true })
    }
  })

  test.describe('Export', () => {
    test('should navigate to exports collection and create a CSV export', async () => {
      await page.goto(exportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await saveDocAndAssert(page, '#action-save')

      await runJobsQueue({ serverURL })

      await expect(async () => {
        await page.reload()

        const exportFilename = page.locator('.file-toolbar__filename-text')
        await expect(exportFilename).toBeVisible()
        await expect(exportFilename).toContainText('.csv')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should navigate to exports collection and create a JSON export', async () => {
      await page.goto(exportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      const formatField = page.locator('.format-field .rs__control')
      await expect(formatField).toBeVisible()
      await formatField.click()
      await getSelectMenu({ page }).locator('.rs__option', { hasText: 'json' }).click()

      await saveDocAndAssert(page)

      await runJobsQueue({ serverURL })

      await expect(async () => {
        await page.reload()

        const exportFilename = page.locator('.file-toolbar__filename-text')
        await expect(exportFilename).toBeVisible()
        await expect(exportFilename).toContainText('.json')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should show export in list view after creation', async () => {
      await page.goto(exportsURL.create)

      await saveDocAndAssert(page)

      await page.goto(exportsURL.list)

      await expect(page.locator('.row-1')).toBeVisible()
    })

    test('should access export from list menu in pages collection', async () => {
      await page.goto(postsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listControls = page.locator('.list-controls')
      await expect(listControls).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()

      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await expect(createExportButton.locator('button')).toHaveCount(0)

      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should inherit limit from list view URL', async () => {
      await page.goto(postsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()
      await expect(page.locator('body')).not.toContainText('Loading...')

      // Change per-page to 25
      await setPerPageLimit({ limit: 25, page })

      // Open export from list menu
      const listMenuButton = page.locator('#list-menu')

      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      // Verify limit field inherited the value from URL
      const limitField = page.locator('input[name="limit"]')
      await expect(limitField).toHaveValue('25')
    })

    test('should inherit locale from list view URL', async () => {
      await page.goto(`${postsURL.list}?locale=es`)
      await expect(page.locator('.collection-list')).toBeVisible()

      // Open export from list menu
      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      // Verify locale field inherited the value from URL
      const localeField = page.locator('#field-locale')
      await expect(localeField.locator('.rs__single-value')).toHaveText('Spanish')
    })

    test('should download directly in the browser', async () => {
      await page.goto(exportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      const downloadButton = page.locator('.doc-controls__controls button', {
        hasText: 'Download',
      })

      await expect(downloadButton).toBeVisible()

      const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])

      const downloadPath = await download.path()
      expect(downloadPath).not.toBeNull()

      const suggestedFilename = download.suggestedFilename()
      expect(suggestedFilename).toMatch(/\.csv|\.json/)
    })

    test('should enforce format restriction in UI and API when format is configured', async () => {
      const postsNoJobsQueueURL = new AdminUrlUtil(serverURL, 'posts-no-jobs-queue')
      await page.goto(postsNoJobsQueueURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts No Jobs Queues',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const formatField = page.locator('.format-field')
      await expect(formatField).toBeVisible()

      const formatControl = formatField.locator('.rs__control')
      await expect(formatControl).toHaveClass(/rs__control--is-disabled/)

      await expect(formatField.locator('.rs__single-value')).toHaveText('CSV')

      const response = await page.request.post(
        `${serverURL}/api/posts-no-jobs-queue-export/download`,
        {
          data: {
            data: {
              name: 'test-export',
              collectionSlug: 'posts-no-jobs-queue',
              format: 'json',
              sort: '-createdAt',
            },
          },
          headers: {
            'Content-Type': 'application/json',
          },
        },
      )

      expect(response.status()).toBe(400)
      const responseBody = await response.json()
      expect(responseBody.errors).toBeDefined()
      expect(responseBody.errors[0].message).toContain('format')
    })

    test('should enforce format restriction for collection without overrideCollection', async () => {
      // This tests the dynamic config lookup for format when using the base export collection
      // posts-exports-only has format: 'csv' but no overrideCollection, so it uses base 'exports' collection
      const postsExportsOnlyURL = new AdminUrlUtil(serverURL, 'posts-exports-only')
      await page.goto(postsExportsOnlyURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts Exports Only',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      // Verify format field is disabled and shows only CSV
      const formatField = page.locator('.format-field')
      await expect(formatField).toBeVisible()

      const formatControl = formatField.locator('.rs__control')
      await expect(formatControl).toHaveClass(/rs__control--is-disabled/)
      await expect(formatField.locator('.rs__single-value')).toHaveText('CSV')

      // Verify other fields are NOT disabled
      const nameField = page.locator('input[name="name"]')
      await expect(nameField).toBeVisible()
      await expect(nameField).toBeEnabled()

      const limitField = page.locator('input[name="limit"]')
      await expect(limitField).toBeVisible()
      await expect(limitField).toBeEnabled()

      // Verify the collection field shows Posts Exports Only and is disabled (readonly because opened from that collection)
      const collectionField = page.locator('#field-collectionSlug')
      await expect(collectionField.locator('.rs__single-value')).toContainText('Posts Exports Only')
    })

    test.describe('Custom ID Exports', () => {
      test('should export documents with custom IDs through UI', async () => {
        const uniqueId = Date.now()

        // Clean up any pending jobs and old exports to avoid conflicts
        await payload.delete({
          collection: 'payload-jobs' as any,
          where: {
            'input.collectionSlug': { equals: 'custom-id-pages' },
          },
          overrideAccess: true,
        })
        await payload.delete({
          collection: 'exports' as any,
          where: {
            collectionSlug: { equals: 'custom-id-pages' },
          },
          overrideAccess: true,
        })

        await payload.create({
          collection: 'custom-id-pages' as any,
          data: {
            id: `e2e-export-${uniqueId}-1`,
            title: 'E2E Export Custom Page 1',
          },
          overrideAccess: true,
        })

        await payload.create({
          collection: 'custom-id-pages' as any,
          data: {
            id: `e2e-export-${uniqueId}-2`,
            title: 'E2E Export Custom Page 2',
          },
          overrideAccess: true,
        })

        await page.goto(customIdPagesURL.list)
        await expect(page.locator('.collection-list')).toBeVisible()

        const listMenuButton = page.locator('#list-menu')
        await expect(listMenuButton).toBeVisible()
        await listMenuButton.click()

        const createExportButton = page.getByRole('menuitem', {
          name: 'Export Custom Id Pages',
          exact: true,
        })
        await expect(createExportButton).toBeVisible()
        await createExportButton.click()

        await expect(async () => {
          await expect(page.locator('.export-preview')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        // Ensure the export is for custom-id-pages (id + title columns visible) before saving
        await expect(async () => {
          await expect(page.locator('.export-preview table thead th#heading-id')).toBeVisible()
          await expect(page.locator('.export-preview table thead th#heading-title')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        // Verify the collection field is set to Custom ID Pages before saving
        await expect(async () => {
          await expect(page.locator('#field-collectionSlug')).toContainText('Custom')
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        // Set a unique export name to avoid filename conflicts in the full test suite
        const nameField = page.locator('#field-name')
        await expect(nameField).toBeVisible({ timeout: POLL_TOPASS_TIMEOUT })
        await nameField.fill(`custom-id-export-${uniqueId}`)

        await saveDocAndAssert(page, '#action-save')

        // After save, we're redirected to the export document page
        await expect(page).toHaveURL(/\/exports\/[^/]+$/, { timeout: POLL_TOPASS_TIMEOUT })

        // Extract export ID from URL and verify it has the correct collectionSlug
        const urlMatch = page.url().match(/\/exports\/([^/]+)$/)
        expect(urlMatch).toBeTruthy()
        const exportId = urlMatch![1]

        const { docs } = await payload.find({
          collection: 'exports' as any,
          where: {
            id: {
              equals: exportId,
            },
          },
          overrideAccess: true,
        })
        expect(docs.length).toBe(1)
        expect(docs[0].collectionSlug).toBe('custom-id-pages')

        await runJobsQueue({ serverURL })

        await expect(async () => {
          await page.reload()

          const exportFilename = page.locator('.file-toolbar__filename-text')
          await expect(exportFilename).toBeVisible()
          await expect(exportFilename).toContainText('.csv')
          // Verify we're downloading from the correct collection export
          await expect(exportFilename).toContainText('custom-id-pages')
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        const downloadLink = page.locator('.file-toolbar__icon-link[download]')
        await expect(downloadLink).toHaveAttribute('href', /.+/)

        const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()])

        const tempPath = path.join(os.tmpdir(), `export-test-${uniqueId}.csv`)
        await download.saveAs(tempPath)
        const content = fs.readFileSync(tempPath, 'utf8')
        fs.unlinkSync(tempPath)

        // Ensure we got the custom-id-pages export (id,title lead; no _status)
        await expect(() => {
          expect(content).toMatch(/^\uFEFF?id,title,/m)
          expect(content).not.toContain('_status')

          expect(content).toContain(`e2e-export-${uniqueId}-1`)
          expect(content).toContain(`e2e-export-${uniqueId}-2`)
          expect(content).toContain('E2E Export Custom Page 1')
          expect(content).toContain('E2E Export Custom Page 2')
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
      })

      test('should not show duplicate columns in export preview for custom ID collection', async () => {
        const uniqueId = Date.now()

        const createdPages: string[] = []

        await payload.create({
          collection: 'custom-id-pages' as any,
          data: {
            id: `preview-export-${uniqueId}-1`,
            title: 'Preview Export Test 1',
          },
          overrideAccess: true,
        })
        createdPages.push(`preview-export-${uniqueId}-1`)

        await payload.create({
          collection: 'custom-id-pages' as any,
          data: {
            id: `preview-export-${uniqueId}-2`,
            title: 'Preview Export Test 2',
          },
          overrideAccess: true,
        })
        createdPages.push(`preview-export-${uniqueId}-2`)

        await page.goto(customIdPagesURL.list)
        await expect(page.locator('.collection-list')).toBeVisible()

        const listMenuButton = page.locator('#list-menu')
        await expect(listMenuButton).toBeVisible()
        await listMenuButton.click()

        const createExportButton = page.getByRole('menuitem', {
          name: 'Export Custom Id Pages',
          exact: true,
        })
        await expect(createExportButton).toBeVisible()
        await createExportButton.click()

        await expect(async () => {
          await expect(page.locator('.export-preview')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        await expect(async () => {
          await expect(page.locator('.export-preview table')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        const previewTable = page.locator('.export-preview table')
        const tableHeaders = previewTable.locator('thead th')
        const headerTexts = await tableHeaders.allTextContents()

        // Normalize headers to lowercase for case-insensitive comparison
        const normalizedHeaders = headerTexts.map((h) => h.trim().toLowerCase())

        // Check for duplicates by creating a Set and comparing sizes
        const uniqueHeaders = new Set(normalizedHeaders)
        expect(uniqueHeaders.size).toBe(normalizedHeaders.length)

        // Verify expected columns are present (id, title, createdAt, updatedAt)
        expect(normalizedHeaders).toContain('id')
        expect(normalizedHeaders).toContain('title')
        expect(normalizedHeaders).toContain('createdat')
        expect(normalizedHeaders).toContain('updatedat')

        // Verify we don't have duplicates of these key columns
        const idCount = normalizedHeaders.filter((h) => h === 'id').length
        const createdAtCount = normalizedHeaders.filter((h) => h === 'createdat').length
        const updatedAtCount = normalizedHeaders.filter((h) => h === 'updatedat').length

        expect(idCount).toBe(1)
        expect(createdAtCount).toBe(1)
        expect(updatedAtCount).toBe(1)

        // Cleanup
        for (const id of createdPages) {
          await payload.delete({
            id,
            collection: 'custom-id-pages' as any,
            overrideAccess: true,
          })
        }
      })
    })

    test.describe('Collection Selector', () => {
      test('should show only collections without custom export collections in base exports selector', async () => {
        await page.goto(exportsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await expect(collectionField).toBeVisible()
        await collectionField.locator('.rs__control').click()

        const menu = getSelectMenu({ page })
        await expect(menu).toBeVisible()

        await expect(menu.locator('.rs__option:text-is("Pages")')).toBeVisible()
        await expect(menu.locator('.rs__option:text-is("Custom Id Pages")')).toBeVisible()
        await expect(menu.locator('.rs__option:text-is("Posts Exports Only")')).toBeVisible()
        await expect(menu.locator('.rs__option:text-is("Media")')).toBeVisible()

        await expect(menu.locator('.rs__option:text-is("Posts")')).toBeHidden()
        await expect(menu.locator('.rs__option:text-is("Posts No Jobs Queue")')).toBeHidden()

        await expect(menu.locator('.rs__option:text-is("Payload Jobs")')).toBeHidden()
        await expect(menu.locator('.rs__option:text-is("Users")')).toBeHidden()
        await expect(menu.locator('.rs__option:text-is("Exports")')).toBeHidden()
        await expect(menu.locator('.rs__option:text-is("Imports")')).toBeHidden()

        await expect(menu.locator('.rs__option:text-is("Posts Imports Only")')).toBeHidden()
      })

      test('custom export collection should only show its target collection', async () => {
        const postsExportURL = new AdminUrlUtil(serverURL, 'posts-export')
        await page.goto(postsExportURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await expect(collectionField).toBeVisible()

        const control = collectionField.locator('.rs__control')
        await expect(control).toHaveAttribute('aria-disabled', 'true')

        const singleValue = collectionField.locator('.rs__single-value')
        await expect(singleValue).toContainText('Posts')
      })

      test('should show correct collections after exporting via dropdown then navigating to create page', async () => {
        await page.goto(customIdPagesURL.list)
        await expect(page.locator('.collection-list')).toBeVisible()

        const listMenuButton = page.locator('#list-menu')
        await expect(listMenuButton).toBeVisible()
        await listMenuButton.click()

        const createExportButton = page.getByRole('menuitem', {
          name: 'Export Custom Id Pages',
          exact: true,
        })
        await expect(createExportButton).toBeVisible()
        await createExportButton.click()

        await expect(page.locator('.drawer__content')).toBeVisible()

        await page.keyboard.press('Escape')
        await expect(page.locator('.drawer__content')).toBeHidden()

        await page.goto(exportsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await expect(collectionField).toBeVisible()
        await collectionField.locator('.rs__control').click()

        const menu = getSelectMenu({ page })
        await expect(menu).toBeVisible()

        await expect(menu.locator('.rs__option:text-is("Pages")')).toBeVisible()
        await expect(menu.locator('.rs__option:text-is("Custom Id Pages")')).toBeVisible()

        await expect(menu.locator('.rs__option:text-is("Payload Jobs")')).toBeHidden()
      })

      test('should show same collections after page refresh', async () => {
        await page.goto(exportsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await expect(collectionField).toBeVisible()
        await collectionField.locator('.rs__control').click()

        let menu = getSelectMenu({ page })
        await expect(menu).toBeVisible()

        let optionsBefore = 0
        await expect(async () => {
          optionsBefore = await menu.locator('.rs__option').count()
          expect(optionsBefore).toBeGreaterThan(0)
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        await page.keyboard.press('Escape')
        await page.reload()
        await expect(page.locator('.collection-edit')).toBeVisible()

        await collectionField.locator('.rs__control').click()
        menu = getSelectMenu({ page })
        await expect(menu).toBeVisible()

        await expect(async () => {
          const optionsAfter = await menu.locator('.rs__option').count()
          expect(optionsAfter).toBe(optionsBefore)
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        await expect(menu.locator('.rs__option:text-is("Pages")')).toBeVisible()
        await expect(menu.locator('.rs__option:text-is("Custom Id Pages")')).toBeVisible()
      })
    })
  })

  test.describe('Import', () => {
    const tempFiles: string[] = []
    const createdPageTitlePatterns: string[] = []
    const createdPageIDs: (number | string)[] = []

    test.afterEach(async () => {
      for (const filePath of tempFiles) {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath)
        }
      }
      tempFiles.length = 0

      for (const pattern of createdPageTitlePatterns) {
        await payload.delete({
          collection: 'pages',
          where: {
            title: { contains: pattern },
          },
          overrideAccess: true,
        })
      }
      createdPageTitlePatterns.length = 0

      for (const id of createdPageIDs) {
        await payload.delete({
          id,
          collection: 'pages',
          overrideAccess: true,
        })
      }
      createdPageIDs.length = 0
    })

    test('should navigate to imports collection and see upload interface', async () => {
      await page.goto(importsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await expect(page.locator('input[type="file"]')).toBeAttached()

      const collectionField = page.locator('#field-collectionSlug')
      await expect(collectionField).toBeVisible()
    })

    test('should import a CSV file successfully', async () => {
      const csvContent =
        'title,excerpt\n"E2E Import Test 1","Test excerpt 1"\n"E2E Import Test 2","Test excerpt 2"'
      const csvPath = path.join(__dirname, 'uploads', 'e2e-test-import.csv')

      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)
      createdPageTitlePatterns.push('E2E Import Test')

      await page.goto(importsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await page.setInputFiles('input[type="file"]', csvPath)
      await expect(page.locator('#field-filemanager-filename')).toHaveValue('e2e-test-import.csv')

      const collectionField = page.locator('#field-collectionSlug')
      await collectionField.click()
      await page.locator('.rs__option:text-is("Pages")').click()

      const importModeField = page.locator('#field-importMode')
      await importModeField.click()
      await page.locator('.rs__option:has-text("create")').first().click()

      await saveDocAndAssert(page)

      await runJobsQueue({ serverURL })

      const importedDocs = await payload.find({
        collection: 'pages',
        where: {
          title: { contains: 'E2E Import Test' },
        },
        overrideAccess: true,
      })

      expect(importedDocs.docs.length).toBeGreaterThanOrEqual(2)
    })

    test('should import a JSON file successfully', async () => {
      const jsonContent = JSON.stringify([
        { excerpt: 'JSON excerpt 1', title: 'E2E JSON Import 1' },
        { excerpt: 'JSON excerpt 2', title: 'E2E JSON Import 2' },
      ])
      const jsonPath = path.join(__dirname, 'uploads', 'e2e-test-import.json')

      fs.writeFileSync(jsonPath, jsonContent)
      tempFiles.push(jsonPath)
      createdPageTitlePatterns.push('E2E JSON Import')

      await page.goto(importsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await page.setInputFiles('input[type="file"]', jsonPath)
      await expect(page.locator('#field-filemanager-filename')).toHaveValue('e2e-test-import.json')

      const collectionField = page.locator('#field-collectionSlug')
      await collectionField.click()
      await page.locator('.rs__option:text-is("Pages")').click()

      const importModeField = page.locator('#field-importMode')
      await importModeField.click()
      await page.locator('.rs__option:has-text("create")').first().click()

      await saveDocAndAssert(page)

      await runJobsQueue({ serverURL })

      const importedDocs = await payload.find({
        collection: 'pages',
        where: {
          title: { contains: 'E2E JSON Import' },
        },
        overrideAccess: true,
      })

      expect(importedDocs.docs.length).toBeGreaterThanOrEqual(2)
    })

    test('should show import in list view after creation', async () => {
      const csvContent = 'title\n"E2E List View Test"'
      const csvPath = path.join(__dirname, 'uploads', 'e2e-list-test.csv')

      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)
      createdPageTitlePatterns.push('E2E List View Test')

      await page.goto(importsURL.create)

      // `setInputFiles` fires a one-shot native change event; if it lands before
      // the upload field's React onChange is hydrated (the admin view is an async
      // RSC/Flight payload that hydrates after the shell), the selection is
      // dropped and the filename never appears. Unlike click/fill, setInputFiles
      // does not auto-retry, so retry the selection until it registers.
      await expect(async () => {
        await page.setInputFiles('input[type="file"]', csvPath)
        await expect(page.locator('#field-filemanager-filename')).toHaveValue('e2e-list-test.csv', {
          timeout: 2000,
        })
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const collectionField = page.locator('#field-collectionSlug')
      await collectionField.click()
      await page.locator('.rs__option:text-is("Pages")').click()

      await saveDocAndAssert(page)

      await page.goto(importsURL.list)

      await expect(page.locator('.row-1')).toBeVisible()
    })

    test('should access import from list menu in pages collection', async () => {
      await page.goto(postsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listControls = page.locator('.list-controls')
      await expect(listControls).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()

      await listMenuButton.click()

      const createImportButton = page.getByRole('menuitem', {
        name: 'Import Posts',
        exact: true,
      })
      await expect(createImportButton).toBeVisible()
      await expect(createImportButton.locator('button')).toHaveCount(0)

      await createImportButton.click()

      await expect(async () => {
        await expect(page.locator('.import-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should handle import with update mode', async () => {
      const existingDoc = await payload.create({
        collection: 'pages',
        data: {
          excerpt: 'Original excerpt',
          title: 'E2E Update Test Original',
        },
        overrideAccess: true,
      })

      createdPageIDs.push(existingDoc.id)

      const csvContent = `id,title,excerpt\n${existingDoc.id},"E2E Update Test Modified","Modified excerpt"`
      const csvPath = path.join(__dirname, 'uploads', 'e2e-update-test.csv')

      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)

      await page.goto(importsURL.create)

      // See note above: retry the file selection until the upload field's React
      // onChange is hydrated (async RSC/Flight view), since setInputFiles is a
      // one-shot native event with no auto-retry.
      await expect(async () => {
        await page.setInputFiles('input[type="file"]', csvPath)
        await expect(page.locator('#field-filemanager-filename')).toHaveValue(
          'e2e-update-test.csv',
          {
            timeout: 2000,
          },
        )
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const collectionField = page.locator('#field-collectionSlug')
      await collectionField.click()
      await page.locator('.rs__option:text-is("Pages")').click()

      const importModeField = page.locator('#field-importMode')
      await expect(importModeField).toBeVisible()
      await importModeField.click()
      await page.locator('.rs__option:has-text("Update existing documents")').click()

      await saveDocAndAssert(page)

      await runJobsQueue({ serverURL })

      const {
        docs: [updatedDoc],
      } = await payload.find({
        collection: 'pages',
        where: {
          id: {
            equals: existingDoc.id,
          },
        },
        overrideAccess: true,
      })

      expect(updatedDoc?.title).toBe('E2E Update Test Modified')
      expect(updatedDoc?.excerpt).toBe('Modified excerpt')
    })

    test('should import documents as published by default', async () => {
      const csvContent =
        'title,excerpt\n"E2E Published Status Test 1","Test excerpt 1"\n"E2E Published Status Test 2","Test excerpt 2"'
      const csvPath = path.join(__dirname, 'uploads', 'e2e-published-status-test.csv')

      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)
      createdPageTitlePatterns.push('E2E Published Status Test')

      await page.goto(importsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await page.setInputFiles('input[type="file"]', csvPath)
      await expect(page.locator('#field-filemanager-filename')).toHaveValue(
        'e2e-published-status-test.csv',
      )

      const collectionField = page.locator('#field-collectionSlug')
      await collectionField.click()
      await page.locator('.rs__option:text-is("Pages")').click()

      const importModeField = page.locator('#field-importMode')
      await importModeField.click()
      await page.locator('.rs__option:has-text("create")').first().click()

      await saveDocAndAssert(page)

      await runJobsQueue({ serverURL })

      const importedDocs = await payload.find({
        collection: 'pages',
        draft: false,
        where: {
          title: { contains: 'E2E Published Status Test' },
        },
        overrideAccess: true,
      })

      expect(importedDocs.docs.length).toBe(2)
      importedDocs.docs.forEach((doc) => {
        expect(doc._status).toBe('published')
      })
    })

    test('should respect explicit _status column values in CSV', async () => {
      const csvContent =
        'title,excerpt,_status\n"E2E Explicit Draft Test","Draft excerpt","draft"\n"E2E Explicit Published Test","Published excerpt","published"'
      const csvPath = path.join(__dirname, 'uploads', 'e2e-explicit-status-test.csv')

      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)
      createdPageTitlePatterns.push('E2E Explicit Draft Test')
      createdPageTitlePatterns.push('E2E Explicit Published Test')

      await page.goto(importsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await page.setInputFiles('input[type="file"]', csvPath)
      await expect(page.locator('#field-filemanager-filename')).toHaveValue(
        'e2e-explicit-status-test.csv',
      )

      const collectionField = page.locator('#field-collectionSlug')
      await collectionField.click()
      await page.locator('.rs__option:text-is("Pages")').click()

      const importModeField = page.locator('#field-importMode')
      await importModeField.click()
      await page.locator('.rs__option:has-text("create")').first().click()

      await saveDocAndAssert(page)

      await runJobsQueue({ serverURL })

      const draftDocs = await payload.find({
        collection: 'pages',
        draft: true,
        where: {
          title: { equals: 'E2E Explicit Draft Test' },
        },
        overrideAccess: true,
      })

      expect(draftDocs.docs.length).toBe(1)
      expect(draftDocs.docs[0]?._status).toBe('draft')

      const publishedDocs = await payload.find({
        collection: 'pages',
        draft: false,
        where: {
          title: { equals: 'E2E Explicit Published Test' },
        },
        overrideAccess: true,
      })

      expect(publishedDocs.docs.length).toBe(1)
      expect(publishedDocs.docs[0]?._status).toBe('published')
    })

    test.describe('Custom ID Imports', () => {
      test('should show custom IDs in import preview', async () => {
        const csvContent = `id,title\ncustom-preview-1,Preview Custom Page 1\ncustom-preview-2,Preview Custom Page 2`

        await page.goto(importsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await collectionField.locator('.rs__control').click()
        await getSelectMenu({ page }).locator('.rs__option', { hasText: 'Custom Id Pages' }).click()

        const fileInput = page.locator('input[type="file"]')
        await fileInput.setInputFiles({
          name: 'custom-id-preview.csv',
          buffer: Buffer.from(csvContent),
          mimeType: 'text/csv',
        })

        await expect(async () => {
          await expect(page.locator('.import-preview table')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        const previewTable = page.locator('.import-preview table')
        await expect(previewTable).toContainText('custom-preview-1')
        await expect(previewTable).toContainText('Preview Custom Page 1')
        await expect(previewTable).toContainText('custom-preview-2')
      })

      test('should import documents with custom IDs through UI', async () => {
        const uniqueId = Date.now()
        const csvContent = `id,title\ne2e-custom-${uniqueId}-1,E2E Custom Page 1\ne2e-custom-${uniqueId}-2,E2E Custom Page 2`

        await page.goto(importsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await collectionField.locator('.rs__control').click()
        await getSelectMenu({ page }).locator('.rs__option', { hasText: 'Custom Id Pages' }).click()

        const fileInput = page.locator('input[type="file"]')
        await fileInput.setInputFiles({
          name: 'custom-id-import.csv',
          buffer: Buffer.from(csvContent),
          mimeType: 'text/csv',
        })

        await expect(async () => {
          await expect(page.locator('.import-preview table')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        await saveDocAndAssert(page, '#action-save')

        await runJobsQueue({ serverURL })

        await expect(async () => {
          await page.reload()
          const statusField = page.locator('#field-status')
          await expect(statusField).toBeVisible()
          await expect(statusField).toContainText(/completed|partial/i)
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        const importedPages = await payload.find({
          collection: 'custom-id-pages' as any,
          where: {
            id: { contains: `e2e-custom-${uniqueId}` },
          },
          overrideAccess: true,
        })

        expect(importedPages.totalDocs).toBe(2)
        expect(importedPages.docs[0]?.id).toContain(`e2e-custom-${uniqueId}`)
      })

      test('should not show duplicate columns in import preview for custom ID collection', async () => {
        const csvContent = `id,title\npreview-test-1,Test Title 1\npreview-test-2,Test Title 2`

        await page.goto(importsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await collectionField.locator('.rs__control').click()
        await getSelectMenu({ page }).locator('.rs__option', { hasText: 'Custom Id Pages' }).click()

        const fileInput = page.locator('input[type="file"]')
        await fileInput.setInputFiles({
          name: 'preview-columns-test.csv',
          buffer: Buffer.from(csvContent),
          mimeType: 'text/csv',
        })

        await expect(async () => {
          await expect(page.locator('.import-preview table')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

        // Verify columns from the CSV (id, title) are present and not duplicated
        await expect(async () => {
          const previewTable = page.locator('.import-preview table')
          const tableHeaders = previewTable.locator('thead th')
          const headerTexts = await tableHeaders.allTextContents()

          // Normalize headers to lowercase for case-insensitive comparison
          const normalizedHeaders = headerTexts.map((h) => h.trim().toLowerCase())

          // Check for duplicates by creating a Set and comparing sizes
          const uniqueHeaders = new Set(normalizedHeaders)
          expect(uniqueHeaders.size).toBe(normalizedHeaders.length)

          // Verify expected columns from CSV are present (id, title only - CSV has no timestamps)
          expect(normalizedHeaders).toContain('id')
          expect(normalizedHeaders).toContain('title')

          // Verify we don't have duplicates of these columns
          const idCount = normalizedHeaders.filter((h) => h === 'id').length
          const titleCount = normalizedHeaders.filter((h) => h === 'title').length

          expect(idCount).toBe(1)
          expect(titleCount).toBe(1)
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
      })
    })

    test.describe('Relationship Preview', () => {
      const relationshipBaseClass = 'import-preview-relationship'

      // The preview renders the file as-is without populating relationships, so these
      // IDs never need to exist — nothing here reaches the database.
      const uploadPreviewFile = async ({
        docs,
        name,
      }: {
        docs: Record<string, unknown>[]
        name: string
      }) => {
        await page.goto(importsURL.create)
        await expect(page.locator('.collection-edit')).toBeVisible()

        const collectionField = page.locator('#field-collectionSlug')
        await collectionField.locator('.rs__control').click()
        await getSelectMenu({ page }).locator('.rs__option:text-is("Pages")').click()

        await page.locator('input[type="file"]').setInputFiles({
          name,
          buffer: Buffer.from(JSON.stringify(docs)),
          mimeType: 'application/json',
        })

        await expect(async () => {
          await expect(page.locator('.import-preview table')).toBeVisible()
        }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
      }

      /** The first row's cell under the given column heading. */
      const getPreviewCell = async ({ heading }: { heading: string }) => {
        const previewTable = page.locator('.import-preview table')
        const headings = await previewTable.locator('thead th').allTextContents()
        const columnIndex = headings.findIndex((text) => text.trim() === heading)

        expect(columnIndex).toBeGreaterThan(-1)

        return previewTable.locator('tbody tr').first().locator('td').nth(columnIndex)
      }

      test('should group polymorphic relationship values by collection', async () => {
        await uploadPreviewFile({
          docs: [
            {
              title: 'Polymorphic Preview',
              hasManyPolymorphic: [
                { relationTo: 'users', value: 'preview-user-1' },
                { relationTo: 'posts', value: 'preview-post-1' },
              ],
            },
          ],
          name: 'polymorphic-preview.json',
        })

        const cell = await getPreviewCell({ heading: 'Has Many Polymorphic' })
        const groups = cell.locator(`.${relationshipBaseClass}__group`)

        await expect(groups).toHaveCount(2)
        await expect(groups.nth(0).locator(`.${relationshipBaseClass}__collection`)).toHaveText(
          'Users',
        )
        await expect(groups.nth(0).locator(`.${relationshipBaseClass}__values`)).toHaveText(
          'preview-user-1',
        )
        await expect(groups.nth(1).locator(`.${relationshipBaseClass}__collection`)).toHaveText(
          'Posts',
        )
        await expect(groups.nth(1).locator(`.${relationshipBaseClass}__values`)).toHaveText(
          'preview-post-1',
        )
      })

      test('should preserve plain rendering for monomorphic relationship values', async () => {
        await uploadPreviewFile({
          docs: [
            {
              title: 'Monomorphic Preview',
              hasManyMonomorphic: ['preview-post-1', 'preview-post-2'],
            },
          ],
          name: 'monomorphic-preview.json',
        })

        const cell = await getPreviewCell({ heading: 'Has Many Monomorphic' })

        await expect(cell.locator(`.${relationshipBaseClass}`)).toHaveCount(0)
        await expect(cell).toHaveText('preview-post-1, preview-post-2')
      })

      test('should show the document title for populated relationship values', async () => {
        await uploadPreviewFile({
          docs: [
            {
              title: 'Populated Preview',
              hasManyMonomorphic: [{ id: 'preview-post-1', title: 'Populated Post Title' }],
            },
          ],
          name: 'populated-relationship-preview.json',
        })

        const cell = await getPreviewCell({ heading: 'Has Many Monomorphic' })

        await expect(cell.locator(`.${relationshipBaseClass}`)).toHaveCount(0)
        await expect(cell).toHaveText('Populated Post Title')
      })

      test('should not cap monomorphic relationship values', async () => {
        await uploadPreviewFile({
          docs: [
            {
              title: 'Overflow Preview',
              hasManyMonomorphic: [
                'preview-post-1',
                'preview-post-2',
                'preview-post-3',
                'preview-post-4',
                'preview-post-5',
              ],
            },
          ],
          name: 'overflow-relationship-preview.json',
        })

        const cell = await getPreviewCell({ heading: 'Has Many Monomorphic' })

        await expect(cell.locator(`.${relationshipBaseClass}`)).toHaveCount(0)
        await expect(cell).toHaveText(
          'preview-post-1, preview-post-2, preview-post-3, preview-post-4, preview-post-5',
        )
      })
    })
  })

  test.describe('S3 Storage', () => {
    test('should import CSV file stored in S3 via jobs queue', async () => {
      const uniqueId = Date.now()
      const csvFilename = `s3-e2e-import-${uniqueId}.csv`
      const csvPath = path.join(__dirname, 'uploads', csvFilename)

      const csvContent = `title\n"S3 E2E Import 1"\n"S3 E2E Import 2"\n"S3 E2E Import 3"`
      fs.writeFileSync(csvPath, csvContent)

      await page.goto(s3ImportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await page.setInputFiles('input[type="file"]', csvPath)
      await expect(page.locator('#field-filemanager-filename')).toHaveValue(csvFilename)

      // Collection field is disabled since this custom import only targets one collection
      const collectionField = page.locator('#field-collectionSlug')
      await expect(collectionField.locator('.rs__control')).toHaveAttribute('aria-disabled', 'true')
      await expect(collectionField.locator('.rs__single-value')).toContainText('Posts With S3s')

      await saveDocAndAssert(page)

      await expect(async () => {
        await runJobsQueue({ serverURL })
        const { docs } = await payload.find({
          collection: postsWithS3ImportSlug as any,
          limit: 1,
          sort: '-createdAt',
          where: {},
          overrideAccess: true,
        })
        expect(docs[0]?.status).toBe('completed')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const posts = await payload.find({
        collection: postsWithS3Slug,
        where: {
          title: { contains: 'S3 E2E Import' },
        },
        overrideAccess: true,
      })

      expect(posts.totalDocs).toBeGreaterThanOrEqual(3)
    })

    test('should export to S3 via jobs queue and download file', async () => {
      await payload.create({
        collection: postsWithS3Slug,
        data: { title: 'S3 E2E Export 1' },
        overrideAccess: true,
      })
      await payload.create({
        collection: postsWithS3Slug,
        data: { title: 'S3 E2E Export 2' },
        overrideAccess: true,
      })

      await page.goto(s3ExportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await saveDocAndAssert(page, '#action-save')

      await expect(async () => {
        await runJobsQueue({ serverURL })
        await page.reload()
        const exportFilename = page.locator('.file-toolbar__filename-text')
        await expect(exportFilename).toBeVisible()
        await expect(exportFilename).toContainText('.csv')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const downloadLink = page.locator('.file-toolbar__icon-link[download]')
      await expect(downloadLink).toHaveAttribute('href', /.+/)

      const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()])

      const downloadPath = await download.path()
      const content = fs.readFileSync(downloadPath, 'utf8')

      expect(content).toContain('S3 E2E Export 1')
      expect(content).toContain('S3 E2E Export 2')
    })
  })

  test.describe('Streaming and Preview', () => {
    test('should download large export via streaming without truncation', async () => {
      await page.goto(postsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      // Clear any inherited limit so all records are exported
      const limitField = page.locator('input[name="limit"]')
      await limitField.clear()

      const downloadButton = page.locator('.doc-controls__controls button', {
        hasText: 'Download',
      })
      await expect(downloadButton).toBeVisible()

      const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])

      const downloadPath = await download.path()
      expect(downloadPath).not.toBeNull()

      const stats = fs.statSync(downloadPath)
      expect(stats.size).toBeGreaterThan(1000)

      const content = fs.readFileSync(downloadPath, 'utf-8')
      const lines = content.split('\n').filter((line) => line.trim())
      expect(lines.length).toBeGreaterThan(50)

      const suggestedFilename = download.suggestedFilename()
      expect(suggestedFilename).toMatch(/\.csv/)
    })

    test('should show export preview with pagination limited to 10 rows', async () => {
      await page.goto(postsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const tableBody = page.locator('.export-preview table tbody')
      await expect(tableBody).toBeVisible()

      const dataRows = page.locator('.export-preview table tbody tr')
      const rowCount = await dataRows.count()

      expect(rowCount).toBeLessThanOrEqual(10)
      expect(rowCount).toBeGreaterThan(0)

      const exportCount = page.locator('.export-preview__export-count')
      await expect(exportCount).toContainText('documents to export')
    })
  })

  test.describe('beforeExport Preview Customizations', () => {
    let pagesURL: AdminUrlUtil

    test.beforeAll(async () => {
      pagesURL = new AdminUrlUtil(serverURL, 'pages')

      const users = await payload.find({ collection: 'users', limit: 1, overrideAccess: true })
      const userId = users.docs[0]!.id

      await payload.create({
        collection: 'pages',
        data: {
          _status: 'published',
          customRelationship: userId,
          customRelIdName: userId,
          customRelNameEmail: userId,
          title: 'E2E beforeExport Preview Test',
        },
        overrideAccess: true,
      })
    })

    test.afterAll(async () => {
      await payload.delete({
        collection: 'pages',
        where: { title: { equals: 'E2E beforeExport Preview Test' } },
        overrideAccess: true,
      })
    })

    test('should show derived columns instead of original columns in export preview', async () => {
      await page.goto(pagesURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Pages',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass()

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await expect(async () => {
        const headerCells = page.locator('.export-preview table thead th')
        const headerTexts = await headerCells.allTextContents()

        // Derived columns from beforeExport hooks should be present in the preview headers
        expect(headerTexts).not.toContain('customRelationship')
        expect(headerTexts).toContain('customRelationship_id')
        expect(headerTexts).toContain('customRelationship_email')
        expect(headerTexts).toContain('customRelNameEmail_name')
        expect(headerTexts).toContain('customRelNameEmail_email')
        expect(headerTexts).toContain('customRelIdName_id')
        expect(headerTexts).toContain('customRelIdName_locationName')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })
  })

  test.describe('Max Limit Enforcement', () => {
    let postsWithLimitsURL: AdminUrlUtil
    let postsWithLimitsExportURL: AdminUrlUtil
    let postsWithLimitsImportURL: AdminUrlUtil

    test.beforeAll(async () => {
      postsWithLimitsURL = new AdminUrlUtil(serverURL, 'posts-with-limits')
      postsWithLimitsExportURL = new AdminUrlUtil(serverURL, 'posts-with-limits-export')
      postsWithLimitsImportURL = new AdminUrlUtil(serverURL, 'posts-with-limits-import')

      // Create 10 test documents (more than the limit of 5)
      for (let i = 0; i < 10; i++) {
        await payload.create({
          collection: 'posts-with-limits',
          data: { title: `E2E Limit Test Post ${i}` },
          overrideAccess: true,
        })
      }
    })

    test.afterAll(async () => {
      // Clean up test documents
      await payload.delete({
        collection: 'posts-with-limits',
        where: {
          title: { contains: 'E2E Limit Test Post' },
        },
        overrideAccess: true,
      })
    })

    test('should show maxLimit in export preview and cap document count', async () => {
      await page.goto(postsWithLimitsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts With Limits',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      // The export count should show 5 (the maxLimit), not 10
      const exportCount = page.locator('.export-preview__export-count')
      await expect(exportCount).toContainText('5 documents to export')
    })

    test('should show limit capped warning when user limit exceeds maxLimit', async () => {
      await page.goto(postsWithLimitsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts With Limits',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const limitField = page.locator('input[name="limit"]')
      await limitField.fill('10')

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const exportCount = page.locator('.export-preview__export-count')
      await expect(exportCount).toContainText('5 documents to export')

      const limitCapped = page.locator('.export-preview__limit-capped')
      await expect(limitCapped).toBeVisible()
      await expect(limitCapped).toContainText('Limit capped to maximum of 5')

      const tableRows = page.locator('.export-preview table tbody tr')
      await expect(tableRows).toHaveCount(5)
    })

    test('should enforce maxLimit when creating export', async () => {
      await page.goto(postsWithLimitsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts With Limits',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await saveDocAndAssert(page, '#action-save')

      await expect(async () => {
        await page.reload()

        const exportFilename = page.locator('.file-toolbar__filename-text')
        await expect(exportFilename).toBeVisible()
        await expect(exportFilename).toContainText('.csv')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const downloadLink = page.locator('.file-toolbar__icon-link[download]')
      await expect(downloadLink).toHaveAttribute('href', /.+/)

      const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()])

      const downloadPath = await download.path()
      const content = fs.readFileSync(downloadPath, 'utf8')
      const lines = content.split('\n').filter((line) => line.trim())

      expect(lines.length).toBe(6)
    })

    test('should show warning in import preview when file exceeds maxLimit', async () => {
      const csvContent = Array.from({ length: 10 }, (_, i) => `"E2E Import Limit Test ${i}"`).join(
        '\n',
      )
      const csvFile = `title\n${csvContent}`

      await page.goto(postsWithLimitsImportURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      // Collection field is disabled since this custom import only targets one collection
      const collectionField = page.locator('#field-collectionSlug')
      await expect(collectionField.locator('.rs__control')).toHaveAttribute('aria-disabled', 'true')
      await expect(collectionField.locator('.rs__single-value')).toContainText('Posts With Limits')

      const fileInput = page.locator('input[type="file"]')
      await fileInput.setInputFiles({
        name: 'exceed-limit-test.csv',
        buffer: Buffer.from(csvFile),
        mimeType: 'text/csv',
      })

      await expect(async () => {
        await expect(page.locator('.import-preview__import-count')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const importCount = page.locator('.import-preview__import-count')
      await expect(importCount).toContainText('10 documents to import')
    })
  })

  test.describe('Dynamic User-Based Limits', () => {
    let postsWithLimitsURL: AdminUrlUtil
    let postsWithLimitsImportURL: AdminUrlUtil

    test.beforeAll(async () => {
      postsWithLimitsURL = new AdminUrlUtil(serverURL, 'posts-with-limits')
      postsWithLimitsImportURL = new AdminUrlUtil(serverURL, 'posts-with-limits-import')

      // Update the dev user's limit to 7
      const devUsers = await payload.find({
        collection: 'users',
        where: { email: { equals: 'dev@payloadcms.com' } },
        overrideAccess: true,
      })

      await payload.update({
        id: devUsers.docs[0]!.id,
        collection: 'users',
        data: { limit: 7 },
        overrideAccess: true,
      })

      // Create 10 test documents (more than both limits)
      for (let i = 0; i < 10; i++) {
        await payload.create({
          collection: 'posts-with-limits',
          data: { title: `E2E Dynamic Limit Post ${i}` },
          overrideAccess: true,
        })
      }
    })

    test.afterAll(async () => {
      // Reset the dev user's limit
      const devUsers = await payload.find({
        collection: 'users',
        where: { email: { equals: 'dev@payloadcms.com' } },
        overrideAccess: true,
      })

      await payload.update({
        id: devUsers.docs[0]!.id,
        collection: 'users',
        data: { limit: null },
        overrideAccess: true,
      })

      // Clean up test documents
      await payload.delete({
        collection: 'posts-with-limits',
        where: {
          title: { contains: 'E2E Dynamic Limit Post' },
        },
        overrideAccess: true,
      })
    })

    test('should show dynamic maxLimit of 7 in export preview when user limit is 7', async () => {
      await page.goto(postsWithLimitsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts With Limits',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      // The export count should show 7 (the dynamic user limit), not 5
      const exportCount = page.locator('.export-preview__export-count')
      await expect(exportCount).toContainText('7 documents to export')
    })

    test('should export exactly 7 documents with dynamic user limit', async () => {
      await page.goto(postsWithLimitsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts With Limits',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await saveDocAndAssert(page, '#action-save')

      await expect(async () => {
        await page.reload()

        const exportFilename = page.locator('.file-toolbar__filename-text')
        await expect(exportFilename).toBeVisible()
        await expect(exportFilename).toContainText('.csv')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const downloadLink = page.locator('.file-toolbar__icon-link[download]')
      await expect(downloadLink).toHaveAttribute('href', /.+/)

      const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()])

      const downloadPath = await download.path()
      const content = fs.readFileSync(downloadPath, 'utf8')
      const lines = content.split('\n').filter((line) => line.trim())

      // 7 data rows + 1 header row = 8 lines
      expect(lines.length).toBe(8)
    })

    test('should show limit capped to 7 when user limit exceeds dynamic maxLimit', async () => {
      await page.goto(postsWithLimitsURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.getByRole('menuitem', {
        name: 'Export Posts With Limits',
        exact: true,
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      await expect(async () => {
        await expect(page.locator('.export-preview')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const limitField = page.locator('input[name="limit"]')
      await limitField.fill('20')

      await expect(async () => {
        await expect(page.locator('.export-preview table')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const exportCount = page.locator('.export-preview__export-count')
      await expect(exportCount).toContainText('7 documents to export')

      const limitCapped = page.locator('.export-preview__limit-capped')
      await expect(limitCapped).toBeVisible()
      await expect(limitCapped).toContainText('Limit capped to maximum of 7')

      const tableRows = page.locator('.export-preview table tbody tr')
      await expect(tableRows).toHaveCount(7)
    })

    test('should still show import limit of 5 despite user limit of 7', async () => {
      const csvContent = Array.from(
        { length: 10 },
        (_, i) => `"E2E Dynamic Import Test ${i}"`,
      ).join('\n')
      const csvFile = `title\n${csvContent}`

      await page.goto(postsWithLimitsImportURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      // Collection field is disabled since this custom import only targets one collection
      const collectionField = page.locator('#field-collectionSlug')
      await expect(collectionField.locator('.rs__control')).toHaveAttribute('aria-disabled', 'true')
      await expect(collectionField.locator('.rs__single-value')).toContainText('Posts With Limits')

      const fileInput = page.locator('input[type="file"]')
      await fileInput.setInputFiles({
        name: 'dynamic-limit-import-test.csv',
        buffer: Buffer.from(csvFile),
        mimeType: 'text/csv',
      })

      await expect(async () => {
        await expect(page.locator('.import-preview__import-count')).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const importCount = page.locator('.import-preview__import-count')
      await expect(importCount).toContainText('10 documents to import')
    })
  })

  test.describe('column mapping e2e', () => {
    const tempFiles: string[] = []
    const createdTitles: string[] = []

    test.afterEach(async () => {
      for (const filePath of tempFiles) {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath)
        }
      }
      tempFiles.length = 0

      for (const title of createdTitles) {
        await payload.delete({
          collection: postsWithColumnMapSlug,
          where: { title: { equals: title } },
          overrideAccess: true,
        })
      }
      createdTitles.length = 0
    })

    test('should import a CSV with foreign column headers through the admin UI', async () => {
      const csvContent =
        '"Post Title","Summary","View Count"\n' +
        '"E2E Foreign A","e2e summary a","11"\n' +
        '"E2E Foreign B","e2e summary b","22"\n'
      const csvPath = path.join(__dirname, 'uploads', 'e2e-column-map-import.csv')
      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)
      createdTitles.push('E2E Foreign A', 'E2E Foreign B')

      const columnMapImportsURL = new AdminUrlUtil(serverURL, 'posts-with-column-map-import')
      await page.goto(columnMapImportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await page.setInputFiles('input[type="file"]', csvPath)
      await expect(page.locator('#field-filemanager-filename')).toHaveValue(
        'e2e-column-map-import.csv',
      )

      const importModeField = page.locator('#field-importMode')
      await importModeField.click()
      await page.locator('.rs__option:has-text("create")').first().click()

      await saveDocAndAssert(page)

      await expect(async () => {
        const { docs } = await payload.find({
          collection: postsWithColumnMapSlug,
          where: { title: { in: ['E2E Foreign A', 'E2E Foreign B'] } },
          overrideAccess: true,
        })
        expect(docs).toHaveLength(2)
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const imported = await payload.find({
        collection: postsWithColumnMapSlug,
        sort: 'title',
        where: { title: { in: ['E2E Foreign A', 'E2E Foreign B'] } },
        overrideAccess: true,
      })

      expect(imported.docs[0]!.title).toBe('E2E Foreign A')
      expect(imported.docs[0]!.excerpt).toBe('e2e summary a')
      expect(imported.docs[0]!.count).toBe(11)
      expect(imported.docs[1]!.title).toBe('E2E Foreign B')
      expect(imported.docs[1]!.count).toBe(22)
    })

    test('should export CSV with renamed column headers via admin save', async () => {
      await payload.create({
        collection: postsWithColumnMapSlug,
        data: { count: 99, excerpt: 'exported summary', title: 'E2E Export Rename' },
        overrideAccess: true,
      })
      createdTitles.push('E2E Export Rename')

      const columnMapExportsURL = new AdminUrlUtil(serverURL, 'posts-with-column-map-export')
      await page.goto(columnMapExportsURL.create)
      await expect(page.locator('.collection-edit')).toBeVisible()

      await saveDocAndAssert(page, '#action-save')

      await expect(async () => {
        await page.reload()
        const exportFilename = page.locator('.file-toolbar__filename-text')
        await expect(exportFilename).toBeVisible()
        await expect(exportFilename).toContainText('.csv')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const exports = await payload.find({
        collection: 'posts-with-column-map-export',
        limit: 1,
        sort: '-createdAt',
        overrideAccess: true,
      })

      expect(exports.docs).toHaveLength(1)
      const exportDoc = exports.docs[0]! as unknown as { filename: string; id: number | string }
      const response = await page.request.get(
        `${serverURL}/api/posts-with-column-map-export/file/${encodeURIComponent(exportDoc.filename)}`,
      )
      expect(response.ok()).toBe(true)
      const rows = await readCSV(await response.body())

      const matching = rows.find((row) => row['Post Title'] === 'E2E Export Rename')
      expect(matching).toBeDefined()
      expect(matching!.Summary).toBe('exported summary')
      expect(matching!['View Count']).toBe('99')
      expect(matching!.title).toBeUndefined()

      await payload.delete({
        id: exportDoc.id,
        collection: 'posts-with-column-map-export',
        overrideAccess: true,
      })
    })
  })

  test.describe('Hooks — Preview', () => {
    const createdPostIds: (number | string)[] = []

    test.beforeAll(async () => {
      // Seed two posts so the export preview has rows to show
      for (let i = 1; i <= 2; i++) {
        const doc = await payload.create({
          collection: postsWithHooksSlug,
          data: { count: i, secret: `secret-${i}`, title: `Hook Preview Post ${i}` },
          overrideAccess: true,
        })
        createdPostIds.push(doc.id)
      }
    })

    test.afterAll(async () => {
      for (const id of createdPostIds) {
        await payload
          .delete({ id, collection: postsWithHooksSlug, overrideAccess: true })
          .catch(() => null)
      }
    })

    // These tests call the preview REST endpoints directly (POST to /api/.../export-preview
    // and /api/.../preview-data) rather than driving the browser UI. The preview endpoints
    // are registered as plain Payload endpoints, not Next.js server actions, so they work
    // reliably in dev mode without triggering UnrecognizedActionError from hot-reload races.

    test('should apply export.hooks.before in CSV export preview (secret field masked)', async () => {
      const response = await page.request.post(
        `${serverURL}/api/posts-with-hooks-export/export-preview`,
        {
          data: {
            collectionSlug: postsWithHooksSlug,
            format: 'csv',
          },
        },
      )

      expect(response.ok()).toBe(true)
      const body = await response.json()

      expect(body.docs).toBeDefined()
      expect(body.docs.length).toBeGreaterThan(0)

      // export.hooks.before removes the `secret` field — it must be absent from all preview rows
      for (const doc of body.docs) {
        expect(doc).not.toHaveProperty('secret')
        expect(doc).toHaveProperty('title')
      }

      // secret column must not appear in the CSV column list
      expect(body.columns).toBeDefined()
      expect(body.columns).not.toContain('secret')
      expect(body.columns).toContain('title')
    })

    test('should apply export.hooks.before in JSON export preview (secret field masked)', async () => {
      const response = await page.request.post(
        `${serverURL}/api/posts-with-hooks-export/export-preview`,
        {
          data: {
            collectionSlug: postsWithHooksSlug,
            format: 'json',
          },
        },
      )

      expect(response.ok()).toBe(true)
      const body = await response.json()

      expect(body.docs).toBeDefined()
      expect(body.docs.length).toBeGreaterThan(0)

      // export.hooks.before masks secret for JSON format too
      for (const doc of body.docs) {
        expect(doc).not.toHaveProperty('secret')
        expect(doc).toHaveProperty('title')
      }
    })

    test('should apply import.hooks.before in CSV import preview (title gets _imported suffix)', async () => {
      const csvContent = 'title,count\n"Hook Preview Import CSV","1"'
      const fileData = Buffer.from(csvContent).toString('base64')

      const response = await page.request.post(
        `${serverURL}/api/posts-with-hooks-import/preview-data`,
        {
          data: {
            collectionSlug: postsWithHooksSlug,
            fileData,
            format: 'csv',
          },
        },
      )

      expect(response.ok()).toBe(true)
      const body = await response.json()

      expect(body.docs).toBeDefined()
      expect(body.docs).toHaveLength(1)

      // import.hooks.before appends '_imported' to the title
      expect(body.docs[0].title).toBe('Hook Preview Import CSV_imported')
    })

    test('should apply import.hooks.before in JSON import preview (title gets _imported suffix)', async () => {
      const jsonContent = JSON.stringify([{ count: 2, title: 'Hook Preview Import JSON' }])
      const fileData = Buffer.from(jsonContent).toString('base64')

      const response = await page.request.post(
        `${serverURL}/api/posts-with-hooks-import/preview-data`,
        {
          data: {
            collectionSlug: postsWithHooksSlug,
            fileData,
            format: 'json',
          },
        },
      )

      expect(response.ok()).toBe(true)
      const body = await response.json()

      expect(body.docs).toBeDefined()
      expect(body.docs).toHaveLength(1)

      // import.hooks.before appends '_imported' to the title
      expect(body.docs[0].title).toBe('Hook Preview Import JSON_imported')
    })
  })

  // Drive the browser to verify that preview components forward custom fields.
  test.describe('Hooks — custom fields on the preview forms', () => {
    const createdPostIDs: (number | string)[] = []
    const tempFiles: string[] = []

    test.beforeAll(async () => {
      const doc = await payload.create({
        collection: postsWithHooksSlug,
        data: { count: 1, secret: 'custom-field-secret', title: 'Custom Field Preview Post' },
      })

      createdPostIDs.push(doc.id)
    })

    test.afterAll(async () => {
      for (const filePath of tempFiles) {
        fs.rmSync(filePath, { force: true })
      }
      tempFiles.length = 0

      for (const id of createdPostIDs) {
        await payload.delete({ id, collection: postsWithHooksSlug })
      }
      createdPostIDs.length = 0
    })

    test('should send a custom export field to the preview endpoint for the before hook to read', async () => {
      await page.goto(postsWithHooksURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')
      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createExportButton = page.locator('.popup__scroll-container button', {
        hasText: 'Export',
      })
      await expect(createExportButton).toBeVisible()
      await createExportButton.click()

      const previewTable = page.locator('.export-preview table')

      await expect(async () => {
        await expect(previewTable).toBeVisible()
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const batchRefHeader = previewTable.locator('thead th').filter({ hasText: batchRefFieldName })

      await expect(batchRefHeader).toHaveCount(0)

      await page.locator(`#field-${batchRefFieldName}`).fill('E2E-EXPORT-REF')

      await expect(async () => {
        await expect(batchRefHeader).toHaveCount(1)
        await expect(previewTable).toContainText('E2E-EXPORT-REF')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should send a custom import field to the preview endpoint for the before hook to read', async () => {
      const csvContent = 'title,count\n"Custom Field Preview Import","1"'
      const csvPath = path.join(__dirname, 'uploads', 'e2e-import-doc-custom-field.csv')

      fs.writeFileSync(csvPath, csvContent)
      tempFiles.push(csvPath)

      await page.goto(postsWithHooksURL.list)
      await expect(page.locator('.collection-list')).toBeVisible()

      const listMenuButton = page.locator('#list-menu')

      await expect(listMenuButton).toBeVisible()
      await listMenuButton.click()

      const createImportButton = page.locator('.popup__scroll-container button', {
        hasText: 'Import',
      })
      await expect(createImportButton).toBeVisible()
      await createImportButton.click()

      // See the note on the update-mode import test: setInputFiles fires a one-shot native
      // change event, so retry until the upload field's React onChange is hydrated.
      await expect(async () => {
        await page.setInputFiles('input[type="file"]', csvPath)
        await expect(page.locator('#field-filemanager-filename')).toHaveValue(
          'e2e-import-doc-custom-field.csv',
          { timeout: 2000 },
        )
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      const previewTable = page.locator('.import-preview table')

      await expect(async () => {
        await expect(previewTable).toContainText('Custom Field Preview Import_imported')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })

      await page.locator(`#field-${batchRefFieldName}`).fill('E2E-IMPORT-REF')

      // import.hooks.before appends the reference it reads from importDoc to every title
      await expect(async () => {
        await expect(previewTable).toContainText(
          'Custom Field Preview Import_imported_E2E-IMPORT-REF',
        )
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })
  })
})
