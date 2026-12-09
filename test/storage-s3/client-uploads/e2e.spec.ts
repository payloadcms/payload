import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import dotenv from 'dotenv'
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

  test('should finish saving a client upload after leaving the page while it uploads', async () => {
    test.setTimeout(TEST_TIMEOUT_LONG)

    const countUploads = async () => {
      const res = await page.request.get(
        `${mediaURL.serverURL}/api/${mediaSlug}?where[filename][like]=ios-image&limit=0&depth=0`,
      )

      return ((await res.json()) as { totalDocs: number }).totalDocs
    }
    const countBefore = await countUploads()

    // Leaving below must stay a client-side navigation, which keeps the save running. Open the
    // page it goes to once first, so a cold compile cannot turn it into a full page load.
    await page.goto(new AdminUrlUtil(mediaURL.serverURL, 'users').list)
    await gotoAndWaitForForm(page, mediaURL.create)
    await page.setInputFiles(
      'input[type="file"]',
      path.resolve(dirname, '../../uploads/ios-image.jpeg'),
    )
    await expect(page.locator('#field-filemanager-filename')).toHaveValue('ios-image.jpeg')

    // 1.1 MB at 50 KB/s takes about 20 seconds, so the form unmounts while the file is still sent
    // even when the next page loads slowly.
    const stopThrottling = await throttleUploads({ bytesPerSecond: 50 * 1024, page })

    try {
      await page.click('#action-save')
      await expect(page.locator('.payload-toast-container')).toContainText(
        /Uploading ios-image\.jpeg: \d+%/,
      )

      // The file is already on its way to storage, so the save must still create the document.
      await page.evaluate(() => {
        ;(window as { __payloadBeforeLeaving?: boolean } & Window).__payloadBeforeLeaving = true
      })
      await page.locator('nav').getByRole('link', { exact: true, name: 'Users' }).click()
      await expect(page).toHaveURL(/\/collections\/users/)
      await expect(page.getByRole('button', { name: 'Leave anyway' })).toBeHidden()
      expect(
        await page.evaluate(
          () => (window as { __payloadBeforeLeaving?: boolean } & Window).__payloadBeforeLeaving,
        ),
        'Leaving must be a client-side navigation',
      ).toBe(true)
      // The form is gone while the file is still sent, so the save continues on its own.
      await expect(
        page.getByText('The upload will finish in the background and the document will be saved'),
      ).toBeVisible()
    } finally {
      await stopThrottling()
    }

    await expect(
      page
        .locator('.payload-toast-container [data-sonner-toast]')
        .filter({ hasText: 'Upload finished and the document was saved.' }),
    ).toBeVisible({ timeout: POLL_TOPASS_TIMEOUT })
    await expect.poll(countUploads).toBe(countBefore + 1)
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
