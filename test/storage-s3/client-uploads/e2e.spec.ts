import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import dotenv from 'dotenv'
import { randomBytes } from 'node:crypto'
import * as path from 'path'
import { fileURLToPath } from 'url'

import { exactText, gotoAndWaitForForm, saveDocAndAssert } from '../../__helpers/e2e/helpers.js'
import {
  expectUploadProgressSequence,
  recordToastHistory,
  throttleUploads,
} from '../../__helpers/e2e/uploadProgress.js'
import { AdminUrlUtil } from '../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../__setup/e2e/ensureCompilationIsDone.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../../playwright.config.js'
import { mediaSlug } from '../shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

dotenv.config({ path: path.resolve(dirname, '../../plugin-cloud-storage/.env.emulated') })

// e.g. "localhost:4566" — used to detect file upload requests going directly to S3
const s3Endpoint =
  process.env.S3_ENDPOINT ?? process.env.AWS_ENDPOINT_URL ?? process.env.AWS_ENDPOINT_URL_S3

if (!s3Endpoint) {
  throw new Error('Missing S3 endpoint env (S3_ENDPOINT, AWS_ENDPOINT_URL, or AWS_ENDPOINT_URL_S3)')
}

const s3Host = new URL(s3Endpoint).host
// image.png is 89 KB — any request with content-length above this threshold is a file upload
const FILE_SIZE_THRESHOLD = 1_000

const mediaContainerSlug = 'media-container'

test.describe('storage-s3 client uploads E2E', () => {
  let page: Page
  let mediaURL: AdminUrlUtil
  let mediaContainerURL: AdminUrlUtil
  let payloadHost: string

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    const { serverURL } = await initPayloadE2ENoConfig({ dirname })

    payloadHost = new URL(serverURL).host
    mediaURL = new AdminUrlUtil(serverURL, mediaSlug)
    mediaContainerURL = new AdminUrlUtil(serverURL, mediaContainerSlug)

    const context = await browser.newContext()
    page = await context.newPage()
    await ensureCompilationIsDone({ page, serverURL })
  })

  test('should complete a single client upload via the admin UI', async () => {
    await gotoAndWaitForForm(page, mediaURL.create)
    await page.setInputFiles('input[type="file"]', path.resolve(dirname, '../../uploads/image.png'))
    await expect(page.locator('#field-filemanager-filename')).toHaveValue('image.png')
    await saveDocAndAssert(page)
  })

  test('should show upload progress while the file is sent to S3', async () => {
    test.setTimeout(TEST_TIMEOUT_LONG)
    await gotoAndWaitForForm(page, mediaURL.create)
    await page.setInputFiles(
      'input[type="file"]',
      path.resolve(dirname, '../../uploads/ios-image.jpeg'),
    )
    await expect(page.locator('#field-filemanager-filename')).toHaveValue('ios-image.jpeg')

    const getToastHistory = await recordToastHistory({ page })
    // 1.1 MB at 200 KB/s takes several seconds to send.
    const stopThrottling = await throttleUploads({ bytesPerSecond: 200 * 1024, page })

    // Throttle only the transfer to storage; the document request that follows is not slowed.
    try {
      await page.click('#action-save')
      // The recorded history, not the live toast: a fast save can replace the processing toast
      // between two checks of the page.
      await expect
        .poll(
          async () =>
            (await getToastHistory()).some((text) =>
              text.includes('Processing and saving ios-image.jpeg'),
            ),
          { timeout: POLL_TOPASS_TIMEOUT },
        )
        .toBe(true)
    } finally {
      await stopThrottling()
    }

    await expect(page.locator('.payload-toast-container')).toContainText('successfully', {
      timeout: POLL_TOPASS_TIMEOUT,
    })

    expectUploadProgressSequence({
      fileName: 'ios-image.jpeg',
      history: await getToastHistory(),
    })
  })

  test('should start uploading a file of 8 MiB or more as soon as it is picked', async () => {
    test.setTimeout(TEST_TIMEOUT_LONG)

    // Over the default 8 MiB upload session threshold, under this config's 10 MB size limit.
    const fileSize = 9 * 1024 * 1024
    const sessionRequests: string[] = []
    const recordSessionRequest = (request: { method: () => string; url: () => string }) => {
      if (new URL(request.url()).pathname.includes('/payload-upload-sessions')) {
        sessionRequests.push(`${request.method()} ${new URL(request.url()).pathname}`)
      }
    }

    page.on('request', recordSessionRequest)

    try {
      await gotoAndWaitForForm(page, mediaURL.create)

      // Recorded, not read live: a fast upload can finish and remove its toast between checks.
      const getToastHistory = await recordToastHistory({ page })

      await page.setInputFiles('input[type="file"]', {
        name: 'nine-mib.bin',
        buffer: randomBytes(fileSize),
        mimeType: 'application/octet-stream',
      })

      // The upload runs before Save is pressed.
      await expect
        .poll(async () => (await getToastHistory()).some((text) => text.includes('nine-mib.bin')), {
          timeout: POLL_TOPASS_TIMEOUT,
        })
        .toBe(true)
      await expect.poll(() => sessionRequests.some((call) => call.startsWith('POST'))).toBe(true)

      await saveDocAndAssert(page)
    } finally {
      page.off('request', recordSessionRequest)
    }
  })

  test('should upload file directly to S3, not through the Payload server', async ({ browser }) => {
    const context = await browser.newContext()
    const testPage = await context.newPage()

    const largeRequestsToPayload: string[] = []
    const putsToS3: string[] = []

    testPage.on('request', (request) => {
      const url = request.url()
      const contentLength = parseInt(request.headers()['content-length'] ?? '0', 10)

      if (new URL(url).host === payloadHost && contentLength > FILE_SIZE_THRESHOLD) {
        largeRequestsToPayload.push(`${request.method()} ${url} (${contentLength} bytes)`)
      }
      if (new URL(url).host === s3Host && request.method() === 'PUT') {
        putsToS3.push(url)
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
      putsToS3.length,
      'Expected at least one PUT request to the S3 endpoint',
    ).toBeGreaterThanOrEqual(1)

    await context.close()
  })

  test('should bulk upload multiple files directly to S3, not through Payload', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const testPage = await context.newPage()

    const largeRequestsToPayload: string[] = []
    const putsToS3: string[] = []

    testPage.on('request', (request) => {
      const url = request.url()
      const contentLength = parseInt(request.headers()['content-length'] ?? '0', 10)

      if (new URL(url).host === payloadHost && contentLength > FILE_SIZE_THRESHOLD) {
        largeRequestsToPayload.push(`${request.method()} ${url} (${contentLength} bytes)`)
      }
      if (new URL(url).host === s3Host && request.method() === 'PUT') {
        putsToS3.push(url)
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

    expect(putsToS3.length, 'Expected one PUT to S3 per uploaded file').toBeGreaterThanOrEqual(2)

    expect(
      largeRequestsToPayload,
      `File bytes were sent to Payload: ${largeRequestsToPayload.join(', ')}`,
    ).toHaveLength(0)

    const items = testPage.locator('#field-files .upload--has-many__dragItem')
    await expect(items).toHaveCount(2)

    await context.close()
  })

  test('should bulk upload files from the list view directly to S3, not through Payload', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const testPage = await context.newPage()

    const largeRequestsToPayload: string[] = []
    const putsToS3: string[] = []

    testPage.on('request', (request) => {
      const url = request.url()
      const contentLength = parseInt(request.headers()['content-length'] ?? '0', 10)

      if (new URL(url).host === payloadHost && contentLength > FILE_SIZE_THRESHOLD) {
        largeRequestsToPayload.push(`${request.method()} ${url} (${contentLength} bytes)`)
      }
      if (new URL(url).host === s3Host && request.method() === 'PUT') {
        putsToS3.push(url)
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

    expect(putsToS3.length, 'Expected one PUT to S3 per uploaded file').toBeGreaterThanOrEqual(2)

    expect(
      largeRequestsToPayload,
      `File bytes were sent to Payload: ${largeRequestsToPayload.join(', ')}`,
    ).toHaveLength(0)

    await context.close()
  })
})
