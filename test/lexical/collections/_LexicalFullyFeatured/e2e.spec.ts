import type { LexicalEditor } from '@payloadcms/richtext-lexical/lexical'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../../../__helpers/shared/sdk/index.js'
import type { Config } from '../../payload-types.js'

import { saveDocAndAssert } from '../../../__helpers/e2e/helpers.js'
import { closeNav } from '../../../__helpers/e2e/toggleNav.js'
import { AdminUrlUtil } from '../../../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../../../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../../../__setup/e2e/ensureCompilationIsDone.js'
import { lexicalFullyFeaturedSlug } from '../../../lexical/slugs.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../../../playwright.config.js'
import { LexicalHelpers } from '../utils.js'

const filename = fileURLToPath(import.meta.url)
const currentFolder = path.dirname(filename)
const dirname = path.resolve(currentFolder, '../../')

let payload: PayloadTestSDK<Config>
let serverURL: string

const { beforeAll, beforeEach, describe } = test

// Unlike the other suites, this one runs in parallel, as they run on the `lexical-fully-featured/create` URL and are "pure" tests
// PLEASE do not reset the database or perform any operations that modify it in this file.
// TODO: Enable parallel mode again when ensureCompilationIsDone is extracted into a playwright hook. Otherwise,
// it runs multiple times in parallel, for each single test, which causes the tests to fail occasionally in CI.
//test.describe.configure({ mode: 'parallel' })

describe('Lexical Fully Featured', () => {
  let lexical: LexicalHelpers
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))

    await ensureCompilationIsDone({ browser, serverURL })
  })
  beforeEach(async ({ page }) => {
    const url = new AdminUrlUtil(serverURL, lexicalFullyFeaturedSlug)
    lexical = new LexicalHelpers(page)
    await page.goto(url.create)
    await expect(lexical.editor.first()).toBeVisible()
    await lexical.editor.first().focus()
  })
  test('prevent extra paragraph when inserting decorator blocks like blocks or upload node', async () => {
    await lexical.slashCommand('myblock')
    await expect(lexical.editor.locator('.LexicalEditorTheme__block')).toBeVisible()
    await lexical.slashCommand('relationship', true, 'Relationship')
    await lexical.drawer.locator('.list-drawer__header').getByText('Create New').click()
    await lexical.save('drawer')
    await expect(lexical.decorator).toHaveCount(2)
    await lexical.slashCommand('upload')
    await lexical.drawer.locator('.list-drawer__header').getByText('Create New').click()
    await lexical.page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await lexical.page.evaluate(() => navigator.clipboard.writeText(''))
    await lexical.drawer.locator('.file-manager__pasteFromClipboard').click()
    await lexical.page
      .locator('#upload-paste-url input[name="url"]')
      .fill(
        'https://raw.githubusercontent.com/payloadcms/website/refs/heads/main/public/images/universal-truth.jpg',
      )
    await lexical.page.locator('#upload-paste-url button', { hasText: 'Add file' }).click()
    await lexical.save('drawer')
    await expect(lexical.decorator).toHaveCount(3)
    const paragraph = lexical.editor.locator('> p')
    await expect(paragraph).toHaveText('')
  })

  test('ensure upload node can be aligned', async ({ page }) => {
    await closeNav(page)
    await lexical.editor.first().focus()

    await lexical.slashCommand('upload')
    await lexical.drawer.locator('.list-drawer__header').getByText('Create New').click()
    await lexical.page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await lexical.page.evaluate(() => navigator.clipboard.writeText(''))
    await lexical.drawer.locator('.file-manager__pasteFromClipboard').click()
    const url =
      'https://raw.githubusercontent.com/payloadcms/website/refs/heads/main/public/images/universal-truth.jpg'
    await lexical.page.locator('#upload-paste-url input[name="url"]').fill(url)
    await lexical.page.locator('#upload-paste-url button', { hasText: 'Add file' }).click()
    await lexical.save('drawer')
    const img = lexical.editor.locator('.LexicalEditorTheme__upload img').first()
    await img.click()
    const imgBoxBeforeCenter = await img.boundingBox()
    await lexical.clickFixedToolbarButton({
      buttonKey: 'alignCenter',
      dropdownKey: 'align',
    })
    expect(imgBoxBeforeCenter).not.toBeNull()
    await expect
      .poll(async () => (await img.boundingBox())?.x)
      .toBeGreaterThan(imgBoxBeforeCenter!.x)
  })

  test('ControlOrMeta+A inside input should select all the text inside the input', async ({
    page,
  }) => {
    await lexical.editor.first().focus()
    await page.keyboard.type('Hello')
    await page.keyboard.press('Enter')
    await lexical.slashCommand('myblock')
    await page.locator('input[name="someText"]').first().focus()
    await page.keyboard.type('World')
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    const paragraph = lexical.editor.locator('> p').first()
    await expect(paragraph).toHaveText('Hello')
    await expect(page.getByText('World')).toHaveCount(0)
  })

  test('text state feature', async ({ page }) => {
    await page.keyboard.type('Hello')
    await page.keyboard.press('ControlOrMeta+A')

    await lexical.clickInlineToolbarButton({
      buttonKey: 'bg-red',
      dropdownKey: 'textState',
    })

    const colored = page.locator('span').filter({ hasText: 'Hello' })
    await expect(colored).toHaveCSS('background-color', 'oklch(0.704 0.191 22.216)')
    await expect(colored).toHaveAttribute('data-background-color', 'bg-red')
    await lexical.clickInlineToolbarButton({
      buttonKey: 'clear-style',
      dropdownKey: 'textState',
    })

    await expect(colored).toBeVisible()
    await expect(colored).not.toHaveCSS('background-color', 'oklch(0.704 0.191 22.216)')
    await expect(colored).not.toHaveAttribute('data-background-color', 'bg-red')
  })

  test('ensure inline toolbar items are updated when selecting word by double-clicking', async ({
    page,
  }) => {
    await page.keyboard.type('Hello')
    await page.getByText('Hello').first().dblclick()

    const { dropdownItems } = await lexical.clickInlineToolbarButton({
      dropdownKey: 'textState',
    })

    const someButton = dropdownItems!.locator(`[data-item-key="bg-red"]`)
    await expect(someButton).toHaveAttribute('aria-disabled', 'false')
  })

  test('ensure fixed toolbar items are updated when selecting word by double-clicking', async ({
    page,
  }) => {
    await page.keyboard.type('Hello')
    await page.getByText('Hello').first().dblclick()

    const { dropdownItems } = await lexical.clickFixedToolbarButton({
      dropdownKey: 'textState',
    })

    const someButton = dropdownItems!.locator(`[data-item-key="bg-red"]`)
    await expect(someButton).toHaveAttribute('aria-disabled', 'false')
  })

  test('fixed toolbar stays on a single row and scrolls horizontally on narrow viewports', async ({
    page,
  }) => {
    const fixedToolbar = page.locator('.fixed-toolbar').first()
    const fixedToolbarScroll = page.locator('.fixed-toolbar__scroll').first()
    await expect(fixedToolbar).toBeVisible()

    const wideHeight = (await fixedToolbar.boundingBox())!.height

    await page.setViewportSize({ height: 667, width: 375 })

    await expect(async () => {
      const box = await fixedToolbar.boundingBox()
      expect(box!.height).toBe(wideHeight)

      const { clientWidth, scrollWidth } = await fixedToolbarScroll.evaluate((el) => ({
        clientWidth: el.clientWidth,
        scrollWidth: el.scrollWidth,
      }))
      expect(scrollWidth).toBeGreaterThan(clientWidth)
    }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
  })

  test('fixed toolbar scrolls horizontally in response to vertical mouse wheel input', async ({
    page,
  }) => {
    await page.setViewportSize({ height: 667, width: 375 })

    const fixedToolbarScroll = page.locator('.fixed-toolbar__scroll').first()
    await expect(fixedToolbarScroll).toBeVisible()

    const box = (await fixedToolbarScroll.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)

    const initialScrollLeft = await fixedToolbarScroll.evaluate((el) => el.scrollLeft)
    await page.mouse.wheel(0, 200)

    await expect(async () => {
      const scrollLeft = await fixedToolbarScroll.evaluate((el) => el.scrollLeft)
      expect(scrollLeft).toBeGreaterThan(initialScrollLeft)
    }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
  })

  test('ensure opening relationship field with appearance: "drawer" inside rich text inline block does not close drawer', async ({
    page,
  }) => {
    // https://github.com/payloadcms/payload/pull/13830

    await lexical.slashCommand('inlineblockwithrelationship')

    await expect(lexical.drawer).toBeVisible()

    await lexical.drawer.locator('.react-select').click()
    // At this point, the drawer would close if the issue is not fixed

    await page.getByText('Seeded text document').click()

    await expect(
      lexical.drawer.locator('.react-select .relationship--single-value__text'),
    ).toHaveText('Seeded text document')

    await lexical.drawer.getByText('Save changes').click()
    await expect(lexical.drawer).toBeHidden()
  })

  test('ensure code block can be created using slash commands', async ({ page }) => {
    await lexical.slashCommand('code')
    const codeBlock = lexical.editor.locator('.LexicalEditorTheme__block-Code')
    await expect(codeBlock).toHaveCount(1)
    await expect(codeBlock).toBeVisible()

    await expect(codeBlock.locator('.monaco-editor')).toBeVisible()

    await expect(
      codeBlock.locator('.payload-richtext-code-block__language-selector-button'),
    ).toHaveAttribute('data-selected-language', 'abap')

    // Does not contain payload types. However, since this is JavaScript and not TypeScript, there should be no errors.
    await codeBlock.locator('.monaco-editor .view-line').first().click()
    await page.keyboard.type("import { APIError } from 'payload'")
    await expect(codeBlock.locator('.monaco-editor .view-overlays .squiggly-error')).toHaveCount(0)
  })

  test('ensure copy and paste works inside a code block and is not hijacked by the editor', async ({
    context,
    page,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])

    await lexical.slashCommand('code')
    const codeBlock = lexical.editor.locator('.LexicalEditorTheme__block-Code')
    await expect(codeBlock.locator('.monaco-editor')).toBeVisible()

    const firstLine = codeBlock.locator('.monaco-editor .view-line').first()
    await firstLine.click()
    await page.keyboard.type('foobar')

    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('ControlOrMeta+C')

    // Wait until Monaco has written the selection to the clipboard.
    // If the copy were hijacked by the parent Lexical editor, the clipboard would be empty.
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('foobar')

    await page.keyboard.press('End')
    await page.keyboard.press('ControlOrMeta+V')

    await expect(firstLine).toHaveText('foobarfoobar')
  })

  test('ensure copy and paste works inside a JSON field block and is not hijacked by the editor', async ({
    context,
    page,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])

    await lexical.slashCommand('jsonblock')
    const jsonBlock = lexical.editor.locator('.LexicalEditorTheme__block-jsonBlock')
    await expect(jsonBlock.locator('.monaco-editor')).toBeVisible()

    const firstLine = jsonBlock.locator('.monaco-editor .view-line').first()
    await firstLine.click()
    await page.keyboard.type('123')

    // Select just the line's text (not the trailing EOL) inside Monaco and copy.
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('ControlOrMeta+C')

    // Wait until Monaco has written the selection to the clipboard. If the copy
    // were hijacked by the parent Lexical editor, the clipboard would be empty.
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('123')

    await page.keyboard.press('End')
    await page.keyboard.press('ControlOrMeta+V')

    await expect(firstLine).toHaveText('123123')
  })

  test('ensure code block can be created using client-side markdown shortcuts', async ({
    page,
  }) => {
    await page.keyboard.type('```typescript ')
    const codeBlock = lexical.editor.locator('.LexicalEditorTheme__block-Code')
    await expect(codeBlock).toHaveCount(1)
    await expect(codeBlock).toBeVisible()

    await expect(codeBlock.locator('.monaco-editor')).toBeVisible()
    await expect(
      codeBlock.locator('.payload-richtext-code-block__language-selector-button'),
    ).toHaveAttribute('data-selected-language', 'typescript')

    // Ensure it does not contain payload types
    await codeBlock.locator('.monaco-editor .view-line').first().click()
    await page.keyboard.type("import { APIError } from 'payload'")
    await expect(codeBlock.locator('.monaco-editor .view-overlays .squiggly-error')).toHaveCount(0)
  })

  test('ensure payload code block can be created using slash commands and it contains payload types', async ({
    page,
  }) => {
    await lexical.slashCommand('payloadcode')
    const codeBlock = lexical.editor.locator('.LexicalEditorTheme__block-PayloadCode')
    await expect(codeBlock).toHaveCount(1)
    await expect(codeBlock).toBeVisible()

    await expect(codeBlock.locator('.monaco-editor')).toBeVisible()
    await expect(
      codeBlock.locator('.payload-richtext-code-block__language-selector-button'),
    ).toHaveAttribute('data-selected-language', 'ts')

    // Ensure it contains payload types
    await codeBlock.locator('.monaco-editor .view-line').first().click()
    await page.keyboard.type("import { APIError } from 'payload'")
    await expect(codeBlock.locator('.monaco-editor .view-overlays .squiggly-error')).toHaveCount(0)

    await page.keyboard.press('Enter')
    await page.keyboard.type("import { DoesNotExist } from 'payload'")
    await expect(codeBlock.locator('.monaco-editor .view-overlays .squiggly-error')).toHaveCount(1)
  })

  test('copy pasting a inline block within range selection should not duplicate the inline block id', async ({
    page,
  }) => {
    await page.keyboard.type('Hello ')
    await lexical.slashCommand('inline')
    await lexical.drawer.locator('input').first().fill('World')
    await lexical.drawer.getByText('Save changes').click()
    await expect(lexical.drawer).toBeHidden()
    const inlineBlock = lexical.editor.locator('.LexicalEditorTheme__inlineBlock')
    await expect(inlineBlock).toHaveCount(1)

    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('ControlOrMeta+C')
    // needed for some reason
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(1000)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ControlOrMeta+V')
    await expect(inlineBlock).toHaveCount(2)
    await inlineBlock.nth(1).click()
    await expect(lexical.drawer).toBeVisible()
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World')
    await lexical.drawer.locator('input').first().fill('World changed')
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World changed')
    await lexical.drawer.getByText('Save changes').click()
    await inlineBlock.nth(0).click()
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World')
    await lexical.drawer.getByLabel('Close').click()
    await expect(lexical.drawer).toBeHidden()
    await inlineBlock.nth(1).click()
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World changed')
  })

  test('copy pasting a inline block within node selection should not duplicate the inline block id', async ({
    page,
  }) => {
    await page.keyboard.type('Hello ')
    await lexical.slashCommand('inline')
    await lexical.drawer.locator('input').first().fill('World')
    await lexical.drawer.getByText('Save changes').click()
    await expect(lexical.drawer).toBeHidden()
    const inlineBlock = lexical.editor.locator('.LexicalEditorTheme__inlineBlock')
    await expect(inlineBlock).toHaveCount(1)
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('ControlOrMeta+C')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ControlOrMeta+V')
    await expect(inlineBlock).toHaveCount(2)
    await inlineBlock.nth(1).click()
    await expect(lexical.drawer).toBeVisible()
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World')
    await lexical.drawer.locator('input').first().fill('World changed')
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World changed')
    await lexical.drawer.getByText('Save changes').click()
    await expect(lexical.drawer).toBeHidden()
    await inlineBlock.nth(0).click()
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World')
    await lexical.drawer.getByLabel('Close').click()
    await expect(lexical.drawer).toBeHidden()
    await inlineBlock.nth(1).click()
    await expect(lexical.drawer.locator('input').first()).toHaveValue('World changed')
  })
  describe('Markdown feature', () => {
    test('pastes plain-text markdown as rich text in one undo step', async ({ page }) => {
      await lexical.pastePlainText({
        text: '# Pasted heading\n\nSome **bold** text\n\n- one\n- two',
      })

      await expect(lexical.editor.locator('h1')).toHaveText('Pasted heading')
      await expect(lexical.editor.locator('strong')).toHaveText('bold')
      await expect(lexical.editor.locator('li')).toHaveCount(2)

      await page.keyboard.press('ControlOrMeta+z')
      await expect(lexical.editor.locator('h1')).toHaveCount(0)
      await expect(lexical.editor.locator('li')).toHaveCount(0)
    })

    test('pastes markdown with Windows line endings', async ({ page }) => {
      await lexical.pastePlainText({
        text: '# Heading\r\n\r\n```typescript\r\nconst a = 1\r\n```',
      })

      await expect(lexical.editor.locator('h1')).toHaveText('Heading')
      await expect(lexical.editor.locator('.LexicalEditorTheme__block')).toHaveCount(1)
      // Rendered text hides a trailing carriage return, so check the editor state itself.
      await expect
        .poll(() =>
          lexical.editor.evaluate((element) =>
            JSON.stringify(
              (element as { __lexicalEditor: LexicalEditor } & HTMLElement).__lexicalEditor
                .getEditorState()
                .toJSON(),
            ),
          ),
        )
        .not.toContain('\\r')

      // The pasted code block is valid, so the document saves.
      await saveDocAndAssert(page)
    })

    test('pastes a markdown table where the selection is', async ({ page }) => {
      await page.keyboard.type('before')
      await lexical.pastePlainText({ text: '| a | b |\n| --- | --- |\n| 1 | 2 |' })

      const cells = lexical.editor.locator('table').locator('th, td')
      await expect(cells).toHaveText(['a', 'b', '1', '2'])
      await expect(lexical.editor.locator('> p').first()).toHaveText('before')

      // As with any pasted block content, the caret ends at the end of what was pasted.
      await page.keyboard.type('after')
      // The table import keeps the spaces around cell text, hence the space before the typed text.
      await expect(cells.last()).toHaveText('2 after')
    })

    test('pastes text without markdown as plain text, keeping the formatting at the cursor', async ({
      page,
    }) => {
      await page.keyboard.press('ControlOrMeta+b')
      await lexical.pastePlainText({ text: 'plain words' })

      await expect(lexical.editor.locator('strong')).toHaveText('plain words')
    })

    test('pastes tab-separated text as plain text, keeping the formatting at the cursor', async ({
      page,
    }) => {
      await page.keyboard.press('ControlOrMeta+b')
      await lexical.pastePlainText({ text: 'Name\tAge\nBob\t30' })

      await expect(lexical.editor.locator('strong', { hasText: 'Name' })).toBeVisible()
      await expect(lexical.editor.locator('strong', { hasText: 'Bob' })).toBeVisible()
    })

    test('pastes markdown literally with the paste as plain text shortcut', async ({ page }) => {
      // Shift alone, as in Shift+Insert, is an ordinary paste.
      await page.keyboard.down('Shift')
      await lexical.pastePlainText({ text: '# converted' })
      await page.keyboard.up('Shift')
      await expect(lexical.editor.locator('h1')).toHaveText('converted')

      await page.keyboard.press('Enter')
      await page.keyboard.down('Shift')
      await page.keyboard.down('ControlOrMeta')
      await lexical.pastePlainText({ text: '# install deps\n__init__.py' })
      await page.keyboard.up('ControlOrMeta')
      await page.keyboard.up('Shift')

      await expect(lexical.editor.locator('h1')).toHaveCount(1)
      await expect(lexical.editor).toContainText('# install deps')
      await expect(lexical.editor).toContainText('__init__.py')
    })

    test('pastes markdown literally into inline code', async ({ page }) => {
      await page.keyboard.type('code')
      await lexical.editor.getByText('code').dblclick()
      await lexical.inlineToolbar.locator('[data-button-key="inlineCode"]').click()
      await expect(lexical.editor.locator('code')).toHaveText('code')

      await lexical.pastePlainText({ text: '**not bold**' })

      await expect(lexical.editor.locator('code')).toHaveText('**not bold**')
      await expect(lexical.editor.locator('strong')).toHaveCount(0)
    })

    test('leaves URL pastes to the link feature', async ({ page }) => {
      await page.keyboard.type('Payload')
      for (let i = 0; i < 'Payload'.length; i++) {
        await page.keyboard.press('Shift+ArrowLeft')
      }
      // The link feature reads Lexical's selection, which follows the DOM selection asynchronously.
      await expect
        .poll(() =>
          lexical.editor.evaluate((element) => {
            const editor = (element as { __lexicalEditor: LexicalEditor } & HTMLElement)
              .__lexicalEditor
            return editor
              .getEditorState()
              .read(() => editor.getEditorState()._selection?.getTextContent())
          }),
        )
        .toBe('Payload')
      await lexical.pastePlainText({ text: 'https://payloadcms.com' })

      const link = lexical.editor.locator('a')
      await expect(link).toHaveText('Payload')
      await expect(link).toHaveAttribute('href', 'https://payloadcms.com')
    })
  })
})

describe('Lexical Fully Featured, admin panel in RTL', () => {
  let lexical: LexicalHelpers
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))

    await ensureCompilationIsDone({ browser, serverURL })
  })
  beforeEach(async ({ page }) => {
    const url = new AdminUrlUtil(serverURL, lexicalFullyFeaturedSlug)
    lexical = new LexicalHelpers(page)
    await page.goto(url.account)
    await page.locator('.payload-settings__language .react-select').click()
    const options = page.locator('.rs__option')
    await options.locator('text=עברית').click()
    await expect(page.getByText('משתמשים').first()).toBeVisible()
    await page.goto(url.create)
    await expect(lexical.editor.first()).toBeVisible()
    await closeNav(page)
    await lexical.editor.first().focus()
  })
  test('slash menu should be positioned correctly in RTL', async ({ page }) => {
    await page.keyboard.type('/')
    const menu = page.locator('#slash-menu .slash-menu-popup')
    await expect(menu).toBeVisible()

    // left edge (0 indents)
    const menuBox = (await menu.boundingBox())!
    const slashBox = (await lexical.paragraph.getByText('/', { exact: true }).boundingBox())!
    await expect(() => {
      expect(menuBox.x).toBeGreaterThan(0)
      expect(menuBox.x).toBeLessThan(slashBox.x)
    }).toPass({ timeout: 100 })
    await page.keyboard.press('Backspace')
    await expect(menu).toBeHidden()

    // A bit separated (3 tabs)
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab')
    }
    await page.keyboard.type('/')
    await expect(menu).toBeVisible()
    const menuBox2 = (await menu.boundingBox())!
    const slashBox2 = (await lexical.paragraph.getByText('/', { exact: true }).boundingBox())!
    await expect(() => {
      expect(menuBox2.x).toBe(menuBox.x)
      // indents should allways be 40px. Please don't change this! https://github.com/payloadcms/payload/pull/13274
      expect(slashBox2.x).toBe(slashBox.x + 40 * 3)
    }).toPass({ timeout: 100 })
    await page.keyboard.press('Backspace')
    await expect(menu).toBeHidden()

    // middle approx (13 tabs)
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab')
    }
    await page.keyboard.type('/')
    await expect(menu).toBeVisible()
    const menuBox3 = (await menu.boundingBox())!
    const slashBox3 = (await lexical.paragraph.getByText('/', { exact: true }).boundingBox())!
    await expect(() => {
      // The right edge of the menu should be approximately the same as the left edge of the slash
      expect(menuBox3.x + menuBox3.width).toBeLessThan(slashBox3.x + 15)
      expect(menuBox3.x + menuBox3.width).toBeGreaterThan(slashBox3.x - 15)
      // indents should allways be 40px. Please don't change this! https://github.com/payloadcms/payload/pull/13274
      expect(slashBox3.x).toBe(slashBox.x + 40 * 13)
    }).toPass({ timeout: 100 })
    await page.keyboard.press('Backspace')
    await expect(menu).toBeHidden()

    // right edge (27 tabs)
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab')
    }
    await page.keyboard.type('/')
    await expect(menu).toBeVisible()
    // indents should allways be 40px. Please don't change this! https://github.com/payloadcms/payload/pull/13274
    await expect
      .poll(() =>
        lexical.paragraph.evaluate((paragraph) => getComputedStyle(paragraph).paddingInlineStart),
      )
      .toBe(`${40 * 27}px`)
  })
})
