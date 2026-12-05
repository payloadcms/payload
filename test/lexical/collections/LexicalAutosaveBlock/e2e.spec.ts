import { buildEditorState } from '@payloadcms/richtext-lexical'
import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'
import type { Config } from '../../payload-types.js'

import { ensureCompilationIsDone } from '../../../__helpers/e2e/helpers.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { TEST_TIMEOUT_LONG } from '../../../playwright.config.js'
import { lexicalAutosaveBlockSlug, uploads2Slug } from '../../slugs.js'
import { LexicalHelpers } from '../utils.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

let payload: PayloadTestSDK<Config>
let serverURL: string

const { afterEach, beforeAll, beforeEach, describe } = test

// Repro: when the parent collection has autosave enabled, every autosave
// re-renders the outer richText, which unmounts/remounts the block decorator
// containing the nested richText. The nested editor loses focus and any
// characters typed after the autosave fires are dropped on the floor.
describe('Lexical: nested richText loses focus on parent autosave', () => {
  let lexical: LexicalHelpers

  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    process.env.SEED_IN_CONFIG_ONINIT = 'false'
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))

    const page = await browser.newPage()
    await ensureCompilationIsDone({ page, serverURL })
    await page.close()
  })

  beforeEach(async ({ page }) => {
    const url = new AdminUrlUtil(serverURL, lexicalAutosaveBlockSlug)
    lexical = new LexicalHelpers(page)
    await page.goto(url.create)
    await lexical.editor.first().focus()
  })

  test('typing in a nested richText keeps focus and retains characters across autosaves', async ({
    page,
  }) => {
    await lexical.slashCommand('blockwithrichtext', true, 'Block With Rich Text')

    await expect(lexical.editor).toHaveCount(2)

    const nestedEditor = lexical.editor.nth(1)
    await nestedEditor.click()

    // Per-key delay > autosave interval (100ms) so autosave is guaranteed to
    // fire between keystrokes. That is the timing that triggers the bug.
    const typed = 'abcdefghij'
    await page.keyboard.type(typed, { delay: 300 })

    // Allow any in-flight autosave to settle so the focus state has converged.
    await page.waitForTimeout(500)

    await expect(nestedEditor).toHaveText(typed)

    const isNestedFocused = await page.evaluate(() => {
      const editors = document.querySelectorAll('[data-lexical-editor="true"]')
      return document.activeElement === editors[1]
    })
    expect(isNestedFocused).toBe(true)
  })
})

describe('Lexical: upload inside an array inside a block', () => {
  let docID: number | string
  let uploadID: number | string

  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    process.env.SEED_IN_CONFIG_ONINIT = 'false'
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))

    const page = await browser.newPage()
    await ensureCompilationIsDone({ page, serverURL })
    await page.close()
  })

  beforeEach(async () => {
    const upload = await payload.create({
      collection: uploads2Slug,
      data: {
        caption: buildEditorState({ text: 'Upload caption' }),
      },
      filePath: path.resolve(dirname, './uploads/payload.png'),
    })
    uploadID = upload.id

    const doc = await payload.create({
      collection: lexicalAutosaveBlockSlug,
      data: {},
    })
    docID = doc.id
  })

  afterEach(async () => {
    await payload.delete({ id: docID, collection: lexicalAutosaveBlockSlug })
    await payload.delete({ id: uploadID, collection: uploads2Slug })
  })

  test('should keep array rows when selecting an existing upload', async ({ page }) => {
    const url = new AdminUrlUtil(serverURL, lexicalAutosaveBlockSlug)
    const lexical = new LexicalHelpers(page)

    await page.goto(url.edit(docID))
    await lexical.editor.first().focus()
    await lexical.slashCommand('blockwithuploadarray', true, 'Block With Upload Array')

    const block = page.locator('.LexicalEditorTheme__block').first()
    const rows = block.locator('.array-field__row')

    await block.getByRole('button', { name: 'Add Item' }).click()
    await expect(rows).toHaveCount(1)

    await rows.first().getByRole('button', { name: 'Choose from existing' }).click()

    const listDrawer = page.locator('dialog[id^=list-drawer_1_]').first()
    const uploadInDrawer = listDrawer.getByText(/payload(?:-\d+)?\.png/).first()

    await expect(uploadInDrawer).toBeVisible()
    await expect(rows).toHaveCount(1)

    await uploadInDrawer.click()
    await expect(listDrawer).toBeHidden()

    await expect(rows).toHaveCount(1)
    await expect(rows.first().locator('.upload-relationship-details__filename')).toHaveText(
      /payload(?:-\d+)?\.png/,
    )

    await block.getByRole('button', { name: 'Add Item' }).click()
    await expect(rows).toHaveCount(2)
  })
})

describe('Lexical: upload fields inside a block', () => {
  let docID: number | string
  let uploads: { filename: string; id: number | string }[]

  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    process.env.SEED_IN_CONFIG_ONINIT = 'false'
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))

    const page = await browser.newPage()
    await ensureCompilationIsDone({ page, serverURL })
    await page.close()
  })

  beforeEach(async () => {
    uploads = []
    for (const text of ['First caption', 'Second caption']) {
      const upload = await payload.create({
        collection: uploads2Slug,
        data: {
          caption: buildEditorState({ text }),
        },
        filePath: path.resolve(dirname, './uploads/payload.png'),
      })
      uploads.push({ id: upload.id, filename: upload.filename as string })
    }

    const doc = await payload.create({
      collection: lexicalAutosaveBlockSlug,
      data: {},
    })
    docID = doc.id
  })

  afterEach(async () => {
    await payload.delete({ id: docID, collection: lexicalAutosaveBlockSlug })
    for (const upload of uploads) {
      await payload.delete({ id: upload.id, collection: uploads2Slug })
    }
  })

  test('should keep upload values when choosing existing uploads', async ({ page }) => {
    const [first, second] = uploads.map((upload) => upload.filename)
    const url = new AdminUrlUtil(serverURL, lexicalAutosaveBlockSlug)
    const lexical = new LexicalHelpers(page)

    await page.goto(url.edit(docID))
    await lexical.editor.first().focus()
    await lexical.slashCommand('blockwithuploads', true, 'Block With Upload')

    const block = page.locator('.LexicalEditorTheme__block').first()
    const listDrawer = page.locator('dialog[id^=list-drawer_1_]').first()
    const filenames = (fieldName: string) =>
      block.locator(`#field-${fieldName} .upload-relationship-details__filename`)

    const chooseExisting = async (fieldName: string, filename: string) => {
      await block.locator(`#field-${fieldName} .upload__listToggler`).click()
      await expect(listDrawer).toBeVisible()
      await listDrawer.locator('button').getByText(filename, { exact: true }).click()
      await expect(listDrawer).toBeHidden()
    }

    await block.locator('#field-photos .upload__listToggler').click()
    await expect(listDrawer).toBeVisible()
    for (const filename of [first, second]) {
      await listDrawer
        .locator('tbody tr')
        .filter({ has: page.locator('td.cell-filename').getByText(filename, { exact: true }) })
        .locator('input[type=checkbox]')
        .check()
    }
    await listDrawer.getByRole('button', { name: 'Select 2' }).click()
    await expect(listDrawer).toBeHidden()
    await expect(filenames('photos')).toHaveText([first, second])

    await block
      .locator('#field-photos .upload-relationship-details', { hasText: first })
      .locator('.upload-relationship-details__remove')
      .click()
    await expect(filenames('photos')).toHaveText([second])

    await chooseExisting('photos', first)
    await expect(filenames('photos')).toHaveText([second, first])

    await chooseExisting('firstPhoto', first)
    await chooseExisting('secondPhoto', second)

    await expect(filenames('firstPhoto')).toHaveText(first)
    await expect(filenames('secondPhoto')).toHaveText(second)
    await expect(filenames('photos')).toHaveText([second, first])
  })
})
