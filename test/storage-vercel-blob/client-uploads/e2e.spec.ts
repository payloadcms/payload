import type { Page } from '@playwright/test'

import { expect } from '@playwright/test'
import dotenv from 'dotenv'
import * as path from 'path'
import { fileURLToPath } from 'url'

import { exactText, gotoAndWaitForForm, saveDocAndAssert } from '../../__helpers/e2e/helpers.js'
import { test } from '../../__helpers/e2e/testWithCleanup.js'
import {
  expectUploadProgressSequence,
  recordToastHistory,
} from '../../__helpers/e2e/uploadProgress.js'
import { AdminUrlUtil } from '../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../__setup/e2e/ensureCompilationIsDone.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../../playwright.config.js'
import { checkLocalizedUpload } from '../../plugin-cloud-storage/localizedUploadSmoke.js'
import { mediaSlug } from '../shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

dotenv.config({ path: path.resolve(dirname, '../../plugin-cloud-storage/.env.emulated') })

// e.g. "localhost:3100" — used to detect file upload requests going to Vercel Blob emulator
const blobHost = new URL(process.env.STORAGE_VERCEL_BLOB_BASE_URL!).host
const FILE_SIZE_THRESHOLD = 1_000

const mediaContainerSlug = 'media-container'

test.describe('storage-vercel-blob client uploads E2E', () => {
  let page: Page
  let mediaURL: AdminUrlUtil
  let mediaContainerURL: AdminUrlUtil
  let serverURL: string
  let payloadHost: string

  async function deleteAllMedia() {
    // Delete all media documents so blobs are also removed from the emulator.
    // The afterDelete hook triggers blob deletion, preventing "Blob already exists" errors
    // on re-runs (the emulator rejects duplicate filenames).
    try {
      const res = await fetch(`${serverURL}/api/media?limit=100`)
      if (res.ok) {
        const { docs }: { docs: { id: string }[] } = await res.json()
        await Promise.all(
          docs.map((doc) =>
            fetch(`${serverURL}/api/media/${doc.id}`, { method: 'DELETE' }).catch(() => null),
          ),
        )
      }
    } catch (_err) {
      // ignore cleanup errors
    }
  }

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ serverURL } = await initPayloadE2ENoConfig({ dirname }))
    payloadHost = new URL(serverURL).host

    mediaURL = new AdminUrlUtil(serverURL, mediaSlug)
    mediaContainerURL = new AdminUrlUtil(serverURL, mediaContainerSlug)

    const context = await browser.newContext()
    page = await context.newPage()
    await ensureCompilationIsDone({ page, serverURL })
    await deleteAllMedia()
  })

  test.afterEach(deleteAllMedia)

  test('stores independent localized files in Vercel Blob', async ({ onTestFinished }) => {
    test.setTimeout(TEST_TIMEOUT_LONG)
    expect(
      await checkLocalizedUpload({ onTestFinished, page, serverURL, versionsEnabled: false }),
    ).toMatchObject({
      filename: 'english.png',
    })
  })

  test('should complete a single client upload via the admin UI', async () => {
    await gotoAndWaitForForm(page, mediaURL.create)
    await page.setInputFiles('input[type="file"]', path.resolve(dirname, '../../uploads/image.png'))
    await expect(page.locator('#field-filemanager-filename')).toHaveValue('image.png')
    await saveDocAndAssert(page)
  })

  test('should show upload progress while the file is sent to Vercel Blob', async () => {
    test.setTimeout(TEST_TIMEOUT_LONG)
    await gotoAndWaitForForm(page, mediaURL.create)
    await page.setInputFiles('input[type="file"]', path.resolve(dirname, '../../uploads/image.png'))
    await expect(page.locator('#field-filemanager-filename')).toHaveValue('image.png')

    const getToastHistory = await recordToastHistory({ page })

    // Small and not throttled: the Vercel Blob emulator ignores Range requests, which stalls the
    // server's 1 MiB image header read for larger files. Unthrottled, the upload may finish after
    // its first progress event, so one percentage is enough.
    await page.click('#action-save')
    await expect(page.locator('.payload-toast-container')).toContainText('successfully', {
      timeout: POLL_TOPASS_TIMEOUT,
    })

    expectUploadProgressSequence({
      fileName: 'image.png',
      history: await getToastHistory(),
      isProcessingRequired: false,
      minimumPercentCount: 1,
    })
  })

  test('should upload file directly to Vercel Blob, not through the Payload server', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const testPage = await context.newPage()

    const largeRequestsToPayload: string[] = []
    const uploadsToBlob: string[] = []

    testPage.on('request', (request) => {
      const url = request.url()
      const contentLength = parseInt(request.headers()['content-length'] ?? '0', 10)

      if (new URL(url).host === payloadHost && contentLength > FILE_SIZE_THRESHOLD) {
        largeRequestsToPayload.push(`${request.method()} ${url} (${contentLength} bytes)`)
      }
      if (new URL(url).host === blobHost) {
        uploadsToBlob.push(url)
      }
    })

    await gotoAndWaitForForm(testPage, mediaURL.create)
    await testPage.setInputFiles(
      'input[type="file"]',
      path.resolve(dirname, '../../uploads/image.png'),
    )
    await saveDocAndAssert(testPage)

    expect(
      largeRequestsToPayload,
      `File bytes were sent to Payload: ${largeRequestsToPayload.join(', ')}`,
    ).toHaveLength(0)

    expect(
      uploadsToBlob.length,
      'Expected at least one request to the Vercel Blob emulator',
    ).toBeGreaterThanOrEqual(1)

    await context.close()
  })

  test('should bulk upload multiple files directly to Vercel Blob, not through Payload', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const testPage = await context.newPage()

    const largeRequestsToPayload: string[] = []
    const uploadsToBlob: string[] = []

    testPage.on('request', (request) => {
      const url = request.url()
      const contentLength = parseInt(request.headers()['content-length'] ?? '0', 10)

      if (new URL(url).host === payloadHost && contentLength > FILE_SIZE_THRESHOLD) {
        largeRequestsToPayload.push(`${request.method()} ${url} (${contentLength} bytes)`)
      }
      if (new URL(url).host === blobHost) {
        uploadsToBlob.push(url)
      }
    })

    await gotoAndWaitForForm(testPage, mediaContainerURL.create)

    const createNewButton = testPage.locator('#field-files button', {
      hasText: exactText('Create New'),
    })
    await expect(createNewButton).toBeVisible()
    await expect(createNewButton).toBeEnabled()
    await createNewButton.click()

    const bulkUploadModal = testPage.locator('#files-bulk-upload-modal-slug-1')
    await expect(bulkUploadModal).toBeVisible()

    await bulkUploadModal
      .locator('.dropzone input[type="file"]')
      .setInputFiles([
        path.resolve(dirname, '../../uploads/image.png'),
        path.resolve(dirname, '../../uploads/test-image.png'),
      ])

    const saveButton = bulkUploadModal.locator('.bulk-upload--actions-bar__saveButtons button')
    await saveButton.click()

    await expect(bulkUploadModal).toBeHidden({ timeout: 30_000 })

    expect(
      uploadsToBlob.length,
      'Expected uploads to go to Vercel Blob, not Payload',
    ).toBeGreaterThanOrEqual(2)

    expect(
      largeRequestsToPayload,
      `File bytes were sent to Payload: ${largeRequestsToPayload.join(', ')}`,
    ).toHaveLength(0)

    const items = testPage.locator('#field-files .upload--has-many__dragItem')
    await expect(items).toHaveCount(2)

    await context.close()
  })

  test('should bulk upload files from the list view directly to Vercel Blob, not through Payload', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const testPage = await context.newPage()

    const largeRequestsToPayload: string[] = []
    const uploadsToBlob: string[] = []

    testPage.on('request', (request) => {
      const url = request.url()
      const contentLength = parseInt(request.headers()['content-length'] ?? '0', 10)

      if (new URL(url).host === payloadHost && contentLength > FILE_SIZE_THRESHOLD) {
        largeRequestsToPayload.push(`${request.method()} ${url} (${contentLength} bytes)`)
      }
      if (new URL(url).host === blobHost) {
        uploadsToBlob.push(url)
      }
    })

    await testPage.goto(mediaURL.list)
    await expect(testPage.locator('.list-header__title')).toBeVisible()

    const bulkUploadButton = testPage.locator('.list-header__title-actions button', {
      hasText: 'Bulk Upload',
    })
    await expect(bulkUploadButton).toBeEnabled()

    // Click and retry until dropzone appears (handles hydration timing)
    const dropzoneInput = testPage.locator('.dropzone input[type="file"]')
    await expect(async () => {
      await bulkUploadButton.click()
      await expect(dropzoneInput).toBeAttached({ timeout: 1500 })
    }).toPass({ intervals: [500], timeout: 5000 })

    await testPage.setInputFiles('.dropzone input[type="file"]', [
      path.resolve(dirname, '../../uploads/image.png'),
      path.resolve(dirname, '../../uploads/test-image.png'),
    ])

    const bulkUploadModal = testPage.locator('#media-bulk-upload-modal-slug-1')
    const saveButton = bulkUploadModal.locator('.bulk-upload--actions-bar__saveButtons button')
    await expect(saveButton).toBeVisible()
    await saveButton.click()

    await expect(bulkUploadModal).toBeHidden({ timeout: 30_000 })

    expect(
      uploadsToBlob.length,
      'Expected uploads to go to Vercel Blob, not Payload',
    ).toBeGreaterThanOrEqual(2)

    expect(
      largeRequestsToPayload,
      `File bytes were sent to Payload: ${largeRequestsToPayload.join(', ')}`,
    ).toHaveLength(0)

    await context.close()
  })
})
