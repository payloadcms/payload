import type { Locator, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config, Post, Tag } from './payload-types.js'

import { saveDocAndAssert } from '../__helpers/e2e/helpers.js'
import { openNav } from '../__helpers/e2e/toggleNav.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { categoriesSlug, mediaSlug, postsSlug, tagsSlug } from './config.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

let payload: PayloadTestSDK<Config>
let serverURL: string

test.describe('Tags', () => {
  let page: Page
  let mediaURL: AdminUrlUtil
  let postsURL: AdminUrlUtil
  let tagsURL: AdminUrlUtil

  const createdTagIds: Tag['id'][] = []
  const createdPostIds: Post['id'][] = []

  /** Navigate to the tags list and return the sidebar tree. */
  const openTagsTree = async (): Promise<Locator> => {
    await page.goto(tagsURL.list)
    await openNav(page)
    await page.getByRole('tab', { name: 'Tags' }).click()
    const tree = page.getByRole('tree')
    await expect(tree).toBeVisible()
    return tree
  }

  /** Click a tree node name button (at any depth) to navigate into its children view. */
  const enterParent = async (tree: Locator, parentName: string): Promise<void> => {
    const node = tree.getByRole('treeitem', { name: new RegExp(parentName) })
    await expect(node).toBeVisible()
    const selectButton = node.getByRole('button', { name: parentName, exact: true })
    await expect(async () => {
      await selectButton.click()
      await expect(page).toHaveURL(/_h_tags=/, { timeout: 2000 })
    }).toPass()
  }

  /** Expand a tree node if it is not already expanded. */
  const expandNode = async (tree: Locator, name: string): Promise<void> => {
    const node = tree.getByRole('treeitem', { name: new RegExp(name) })
    await expect(node).toBeVisible()
    if ((await node.getAttribute('aria-expanded')) !== 'true') {
      await node.getByRole('button', { name: 'Open' }).first().click()
    }
    await expect(node).toHaveAttribute('aria-expanded', 'true')
  }

  /** Create a chain of nested tags via the API. Returns the created docs, root-first. */
  const createTagChain = async (names: string[]): Promise<Tag[]> => {
    const created: Tag[] = []
    let parentId: Tag['id'] | undefined

    for (const name of names) {
      const data: Record<string, unknown> = { name }
      if (parentId !== undefined) {
        data[`_h_${tagsSlug}`] = parentId
      }

      const doc = await payload.create({
        collection: tagsSlug,
        data: data as any,
        overrideAccess: true,
      })
      created.push(doc)
      createdTagIds.push(doc.id)
      parentId = doc.id
    }

    return created
  }

  const createChildTag = async (name: string): Promise<Tag> => {
    await page
      .locator('.hierarchy-list__controls')
      .getByRole('button', { name: 'Create New' })
      .first()
      .click()
    await page.getByRole('menuitem', { name: 'Tag', exact: true }).click()

    const drawer = page.locator('.drawer__content')
    await expect(drawer).toBeVisible()
    await drawer.getByLabel('Name*').fill(name)
    await drawer.getByRole('button', { name: 'Save' }).click()
    await expect(drawer).toBeHidden()

    const { docs } = await payload.find({
      collection: tagsSlug,
      overrideAccess: true,
      where: { name: { equals: name } },
    })
    const createdTag = docs[0] as Tag
    createdTagIds.push(createdTag.id)
    return createdTag
  }

  const imagePath = path.resolve(dirname, '../uploads/image.png')

  /** Open the bulk upload drawer from a list view and return its file input. */
  const openBulkUploadDrawer = async ({
    collectionURL,
  }: {
    collectionURL: AdminUrlUtil
  }): Promise<Locator> => {
    await page.goto(collectionURL.list)
    await expect(page.locator('.list-header__title')).toBeVisible()

    const bulkUploadButton = page.locator('.list-header__title-actions button', {
      hasText: 'Bulk Upload',
    })
    const dropzoneInput = page.locator('.dropzone input[type="file"]')

    await expect(async () => {
      await bulkUploadButton.click()
      await expect(dropzoneInput).toBeAttached({ timeout: 1500 })
    }).toPass({ intervals: [500], timeout: 5000 })

    return dropzoneInput
  }

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)

    const { payload: payloadFromInit, serverURL: serverFromInit } =
      await initPayloadE2ENoConfig<Config>({ dirname })

    payload = payloadFromInit
    serverURL = serverFromInit
    mediaURL = new AdminUrlUtil(serverURL, mediaSlug)
    postsURL = new AdminUrlUtil(serverURL, postsSlug)
    tagsURL = new AdminUrlUtil(serverURL, tagsSlug)

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  test.afterAll(async () => {
    for (const id of createdPostIds) {
      await payload.delete({ id, collection: postsSlug, overrideAccess: true })
    }
    // Children first, since deleting a tag also deletes its descendants.
    for (const id of [...createdTagIds].reverse()) {
      await payload.delete({ id, collection: tagsSlug, overrideAccess: true })
    }
  })

  test.afterEach(async () => {
    await page.unrouteAll()
  })

  test.describe('hierarchy relationship field', () => {
    test('should apply, cancel, reopen, and clear Tags field selections', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Hierarchy field E2E' },
        overrideAccess: true,
      })
      createdPostIds.push(post.id)

      await page.goto(postsURL.edit(post.id))

      const tagsField = page.locator('#field-_h_tags')
      const browseButton = page.getByRole('button', { name: 'Select Tags' })
      const modal = page.locator('.hierarchy-modal:visible')

      await expect(tagsField).toBeVisible()
      await browseButton.click()
      await expect(modal).toBeVisible()
      await expect(modal.getByRole('button', { name: 'Close' })).toBeVisible()
      await expect(modal.getByRole('button', { name: 'Confirm' })).toBeVisible()

      await modal.getByRole('button', { name: 'Seasons', exact: true }).click()
      await modal.getByRole('checkbox', { name: 'Spring' }).check()
      await modal.getByRole('button', { name: 'Confirm' }).click()
      await expect(modal).toBeHidden()
      await expect(tagsField.locator('.relationship--multi-value-label__text')).toHaveText([
        'Spring',
      ])
      await saveDocAndAssert(page)
      await page.reload()

      await browseButton.click()
      await expect(modal.getByRole('checkbox', { name: 'Spring' })).toBeChecked()
      await modal.getByRole('checkbox', { name: 'Seasons' }).check()
      await modal.getByRole('button', { name: 'Close' }).click()
      await expect(modal).toBeHidden()
      await expect(tagsField.locator('.relationship--multi-value-label__text')).toHaveText([
        'Spring',
      ])

      await browseButton.click()
      await expect(modal.getByRole('checkbox', { name: 'Spring' })).toBeChecked()
      await modal.getByRole('button', { name: 'Clear' }).click()
      await modal.getByRole('button', { name: 'Confirm' }).click()
      await expect(modal).toBeHidden()
      await expect(tagsField.locator('.relationship--multi-value-label__text')).toHaveCount(0)
    })

    test('should show ancestor paths when searching Tags field options', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Hierarchy option label E2E' },
        overrideAccess: true,
      })
      createdPostIds.push(post.id)

      await page.goto(postsURL.edit(post.id))

      const tagsField = page.locator('#field-_h_tags')
      await tagsField.locator('.rs__input').click()
      await tagsField.locator('.rs__input').fill('Spring')

      await expect(page.locator('.rs__option')).toContainText('Seasons / Spring')
    })

    test('should find an existing tag with different casing beyond the first page', async () => {
      const name = `Editorial ${Date.now()}`
      for (let i = 0; i < 11; i++) {
        await createTagChain([`${name} partial ${i}`])
      }
      await createTagChain([name])
      await page.goto(postsURL.create)

      const input = page.locator('#field-_h_tags').getByRole('combobox')
      await input.fill(name.toLowerCase())
      await expect(page.getByRole('option', { name, exact: true })).toBeVisible()
      await expect(
        page.getByRole('option', { name: `Create new “${name.toLowerCase()}”` }),
      ).toHaveCount(0)
    })

    test('should preserve the typed tag name when returning to the input', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Tag search focus' },
        overrideAccess: true,
      })
      createdPostIds.push(post.id)
      await page.goto(postsURL.edit(post.id))

      const input = page.locator('#field-_h_tags').getByRole('combobox', { name: 'Tags' })
      const name = `New tag ${Date.now()}`
      const createOption = page.getByRole('option', { name: `Create new “${name}”` })

      await input.fill(name)
      await expect(createOption).toBeVisible()
      await page.getByRole('textbox', { name: /Title/ }).click()
      await expect(createOption).toBeHidden()
      await input.click()
      await expect(input).toHaveValue(name)
      await expect(createOption).toBeVisible()
    })

    test('should allow selecting tags in the bulk upload drawer', async () => {
      const dropzoneInput = await openBulkUploadDrawer({ collectionURL: mediaURL })

      await dropzoneInput.setInputFiles(imagePath)

      const tagsButton = page
        .locator('.bulk-upload--file-manager')
        .getByRole('button', { name: 'Select Tags' })

      await expect(tagsButton).toBeVisible()
      await expect(tagsButton).toBeEnabled()
    })

    test('should keep the category drawer open through autosave until published', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Autosaving category' },
        overrideAccess: true,
      })
      createdPostIds.push(post.id)
      await page.goto(postsURL.edit(post.id))
      const name = `Category ${Date.now()}`
      const field = page.locator('#field-_h_categories')
      const input = field.getByRole('combobox')
      try {
        await input.fill(name)
        await page.getByRole('option', { name: `Create new “${name}”` }).click()
        const drawer = page.locator('dialog.doc-drawer')
        const autosave = page.waitForResponse((response) => {
          const url = new URL(response.url())
          return (
            url.pathname.includes('/api/categories/') &&
            url.searchParams.get('autosave') === 'true' &&
            response.ok()
          )
        })
        await drawer.getByLabel('Description').fill('Saved in the background')
        await autosave
        await expect(drawer).toBeVisible()
        await expect(field.locator('.rs__single-value')).toHaveCount(0)
        await drawer
          .getByRole('button', { name: /^Publish/ })
          .first()
          .click()
        await expect(drawer).toBeHidden()
        await expect(field).toContainText(name)
      } finally {
        await payload.delete({
          collection: categoriesSlug,
          where: { name: { equals: name } },
          overrideAccess: true,
        })
      }
    })

    test('should create and select a tag from the field using the keyboard', async () => {
      const [existingTag] = await createTagChain([`Existing tag ${Date.now()}`])
      const post = await payload.create({
        collection: postsSlug,
        data: { _h_tags: [existingTag.id], title: 'Inline tag creation' },
        overrideAccess: true,
      })
      createdPostIds.push(post.id)
      await page.goto(postsURL.edit(post.id))

      const tagsField = page.locator('#field-_h_tags')
      const input = tagsField.getByRole('combobox', { name: 'Tags' })
      const name = `Inline tag ${Date.now()}`
      const createOption = page.getByRole('option', { name: `Create new “${name}”` })
      const drawer = page.locator('dialog.doc-drawer')
      const chips = tagsField.locator('.relationship--multi-value-label__text')

      const openCreateDrawer = async () => {
        await input.press('ArrowDown')
        await expect(createOption).toBeVisible()
        await input.press('ArrowDown')
        await input.press('Enter')
        await expect(drawer.getByLabel('Name*')).toHaveValue(name)
      }

      await input.fill(name)
      await openCreateDrawer()
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
      await expect(input).toBeFocused()
      await expect(input).toHaveValue(name)
      await expect(chips).toHaveText([existingTag.name])

      await openCreateDrawer()
      await drawer.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(drawer).toBeHidden()
      const { docs } = await payload.find({
        collection: tagsSlug,
        overrideAccess: true,
        where: { name: { equals: name } },
      })
      createdTagIds.push(...docs.map((doc) => doc.id))

      expect(docs).toHaveLength(1)
      await expect(input).toBeFocused()
      await expect(input).toHaveValue('')
      await expect(chips).toHaveText([existingTag.name, name])
      await saveDocAndAssert(page)
      await page.reload()
      await expect(chips).toHaveText([existingTag.name, name])
    })
  })

  test.describe('sidebar tree refresh', () => {
    test('should show a deeply nested newly created tag in the sidebar without navigating away', async () => {
      const suffix = Date.now()
      const rootName = `AAA Deep Root ${suffix}`
      const level1 = `AAA Deep L1 ${suffix}`
      const level2 = `AAA Deep L2 ${suffix}`
      const level3 = `AAA Deep L3 ${suffix}`
      const childName = `AAA Deep Child ${suffix}`

      await createTagChain([rootName, level1, level2, level3])

      // Simulate the debounce race deterministically: prevent the expanded-node
      // preference from ever being persisted. This mirrors creating the child before
      // the 500ms preference-save debounce fires — so the RSC reload's getInitialTreeData
      // reads a stale preference that omits the deep parent, and its children (including
      // the new child) are never fetched into the refreshed tree.
      await page.route('**/api/payload-preferences/hierarchy-tree-tags', async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({ body: '{}', contentType: 'application/json', status: 200 })
          return
        }
        await route.continue()
      })

      const tree = await openTagsTree()
      await expandNode(tree, rootName)
      await expandNode(tree, level1)
      await expandNode(tree, level2)
      await expandNode(tree, level3)

      await enterParent(tree, level3)

      await createChildTag(childName)

      await expect(tree.getByText(childName)).toBeVisible()
    })
  })
})
