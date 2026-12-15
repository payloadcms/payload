import type { Page } from '@playwright/test'

import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { OnTestFinished } from '../__helpers/e2e/testWithCleanup.js'

import { gotoAndWaitForForm } from '../__helpers/e2e/helpers.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { localizedMediaSlug } from './localizedMedia.js'

/** Create through the Admin, then compare the exact bytes returned by the provider-backed URLs. */
export async function checkLocalizedUpload({
  clientUploads = true,
  expectedResponseMimeTypes = ['image/png'],
  onTestFinished,
  page,
  serverURL,
  versionsEnabled = true,
}: {
  clientUploads?: boolean
  expectedResponseMimeTypes?: string[]
  onTestFinished: OnTestFinished
  page: Page
  serverURL: string
  versionsEnabled?: boolean
}) {
  const media = new AdminUrlUtil(serverURL, localizedMediaSlug)
  const frenchBytes = await readFile(path.resolve(import.meta.dirname, '../uploads/small.png'))
  const englishBytes = await readFile(path.resolve(import.meta.dirname, '../uploads/image.png'))
  await gotoAndWaitForForm(page, `${media.create}?locale=fr`)
  await page.setInputFiles('input[type="file"]', {
    name: 'french.png',
    mimeType: 'image/png',
    buffer: frenchBytes,
  })
  const [{ id, documentURL }, instructions] = await Promise.all([
    page
      .waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === `/api/${localizedMediaSlug}`,
      )
      .then(async (created) => {
        expect(created.status(), await created.text()).toBe(201)
        const {
          doc: { id },
        } = await created.json()
        const documentURL = new URL(`/api/${localizedMediaSlug}/${id}`, serverURL)
        onTestFinished(async () => {
          await expect(await page.request.delete(documentURL.href)).toBeOK()
        })
        return { id, documentURL }
      }),
    clientUploads
      ? page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/upload-instructions',
        )
      : undefined,
    page.locator('#action-save').click(),
  ])
  if (instructions) {
    expect(instructions.status()).toBe(200)
    expect(new URL(instructions.url()).searchParams.get('locale')).toBe('fr')
  }
  const history = await page.request.get(
    new URL(`/api/${localizedMediaSlug}/versions`, serverURL).href,
    {
      params: { limit: 1, sort: '-updatedAt', 'where[parent][equals]': id },
    },
  )
  expect(history.status()).toBe(versionsEnabled ? 200 : 404)
  const versionID = versionsEnabled ? (await history.json()).docs[0].id : undefined
  const english = await page.request.patch(documentURL.href, {
    multipart: {
      _payload: '{}',
      file: { name: 'english.png', mimeType: 'image/png', buffer: englishBytes },
    },
    params: { locale: 'en' },
  })
  expect(english.ok(), await english.text()).toBe(true)

  const readFileURL = async (locale: string) => {
    const response = await page.request.get(documentURL.href, {
      params: { locale, fallbackLocale: 'none' },
    })
    expect(response.ok()).toBe(true)
    const doc = await response.json()
    expect(doc.mimeType).toBe('image/png')
    return new URL(doc.url, serverURL).href
  }

  const frenchURL = await readFileURL('fr')
  const englishURL = await readFileURL('en')
  expect(frenchURL).not.toBe(englishURL)
  for (const [url, bytes] of [
    [frenchURL, frenchBytes],
    [englishURL, englishBytes],
  ] as const) {
    const response = await page.request.get(url)
    expect(response.ok()).toBe(true)
    expect(expectedResponseMimeTypes).toContain(response.headers()['content-type']?.split(';')[0])
    expect(await response.body()).toEqual(bytes)
  }

  const removed = await page.request.patch(documentURL.href, {
    data: { filename: null },
    params: { fallbackLocale: 'none', locale: 'fr' },
  })
  expect(removed.ok(), await removed.text()).toBe(true)
  expect((await removed.json()).doc.filename).toBeFalsy()
  expect(await (await page.request.get(englishURL)).body()).toEqual(englishBytes)
  if (versionsEnabled) {
    const restored = await page.request.post(
      new URL(`/api/${localizedMediaSlug}/versions/${versionID}/restore-file`, serverURL).href,
      { params: { locale: 'fr' } },
    )
    await expect(restored).toBeOK()
    expect(await restored.json()).toEqual({
      id,
      filename: expect.any(String),
      message: expect.any(String),
    })
    expect(await (await page.request.get(await readFileURL('fr'))).body()).toEqual(frenchBytes)
    expect(await (await page.request.get(await readFileURL('en'))).body()).toEqual(englishBytes)
  }
  const retained = await page.request.get(documentURL.href, {
    params: { locale: 'en', fallbackLocale: 'none' },
  })
  expect(retained.ok()).toBe(true)
  return retained.json()
}
