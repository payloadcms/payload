import type { Request } from '@playwright/test'

import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { formatAdminURL } from 'payload/shared'
import { stringify } from 'qs-esm'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { changeLocale, saveDocAndAssert } from '../__helpers/e2e/helpers.js'
import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { restoreCases } from './restoreCases.js'

const localeNames = { en: 'English', fr: 'French', de: 'German' } as const

const collection = 'localized-media'
const image = path.resolve(import.meta.dirname, '../uploads/image.png')
const secondImage = path.resolve(import.meta.dirname, '../uploads/test-image.png')
let payload: PayloadTestSDK<Config>
let serverURL: string
let url: AdminUrlUtil

test('keeps a recovered French upload out of the English form', async ({ context }) => {
  const { page } = await initPage({ context, serverURL })
  const collection = 'localized-cloud-variants'
  const sessions = '/api/payload-upload-sessions'
  const filename = 'french-session.png'
  const created = await page.request.post(serverURL + sessions + '?locale=fr', {
    data: {
      collectionSlug: collection,
      operation: 'create',
      file: { filename, mimeType: 'image/png', size: 32 },
    },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  try {
    await payload.update({
      collection: 'payload-upload-sessions',
      id,
      data: { storageCompletedAt: new Date().toISOString() },
      overrideAccess: true,
    })
    const form = new AdminUrlUtil(serverURL, collection)
    await page.goto(form.create + '?locale=fr&uploadSession=' + id)
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveValue(filename)
    await changeLocale(page, 'en')
    await expect(page.getByRole('button', { name: 'Select a file', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'File name' })).toHaveCount(0)
  } finally {
    await payload.delete({ collection: 'payload-upload-sessions', id, overrideAccess: true })
  }
})

test.beforeAll(async () => {
  ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname: import.meta.dirname }))
  url = new AdminUrlUtil(serverURL, collection)
})

test('uses the standard file selection label when creating a localized upload', async ({
  context,
}) => {
  const { page } = await initPage({ context, serverURL })
  await page.goto(`${url.create}?locale=fr`)
  await expect(page.getByRole('button', { name: 'Select a file', exact: true })).toBeVisible()
})

test('shows the empty upload field for German when only French has a file', async ({ context }) => {
  const { page } = await initPage({ context, serverURL })
  const french = await payload.create({
    collection,
    data: {},
    filePath: image,
    locale: 'fr',
    overrideAccess: true,
  })
  try {
    const requestedLocales: string[] = []
    page.on('request', (request) => {
      const { pathname, searchParams } = new URL(request.url())
      const locale = searchParams.get('locale')
      if (pathname === `/api/${collection}/${french.id}` && locale) {
        requestedLocales.push(locale)
      }
    })
    await page.goto(`${url.edit(french.id)}?locale=de`)
    const manager = page.locator('.file-manager')
    const select = manager.getByRole('button', { name: 'Select a file', exact: true })
    const chooser = page.waitForEvent('filechooser')
    await select.press('Enter')
    await (await chooser).setFiles([])
    await expect(manager.getByText(french.filename!, { exact: true })).toHaveCount(0)
    await expect(manager.locator('img')).toHaveCount(0)
    await expect(manager.getByText(/showing a fallback file/i)).toHaveCount(0)
    expect(requestedLocales).not.toContain('fr')
    expect(requestedLocales).not.toContain('en')

    await changeLocale(page, 'fr')
    await expect(manager.getByRole('button', { name: french.filename! })).toBeVisible()
  } finally {
    await payload.delete({ collection, id: french.id, overrideAccess: true })
  }
})

test('shows both French file removals in the Admin Panel and keeps the English files', async ({
  context,
}) => {
  const { page } = await initPage({ context, serverURL })
  const collection = 'localized-unversioned'
  const urls = new AdminUrlUtil(serverURL, collection)
  const frenchQuery = stringify({ locale: 'fr' }, { addQueryPrefix: true })
  const documents: Pick<Config['collections'][typeof collection], 'filename' | 'id'>[] = []
  try {
    for (const filePath of [image, secondImage]) {
      const english = await payload.create({
        collection,
        data: {},
        filePath,
        locale: 'en',
        overrideAccess: false,
      })
      documents.push(english)
      const french = await payload.update({
        collection,
        id: english.id,
        data: {},
        filePath: secondImage,
        locale: 'fr',
        overrideAccess: false,
      })
      expect(french.filename).toEqual(expect.any(String))
    }

    for (const { id } of documents) {
      const endpoint = formatAdminURL({ apiRoute: '/api', path: `/${collection}/${id}`, serverURL })
      const removed = await page.request.patch(endpoint, {
        data: { filename: null },
        params: { locale: 'fr' },
      })
      await expect(removed).toBeOK()
    }
    for (const { id, filename } of documents) {
      await page.goto(urls.edit(id) + frenchQuery)
      const manager = page.locator('.file-manager')
      await expect(
        manager.getByRole('button', { name: 'Select a file', exact: true }),
      ).toBeVisible()
      await changeLocale(page, 'en')
      await expect(manager.getByRole('button', { name: filename!, exact: true })).toBeVisible()
    }
  } finally {
    for (const { id } of documents) {
      await payload.delete({ collection, id, overrideAccess: true })
    }
  }
})

test('uploads and replaces only the French file from the file menu', async ({
  context,
}, testInfo) => {
  const { page } = await initPage({ context, serverURL })
  const en = await payload.create({
    collection,
    data: {},
    locale: 'en',
    filePath: image,
    overrideAccess: true,
  })
  try {
    await page.goto(url.edit(en.id))
    await changeLocale(page, 'fr')
    await expect(page.getByRole('button', { name: 'Select a file', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit image' })).toBeHidden()
    await expect(page.locator('.file-toolbar')).toHaveCount(0)
    await page
      .locator('html')
      .evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
    const { violations } = await runAxeScan({ include: ['.file-manager'], page, testInfo })
    expect(violations).toEqual([])
    const select = page.getByRole('button', { name: 'Select a file', exact: true })
    await expect(select).toBeEnabled()
    await page.locator('.file-manager input[type=file]').setInputFiles(secondImage)
    await saveDocAndAssert(page)
    const fr = await payload.findByID({
      collection,
      id: en.id,
      locale: 'fr',
      fallbackLocale: false,
      overrideAccess: true,
    })
    expect(fr.filename).toContain('test-image')
    await page.getByRole('button', { name: fr.filename! }).click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: /remove/i })).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Replace file' }).press('Enter')
    await expect(select).toBeVisible()
    await page
      .locator('.file-manager input[type=file]')
      .setInputFiles(path.resolve(import.meta.dirname, '../uploads/test-pdf.pdf'))
    await saveDocAndAssert(page)
    const replacement = await payload.findByID({
      collection,
      id: en.id,
      locale: 'fr',
      fallbackLocale: false,
      overrideAccess: true,
    })
    expect(replacement.mimeType).toBe('application/pdf')
    await expect(page.getByRole('button', { name: replacement.filename! })).toBeVisible()
    const unchanged = await payload.findByID({
      collection,
      id: en.id,
      locale: 'en',
      overrideAccess: true,
    })
    expect(unchanged.filename).toBe(en.filename)
  } finally {
    await payload.delete({ collection, id: en.id, overrideAccess: true })
  }
})

test('restores the French file from a version using the keyboard', async ({ context }) => {
  const { page } = await initPage({ context, serverURL })
  const en = await payload.create({
    collection,
    data: {},
    locale: 'en',
    filePath: image,
    overrideAccess: true,
  })
  try {
    const fr = await payload.update({
      collection,
      id: en.id,
      data: {},
      locale: 'fr',
      filePath: secondImage,
      overrideAccess: true,
    })
    const {
      docs: [version],
    } = await payload.findVersions({
      collection,
      limit: 1,
      sort: '-updatedAt',
      where: { parent: { equals: en.id } },
      overrideAccess: true,
    })
    await payload.update({
      collection,
      id: en.id,
      data: { caption: 'Latest caption' },
      locale: 'fr',
      filePath: image,
      overrideAccess: true,
    })
    const versionURL = new URL(url.version(en.id, version!.id), serverURL)
    versionURL.searchParams.set('locale', 'fr')
    versionURL.searchParams.set('localeCodes', JSON.stringify(['en']))
    await page.goto(versionURL.toString())
    await expect(page.getByRole('button', { name: 'Restore this version' })).toBeVisible()
    const comparison = page.getByRole('group', { name: 'File', exact: true })
    const restore = page.getByRole('button', { name: 'Restore French file' })
    await expect(comparison).toHaveCount(0)
    await expect(restore).toHaveCount(0)
    versionURL.searchParams.delete('localeCodes')
    await page.goto(versionURL.toString())
    const fileLink = comparison.getByRole('link')
    await expect(fileLink).toHaveCount(1)
    const fileURL = new URL((await fileLink.getAttribute('href'))!, serverURL)
    expect(fileURL.searchParams.get('version')).toBe(String(version!.id))
    const download = await page.request.get(fileURL.toString())
    expect(download.status()).toBe(200)
    expect(await download.body()).toEqual(await readFile(secondImage))
    await restore.focus()
    await restore.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Restore French file' })
    await expect(dialog).toContainText(/only the French file/i)
    await dialog.getByRole('button', { name: 'Confirm' }).click()
    await expect(page).toHaveURL(new RegExp(`/${en.id}\\?locale=fr`))
    const restored = await payload.findByID({
      collection,
      id: en.id,
      locale: 'fr',
      overrideAccess: true,
    })
    expect(restored.caption).toBe('Latest caption')
    expect(restored.filesize).toBe(fr.filesize)
    const unchanged = await payload.findByID({
      collection,
      id: en.id,
      locale: 'en',
      overrideAccess: true,
    })
    expect(unchanged.filename).toBe(en.filename)
  } finally {
    await payload.delete({ collection, id: en.id, overrideAccess: true })
  }
})

for (const { action, locale, addedLocale, missingLocale } of restoreCases) {
  test(`restores a ${locale}-only snapshot after adding ${addedLocale} and removing ${locale} / ${action}`, async ({
    context,
  }) => {
    const { page } = await initPage({ context, serverURL })
    const slug = 'localized-restore-media'
    const urls = new AdminUrlUtil(serverURL, slug)
    const historical = await payload.create({
      collection: slug,
      locale,
      filePath: secondImage,
      data: { caption: 'Historical' },
      overrideAccess: true,
    })
    try {
      const exact = (locale: 'de' | 'en' | 'fr') =>
        payload.findByID({
          collection: slug,
          id: historical.id,
          locale,
          fallbackLocale: false,
          overrideAccess: true,
        })
      const download = async (url: string) => {
        const result = await page.request.get(new URL(url, serverURL).href)
        expect(result.ok()).toBe(true)
        return result.body()
      }
      const historicalCard = await download(historical.variants!.card!.url!)
      const {
        docs: [version],
      } = await payload.findVersions({
        collection: slug,
        where: { parent: { equals: historical.id } },
        limit: 1,
        sort: '-updatedAt',
        overrideAccess: true,
      })
      await payload.update({
        collection: slug,
        id: historical.id,
        locale: addedLocale,
        filePath: image,
        data: { caption: 'Latest' },
        overrideAccess: true,
      })
      await payload.update({
        collection: slug,
        id: historical.id,
        locale,
        data: { filename: null },
        overrideAccess: true,
      })
      const historyURL = urls.version(historical.id, version!.id)
      await page.goto(`${historyURL}?locale=${missingLocale}`)
      await expect(
        page.getByRole('button', { name: 'Restore this version', exact: true }),
      ).toBeVisible()
      await expect(
        page.getByRole('button', { name: `Restore ${localeNames[missingLocale]} file` }),
      ).toHaveCount(0)
      await page.goto(`${historyURL}?locale=${locale}`)
      const button = page.getByRole('button', {
        name: action === 'file' ? `Restore ${localeNames[locale]} file` : 'Restore this version',
        exact: true,
      })
      await button.click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await expect.poll(async () => (await exact(locale)).filename).toBeFalsy()
      await button.click()
      const responsePromise = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname ===
            `/api/${slug}/versions/${version!.id}${action === 'file' ? '/restore-file' : ''}`,
      )
      await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
      const response = await responsePromise
      expect(response.status()).toBe(200)
      const caption = action === 'file' ? 'Latest' : 'Historical'
      expect(await response.json()).toEqual({
        id: historical.id,
        caption,
        message: expect.any(String),
      })
      await expect(page.locator('#field-caption')).toHaveValue(caption)
      const restored = await exact(locale)
      expect(await download(restored.original!.url!)).toEqual(await readFile(secondImage))
      expect(await download(restored.variants!.card!.url!)).toEqual(historicalCard)
      const otherLocaleDoc = await exact(addedLocale)
      if (action === 'file') {
        expect(await download(otherLocaleDoc.original!.url!)).toEqual(await readFile(image))
        await expect(
          page.getByRole('button', { name: restored.filename!, exact: true }),
        ).toBeVisible()
      } else {
        expect(otherLocaleDoc.filename).toBeFalsy()
      }
      expect((await exact(missingLocale)).filename).toBeFalsy()
    } finally {
      await payload.delete({ collection: slug, id: historical.id, overrideAccess: true })
    }
  })
}

test('identifies read-only upload relationships when the selected locale has no file', async ({
  context,
}) => {
  const { page } = await initPage({ context, serverURL })
  const french = await payload.create({
    collection,
    data: {},
    filePath: image,
    locale: 'fr',
    overrideAccess: true,
  })
  const link = await payload.create({
    collection: 'localized-links',
    data: { readOnlyMedia: french.id, readOnlyGallery: [french.id] },
    overrideAccess: true,
  })
  try {
    const linksURL = new AdminUrlUtil(serverURL, 'localized-links')
    await page.goto(`${linksURL.edit(link.id)}?locale=de`)
    const fields = [
      page.getByRole('group', { name: 'Read Only Media', exact: true }),
      page.getByRole('group', { name: 'Read Only Gallery', exact: true }),
    ]
    for (const field of fields) {
      await expect(field.getByText(`No file (${french.id})`, { exact: true })).toBeVisible()
      await expect(field.getByRole('link')).toHaveCount(0)
      await expect(field.getByRole('button', { name: /^(edit|remove)$/i })).toHaveCount(0)
      await expect(field.locator('img')).toHaveCount(0)
    }
    await changeLocale(page, 'fr')
    for (const field of fields) {
      await expect(field.getByRole('link', { name: french.filename! })).toBeVisible()
      await expect(field.getByRole('button', { name: /^(edit|remove)$/i })).toHaveCount(0)
    }
  } finally {
    await payload.delete({ collection: 'localized-links', id: link.id, overrideAccess: true })
    await payload.delete({ collection, id: french.id, overrideAccess: true })
  }
})

test('copies French to German and keeps each file independent when editing from a relationship drawer', async ({
  context,
}) => {
  const { page } = await initPage({ context, serverURL })
  const en = await payload.create({
    collection,
    data: {},
    locale: 'en',
    filePath: image,
    overrideAccess: true,
  })
  const link = await payload.create({
    collection: 'localized-links',
    data: { media: en.id },
    overrideAccess: true,
  })
  try {
    const fr = await payload.update({
      collection,
      id: en.id,
      data: {},
      filePath: secondImage,
      locale: 'fr',
      overrideAccess: true,
    })
    const linkUrl = new AdminUrlUtil(serverURL, 'localized-links')
    await page.goto(`${linkUrl.edit(link.id)}?locale=de`)
    const relationship = page.locator('#field-media')
    await expect(relationship.getByRole('button', { name: 'Edit' })).toBeVisible()
    await expect(relationship.getByText(fr.filename!, { exact: true })).toHaveCount(0)
    await expect(relationship.locator('img')).toHaveCount(0)

    await page.goto(`${url.edit(en.id)}?locale=fr`)
    await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
    await page.locator('#copy-locale-data__button').click()
    const drawer = page.locator('#copy-locale')
    await drawer.locator('#field-toLocale').click()
    await page.getByRole('option', { name: 'German' }).click()
    await drawer.getByRole('button', { name: 'Copy', exact: true }).click()
    await expect(page).toHaveURL(/locale=de/)
    const de = await payload.findByID({
      collection,
      id: en.id,
      locale: 'de',
      fallbackLocale: false,
      overrideAccess: true,
    })
    expect(de.filename).toBeTruthy()
    expect(de.filename).not.toBe(fr.filename)
    await page.goto(`${linkUrl.edit(link.id)}?locale=fr`)
    await expect(page.locator('.upload-relationship-details__filename a')).toHaveText(fr.filename!)
    await relationship.getByRole('button', { name: 'Edit' }).click()
    const editor = page.locator('.doc-drawer')
    await editor.getByRole('button', { name: 'card', exact: true }).click()
    await expect(editor.locator('.file-preview__info-meta')).toContainText('32 × 32')
    await editor.locator('.file-toolbar__filename-btn').click()
    await page.getByRole('menuitem', { name: 'Replace file' }).click()
    await editor.locator('input[type=file]').setInputFiles(image)
    await editor.locator('#field-filemanager-filename').fill('french-drawer.png')
    await saveDocAndAssert(page, '.doc-drawer button#action-save')
    await editor.locator('.doc-drawer__header-close').click()
    await expect(page.locator('.upload-relationship-details__filename a')).toHaveText(
      'french-drawer.png',
    )
    const retained = await payload.findByID({
      collection,
      id: en.id,
      locale: 'de',
      overrideAccess: true,
    })
    expect(retained.filename).toBe(de.filename)
    await page.goto(`${url.list}?locale=fr`)
    await expect(page.getByRole('img', { name: 'french-drawer.png' })).toHaveAttribute(
      'src',
      /french-drawer/,
    )
  } finally {
    await payload.delete({ collection: 'localized-links', id: link.id, overrideAccess: true })
    await payload.delete({ collection, id: en.id, overrideAccess: true })
  }
})

test('keeps French unpublished when restoring a draft file', async ({ context }) => {
  const { page } = await initPage({ context, serverURL })
  const slug = 'localized-drafts'
  const draftsURL = new AdminUrlUtil(serverURL, slug)
  const en = await payload.create({
    collection: slug,
    data: { _status: 'published' },
    locale: 'en',
    filePath: image,
    overrideAccess: true,
  })
  try {
    const first = await payload.update({
      collection: slug,
      id: en.id,
      data: { _status: 'published' },
      filePath: secondImage,
      locale: 'fr',
      overrideAccess: true,
    })
    const version = (
      await payload.findVersions({
        collection: slug,
        where: { parent: { equals: en.id } },
        limit: 1,
        sort: '-updatedAt',
        overrideAccess: true,
      })
    ).docs[0]!
    const published = await payload.update({
      collection: slug,
      id: en.id,
      data: { _status: 'published' },
      filePath: image,
      locale: 'fr',
      overrideAccess: true,
    })
    await page.goto(`${draftsURL.version(en.id, version.id)}?locale=de`)
    await expect(page.getByRole('button', { name: 'Restore as draft' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Restore German file' })).toHaveCount(0)
    await page.goto(`${draftsURL.version(en.id, version.id)}?locale=fr`)
    await page.getByRole('button', { name: 'Restore French file' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Restore as draft' }).click()
    await expect(page).toHaveURL(new RegExp(`/${en.id}\\?locale=fr`))
    const draft = await payload.findByID({
      collection: slug,
      draft: true,
      id: en.id,
      locale: 'fr',
      overrideAccess: true,
    })
    const live = await payload.findByID({
      collection: slug,
      id: en.id,
      locale: 'fr',
      overrideAccess: true,
    })
    expect(draft.filesize).toBe(first.filesize)
    expect(live.filename).toBe(published.filename)
  } finally {
    await payload.delete({ collection: slug, id: en.id, overrideAccess: true })
  }
})

test('bulk uploads into French and edits its crop and focal point', async ({ context }) => {
  const { page } = await initPage({ context, serverURL })
  await page.goto(`${url.list}?locale=fr`)
  await page.getByRole('button', { name: 'Bulk Upload', exact: true }).click()
  const name = 'french-bulk-image.png'
  await page
    .locator('.dropzone input[type=file]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: await readFile(image) })
  await page.locator('.bulk-upload--actions-bar__saveButtons button').click()
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
  const created = (
    await payload.find({
      collection,
      locale: 'fr',
      where: { filename: { equals: name } },
      overrideAccess: true,
    })
  ).docs[0]!
  try {
    await page.goto(`${url.edit(created.id)}?locale=fr`)
    await page.getByRole('button', { name: 'Edit Image', exact: true }).click()
    await page.getByRole('spinbutton', { name: 'Width' }).fill('200')
    await page.getByRole('spinbutton', { name: 'Height' }).fill('200')
    await page.getByRole('spinbutton', { name: 'Focal Point X' }).fill('25')
    await page.getByRole('spinbutton', { name: 'Focal Point Y' }).fill('75')
    await page.getByRole('button', { name: 'Apply Changes' }).click()
    await saveDocAndAssert(page)
    const crop = await payload.findByID({
      collection,
      id: created.id,
      locale: 'fr',
      overrideAccess: true,
    })
    expect(crop._transforms?.crop).toMatchObject({ height: 200, width: 200 })
    expect([crop.focalX, crop.focalY]).toEqual([25, 75])
    const en = await payload.findByID({
      collection,
      id: created.id,
      fallbackLocale: false,
      locale: 'en',
      overrideAccess: true,
    })
    expect(en.filename).toBeFalsy()
  } finally {
    await payload.delete({ collection, id: created.id, overrideAccess: true })
  }
})

test('keeps a pending French upload in French after switching to German', async ({ context }) => {
  const { page } = await initPage({ context, serverURL })
  const en = await payload.create({
    collection,
    data: {},
    filePath: image,
    locale: 'en',
    overrideAccess: true,
  })
  const resumeUpload = Promise.withResolvers<void>()
  try {
    await page.goto(`${url.edit(en.id)}?locale=fr`)
    await page.locator('.file-manager input[type=file]').setInputFiles(secondImage)
    const isSave = (request: Request) =>
      request.method() === 'PATCH' &&
      new URL(request.url()).pathname === `/api/${collection}/${en.id}`
    await page.route(`**/api/${collection}/${en.id}?**`, async (route) => {
      if (isSave(route.request())) {
        await resumeUpload.promise
      }
      await route.continue()
    })
    const started = page.waitForRequest(isSave)
    await page.locator('#action-save').click()
    const request = await started
    expect(new URL(request.url()).searchParams.get('locale')).toBe('fr')
    await page.getByRole('button', { name: 'Locale: French (fr)' }).click()
    await page.getByRole('menuitemradio', { name: 'German (de)' }).click()
    const saved = page.waitForResponse((response) => isSave(response.request()))
    resumeUpload.resolve()
    expect((await saved).ok()).toBe(true)
    await expect(page).toHaveURL(/locale=de/)
    const fileIn = (locale: 'de' | 'fr') =>
      payload.findByID({
        collection,
        fallbackLocale: false,
        id: en.id,
        locale,
        overrideAccess: true,
      })
    expect((await fileIn('fr')).filename).toContain('test-image')
    expect((await fileIn('de')).filename).toBeFalsy()
  } finally {
    resumeUpload.resolve()
    await payload.delete({ collection, id: en.id, overrideAccess: true })
  }
})
