import { Storage } from '@google-cloud/storage'
import { expect } from '@playwright/test'
import dotenv from 'dotenv'
import path from 'node:path'

import { test } from '../__helpers/e2e/testWithCleanup.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../__setup/e2e/ensureCompilationIsDone.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { checkLocalizedUpload } from '../plugin-cloud-storage/localizedUploadSmoke.js'

dotenv.config({ path: path.resolve(import.meta.dirname, '../plugin-cloud-storage/.env.emulated') })

test('stores independent localized files in GCS', async ({ page, onTestFinished }) => {
  test.setTimeout(TEST_TIMEOUT_LONG)
  const { serverURL } = await initPayloadE2ENoConfig({ dirname: import.meta.dirname })
  const storage = new Storage({
    apiEndpoint: process.env.GCS_ENDPOINT,
    projectId: process.env.GCS_PROJECT_ID,
  })
  const bucket = storage.bucket(process.env.GCS_BUCKET!)
  if (!(await bucket.exists())[0]) {
    await bucket.create()
  }
  await ensureCompilationIsDone({ page, serverURL })
  // fake-gcs-server serves a resumable upload as binary even when the SDK supplies its MIME type.
  expect(
    await checkLocalizedUpload({
      onTestFinished,
      clientUploads: false,
      expectedResponseMimeTypes: ['image/png', 'application/octet-stream'],
      page,
      serverURL,
    }),
  ).toMatchObject({ filename: 'english.png' })
})
