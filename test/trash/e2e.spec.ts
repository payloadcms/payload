import { expect, test } from '@playwright/test'
import * as path from 'path'
import { mapAsync, type RequiredDataFromCollectionSlug } from 'payload'
import { wait } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config, Post } from './payload-types.js'

import { addListFilter } from '../__helpers/e2e/filters/index.js'
import { changeLocale, closeAllToasts } from '../__helpers/e2e/helpers.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { reInitializeDB } from '../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { pagesSlug } from './collections/Pages/index.js'
import { postsSlug } from './collections/Posts/index.js'
import { usersSlug } from './collections/Users/index.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const { beforeAll, beforeEach, describe } = test

let postsUrl: AdminUrlUtil
let pagesUrl: AdminUrlUtil
let payload: PayloadTestSDK<Config>
let serverURL: string
let usersUrl: AdminUrlUtil

let pagesDocOneID: number | string
let postsDocOneID: number | string
let postsDocTwoID: number | string
let devUserID: number | string

describe('Trash', () => {
  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
    postsUrl = new AdminUrlUtil(serverURL, postsSlug)
    pagesUrl = new AdminUrlUtil(serverURL, pagesSlug)
    usersUrl = new AdminUrlUtil(serverURL, usersSlug)
  })

  beforeEach(async ({ context, page }) => {
    await reInitializeDB({
      serverURL,
    })
    pagesDocOneID = (
      await payload.find({
        collection: 'pages',
        depth: 0,
        limit: 1,
        pagination: false,
        overrideAccess: true,
      })
    ).docs[0]!.id
    postsDocOneID = (
      await payload.create({
        collection: 'posts',
        data: {
          _status: 'published',
          title: 'Post 1',
        },
        overrideAccess: true,
      })
    ).id
    postsDocTwoID = (
      await payload.create({
        collection: 'posts',
        data: {
          _status: 'published',
          title: 'Post 2',
        },
        overrideAccess: true,
      })
    ).id
    await initPage({ page, serverURL })
    //await throttleTest({ page, context, delay: 'Slow 4G' })
  })

  describe('Collection view', () => {
    describe('List view', () => {
      test('should not show trash tab in the list view of a colleciton without trash enabled', async ({
        page,
      }) => {
        await page.goto(pagesUrl.list)

        await expect(page.locator('#trash-view-pill')).toBeHidden()
      })

      test('should show trash tab in the list view of a colleciton with trash enabled', async ({
        page,
      }) => {
        await page.goto(postsUrl.list)

        await expect(page.locator('#trash-view-pill')).toBeVisible()
      })

      test('should show all posts tab in list view of a collection with trash enabled', async ({
        page,
      }) => {
        await page.goto(postsUrl.list)

        await expect(page.locator('#all-posts')).toBeVisible()
      })

      test('Should not show checkbox to delete permanently bulk delete modal in trash disabled collection', async ({
        page,
      }) => {
        await page.goto(pagesUrl.list)

        await page.locator('.row-1 .cell-_select input').check()

        await page.locator('.list-selection__button[aria-label="Delete"]').click()
        await expect(page.locator('#delete-forever')).toBeHidden()
      })

      test('Bulk delete confirmation should follow the permanent delete checkbox', async ({
        page,
      }) => {
        await page.goto(postsUrl.list)

        await page.locator('.row-1 .cell-_select input').check()

        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        const confirmation = page.locator('#confirm-delete-many-docs')
        const deletePermanently = page.locator('#delete-forever')
        const trashMessage = 'You are about to move 1 Post to the trash'

        await expect(confirmation).toHaveAccessibleDescription(trashMessage)
        await deletePermanently.check()
        await expect(confirmation).toHaveAccessibleDescription('You are about to delete 1 Post')
        await deletePermanently.uncheck()
        await expect(confirmation).toHaveAccessibleDescription(trashMessage)
      })

      test('Bulk delete toast message should properly correspond to trash / perma delete', async ({
        page,
      }) => {
        await page.goto(postsUrl.list)

        await page.locator('.row-1 .cell-_select input').check()

        await page.locator('.list-selection__button[aria-label="Delete"]').click()
        // Check the checkbox to delete permanently
        await page.locator('#delete-forever').check()

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Permanently deleted 1 Post successfully.',
        )

        await page.reload()

        await page.locator('.row-1 .cell-_select input').check()

        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
      })
    })

    describe('Edit view', () => {
      test('Should not show checkbox to delete permanently doc controls delete modal in trash disabled collection', async ({
        page,
      }) => {
        await page.goto(pagesUrl.edit(pagesDocOneID))

        const threeDotMenu = page.locator('.doc-controls__popup')
        await expect(threeDotMenu).toBeVisible()
        await threeDotMenu.click()

        await page.locator('.popup__content #action-delete').click()
        await expect(page.locator('#delete-forever')).toBeHidden()
      })

      test('Document delete confirmation should follow the permanent delete checkbox', async ({
        page,
      }) => {
        await page.goto(postsUrl.edit(postsDocOneID))

        const threeDotMenu = page.locator('.doc-controls__popup')
        await expect(threeDotMenu).toBeVisible()
        await threeDotMenu.click()

        await page.locator('.popup__content #action-delete').click()

        const confirmation = page.getByRole('alertdialog')
        const deletePermanently = page.locator('#delete-forever')
        const trashMessage = 'You are about to move the Post Post 1 to the trash. Are you sure?'

        await expect(confirmation).toHaveAccessibleDescription(trashMessage)
        await deletePermanently.check()
        await expect(confirmation).toHaveAccessibleDescription(
          'You are about to delete the Post Post 1. Are you sure?',
        )
        await deletePermanently.uncheck()
        await expect(confirmation).toHaveAccessibleDescription(trashMessage)
      })

      test('Doc view delete toast message should properly correspond to trash / perma delete', async ({
        page,
      }) => {
        await page.goto(postsUrl.edit(postsDocOneID))

        const threeDotMenuOne = page.locator('.doc-controls__popup')
        await expect(threeDotMenuOne).toBeVisible()
        await threeDotMenuOne.click()

        await page.locator('.popup__content #action-delete').click()

        // Check the checkbox to delete permanently
        await page.locator('#delete-forever').check()

        await page.locator('.delete-document [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Post "Post 1" successfully deleted.',
        )

        await page.goto(postsUrl.edit(postsDocTwoID))

        const threeDotMenuTwo = page.locator('.doc-controls__popup')
        await expect(threeDotMenuTwo).toBeVisible()
        await threeDotMenuTwo.click()

        await page.locator('.popup__content #action-delete').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('.delete-document [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Post "Post 2" moved to trash.',
        )
      })
    })
  })

  describe('Trash view', () => {
    describe('List view', () => {
      test('Should show `Empty trash` button', async ({ page }) => {
        await page.goto(postsUrl.trash)

        await expect(page.locator('#empty-trash-button')).toBeVisible()
      })

      test('Should disable Empty trash button when there are no trashed docs', async ({ page }) => {
        await page.goto(postsUrl.trash)

        await expect(page.locator('#empty-trash-button')).toBeDisabled()
      })

      test('Should successfully trash a doc from the list view and show it in the trash view', async ({
        page,
      }) => {
        await page.goto(postsUrl.list)
        const post1Row = page.locator('.table tr:has-text("Post 1")')
        await post1Row.locator('.cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
        // Navigate to the trash view
        await page.locator('#trash-view-pill').click()
        await expect(page.locator('.row-1 .cell-title')).toHaveText('Post 1')
      })

      test('Should show `trash` breadcrumb', async ({ page }) => {
        await page.goto(postsUrl.trash)

        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Trash',
        )
      })

      test('Should show `restore` and `delete` buttons', async ({ page }) => {
        const trashedDoc = await createTrashedPostDoc({
          title: 'Trashed Post',
        })

        await page.goto(postsUrl.list)

        await page.locator('#trash-view-pill').click()

        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Trash',
        )

        const selectAll = page.locator('input#select-all')

        // Ensure checkbox is visible and attached
        await expect(selectAll).toBeAttached()
        await expect(selectAll).toBeVisible()
        await expect(selectAll).toBeEnabled()

        // Wait until the row actually exists to be selectable
        await expect(page.locator('.row-1')).toBeVisible()

        // eslint-disable-next-line playwright/no-force-option
        await selectAll.check({ force: true })

        await expect(page.locator('.list-selection__button[aria-label="Restore"]')).toBeVisible()
        await expect(page.locator('.list-selection__button[aria-label="Delete"]')).toBeVisible()

        await payload.delete({
          id: trashedDoc.id,
          collection: postsSlug,
          trash: true,
          overrideAccess: true,
        })
      })

      test('Should successfully perma delete all trashed docs with empty trash button', async ({
        page,
      }) => {
        await mapAsync([...Array(3)], async () => {
          await createTrashedPostDoc({
            title: 'Ready for delete',
          })
        })

        await page.goto(postsUrl.trash)
        // Wait until hydration is complete
        await wait(1000)

        await page.locator('#empty-trash-button').click()

        await expect(page.locator('#confirm-empty-trash')).toBeVisible()
        await expect(page.locator('#confirm-empty-trash .dialog__body')).toContainText(
          'You are about to permanently delete 3 Posts from the trash. Are you sure?',
        )

        await page.locator('#confirm-empty-trash [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Permanently deleted 3 Posts successfully.',
        )
      })

      test('Should successfully restore all trashed docs with restore button as draft by default', async ({
        page,
      }) => {
        await mapAsync([...Array(2)], async () => {
          await createTrashedPostDoc({
            title: 'Ready for restore',
          })
        })

        await page.goto(postsUrl.trash)

        await expect(page.locator('.cell-title', { hasText: 'Ready for restore' })).toHaveCount(2)

        await page.locator('input#select-all').check()

        await page.locator('.list-selection__button[aria-label="Restore"]').click()

        await expect(page.locator('#confirm-restore-many-docs')).toBeVisible()

        await expect(page.locator('#confirm-restore-many-docs .dialog__body')).toContainText(
          'You are about to restore 2 Posts as draft',
        )

        await page.locator('#confirm-restore-many-docs [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Restored 2 Posts successfully.',
        )
        // Verify that the posts are no longer in the trash view
        await expect(page.locator('.cell-title', { hasText: 'Ready for restore' })).toHaveCount(0)

        // Navigate back to the list view
        await page.goto(postsUrl.list)

        // Verify that the posts have been restored and exist in the list view
        await expect(page.locator('.row-1 .cell-title')).toHaveText('Ready for restore')
        await expect(page.locator('.row-2 .cell-title')).toHaveText('Ready for restore')

        // Check that restored docs have `_status = "draft"`
        await expect
          .poll(async () => {
            const { docs } = await payload.find({
              collection: postsSlug,
              where: {
                title: { equals: 'Ready for restore' },
              },
              overrideAccess: true,
            })
            return docs.length
          })
          .toBe(2)

        await expect
          .poll(async () => {
            const { docs } = await payload.find({
              collection: postsSlug,
              where: {
                title: { equals: 'Ready for restore' },
              },
              overrideAccess: true,
            })
            return docs.every((doc) => doc._status === 'draft')
          })
          .toBe(true)

        await payload.delete({
          collection: postsSlug,
          where: {
            title: {
              equals: 'Ready for restore',
            },
          },
          overrideAccess: true,
        })
      })

      test('Should successfully restore all trashed docs with restore button as published', async ({
        page,
      }) => {
        await mapAsync([...Array(2)], async () => {
          await createTrashedPostDoc({
            title: 'Ready for restore',
          })
        })

        await page.goto(postsUrl.trash)

        await expect(page.locator('.cell-title', { hasText: 'Ready for restore' })).toHaveCount(2)

        await page.locator('input#select-all').check()

        await page.locator('.list-selection__button[aria-label="Restore"]').click()

        await expect(page.locator('#confirm-restore-many-docs')).toBeVisible()

        await expect(page.locator('#confirm-restore-many-docs .dialog__body')).toContainText(
          'You are about to restore 2 Posts as draft',
        )

        await page.locator('#restore-as-published-many').check()

        await page.locator('#confirm-restore-many-docs [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Restored 2 Posts successfully.',
        )
        // Verify that the posts are no longer in the trash view
        await expect(page.locator('.cell-title', { hasText: 'Ready for restore' })).toHaveCount(0)

        // Navigate back to the list view
        await page.goto(postsUrl.list)

        // Verify that the posts have been restored and exist in the list view
        await expect(page.locator('.row-1 .cell-title')).toHaveText('Ready for restore')
        await expect(page.locator('.row-2 .cell-title')).toHaveText('Ready for restore')

        // Check that restored docs have `_status = "draft"`
        await expect
          .poll(async () => {
            const { docs } = await payload.find({
              collection: postsSlug,
              where: {
                title: { equals: 'Ready for restore' },
              },
              overrideAccess: true,
            })
            return docs.length
          })
          .toBe(2)

        await expect
          .poll(async () => {
            const { docs } = await payload.find({
              collection: postsSlug,
              where: {
                title: { equals: 'Ready for restore' },
              },
              overrideAccess: true,
            })
            return docs.every((doc) => doc._status === 'published')
          })
          .toBe(true)

        await payload.delete({
          collection: postsSlug,
          where: {
            title: {
              equals: 'Ready for restore',
            },
          },
          overrideAccess: true,
        })
      })

      test('Should successfully delete permanently all selected trashed docs with delete button', async ({
        page,
      }) => {
        await mapAsync([...Array(2)], async () => {
          await createTrashedPostDoc({
            title: 'Ready for delete from delete button',
          })
        })

        await page.goto(postsUrl.trash)

        await expect(
          page.locator('.cell-title', { hasText: 'Ready for delete from delete button' }),
        ).toHaveCount(2)

        await page.locator('input#select-all').check()

        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        await expect(page.locator('#confirm-delete-many-docs')).toBeVisible()

        await expect(page.locator('#confirm-delete-many-docs .dialog__body')).toContainText(
          'You are about to permanently delete 2 Posts from the trash. Are you sure?',
        )

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Permanently deleted 2 Posts successfully.',
        )

        // Verify that the posts are no longer in the trash view
        await expect(
          page.locator('.cell-title', { hasText: 'Ready for delete from delete button' }),
        ).toHaveCount(0)

        // Verify that the posts have been permanently deleted
        await expect
          .poll(async () => {
            const deletedPosts = await payload.find({
              collection: postsSlug,
              trash: true,
              where: {
                and: [
                  {
                    deletedAt: {
                      exists: true,
                    },
                  },
                  {
                    title: {
                      equals: 'Ready for delete from delete button',
                    },
                  },
                ],
              },
              overrideAccess: true,
            })
            return deletedPosts.docs.length
          })
          .toBe(0)
      })

      test('Should properly filter trashed docs through where query builder', async ({ page }) => {
        const createdDocs: Post[] = []

        // Create 2 "Test Post" docs
        await mapAsync([...Array(2)], async (item, index) => {
          const doc = await createTrashedPostDoc({
            title: `Test Post ${index + 1}`,
          })
          createdDocs.push(doc)
        })

        // Create 2 "Some Post" docs
        await mapAsync([...Array(2)], async (item, index) => {
          const doc = await createTrashedPostDoc({
            title: `Some Post ${index + 1}`,
          })
          createdDocs.push(doc)
        })

        await page.goto(postsUrl.trash)

        await addListFilter({
          fieldLabel: 'Title',
          operatorLabel: 'is like',
          page,
          value: 'Test',
        })

        await expect(page.locator('.cell-title', { hasText: 'Test Post' })).toHaveCount(2)
        await expect(page.locator('.cell-title', { hasText: 'Some Post' })).toHaveCount(0)

        // Cleanup: permanently delete the created docs
        await mapAsync(createdDocs, async (doc) => {
          await payload.delete({
            id: doc.id,
            collection: postsSlug,
            trash: true, // Force permanent delete
            overrideAccess: true,
          })
        })
      })
    })

    describe('Edit view', () => {
      let trashedPostDocOne: Post

      beforeEach(async () => {
        trashedPostDocOne = await createTrashedPostDoc({
          title: 'Trashed Post',
        })
      })

      test('Should show `trash` and doc name in breadcrumbs', async ({ page }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        await expect(page.locator('.step-nav.app-header__step-nav a').nth(2)).toContainText('Trash')
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Trashed Post',
        )
      })

      test('should show trash banner in the edit view', async ({ page }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        await expect(page.locator('.trash-banner')).toBeVisible()
      })

      test('Should navigate back to the trash view using the `trash` breadcrumb', async ({
        page,
      }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        await page.locator('.step-nav.app-header__step-nav a').nth(2).click()

        await expect(page).toHaveURL(/\/admin\/collections\/posts\/trash/)
      })

      test('Should collapse breadcrumbs into a popup menu when they do not fit the available width', async ({
        page,
      }) => {
        // 320px (not 400px) puts the breadcrumbs unambiguously past the available
        // width. At 400px the expanded breadcrumbs measure within ~1px of the
        // available space, making the collapse decision a coin-flip in slower CI
        // environments (e.g. tanstack-start).
        await page.setViewportSize({ width: 320, height: 800 })
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const collapsedToggle = page.locator('.step-nav__collapsed-toggle')
        await expect(collapsedToggle).toBeVisible()
        await expect(collapsedToggle).toHaveAccessibleName('More options')

        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__first')).toBeVisible()
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Trashed Post',
        )

        await collapsedToggle.click()

        const collapsedList = page.locator('.step-nav__collapsed-list')
        const trashItem = collapsedList.locator('.popup-button-list__button', {
          hasText: 'Trash',
        })
        await expect(trashItem).toBeVisible()

        await trashItem.click()

        await expect(page).toHaveURL(/\/admin\/collections\/posts\/trash/)
      })

      test('Should collapse breadcrumbs once web fonts finish loading, without a viewport resize', async ({
        page,
      }) => {
        // Simulate a web font swap widening the breadcrumb text after the initial paint, by
        // controlling exactly when document.fonts.ready resolves and inflating the hidden
        // measurer's width at a moment of our choosing, independent of that resolution.
        await page.addInitScript(() => {
          const fontsReady = new Promise<void>((resolve) => {
            // @ts-expect-error - test-only global
            window.resolveFontsReady = resolve
          })
          Object.defineProperty(document.fonts, 'ready', {
            configurable: true,
            get: () => fontsReady,
          })
        })

        await page.setViewportSize({ width: 900, height: 800 })
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const collapsedToggle = page.locator('.step-nav__collapsed-toggle')
        await expect(collapsedToggle).toBeHidden()

        // The document title loads asynchronously and, once it does, SetDocumentStepNav
        // calls setStepNav again with the real title, changing the measurement effect's
        // `stepNav` dependency and naturally re-triggering it. Wait for that to happen
        // first, so it doesn't race with the font-load re-measure this test is targeting.
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Trashed Post',
        )
        // That re-run also creates a new ResizeObserver, which measures once more on the next frame.
        // Let it, so it doesn't measure the inflated measurer below before fonts finish loading.
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        )

        await page.addStyleTag({ content: '.step-nav__measurer { padding-right: 5000px; }' })
        await expect(collapsedToggle).toBeHidden()

        await page.evaluate(() => {
          // @ts-expect-error - test-only global
          window.resolveFontsReady()
        })

        await expect(collapsedToggle).toBeVisible()
      })

      test('Should not render dot menu popup', async ({ page }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const threeDotMenu = page.locator('.doc-controls__popup')
        await expect(threeDotMenu).toBeHidden()
      })

      test('Should render status block with correct status', async ({ page }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const statusBlock = page.locator('.doc-controls__status')
        await expect(statusBlock).toBeVisible()
        await expect(statusBlock).toContainText('Previously Published')
      })

      test('Should render rich text fields as read-only, including inside tabs', async ({
        page,
      }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        for (const fieldPath of ['richText', 'richTextInTab']) {
          const editor = page.locator(
            `[data-field-path="${fieldPath}"] .ContentEditable__root[data-lexical-editor="true"]`,
          )

          await expect(editor).toBeVisible()
          await expect(editor).toHaveAttribute('contenteditable', 'false')
          await expect(editor).toHaveAttribute('aria-readonly', 'true')
        }
      })

      test('Should render Permanently Delete and Restore buttons in doc controls', async ({
        page,
      }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const permanentlyDeleteButton = page.locator(
          '.doc-controls__controls #action-permanently-delete',
        )
        await expect(permanentlyDeleteButton).toBeVisible()

        const restoreButton = page.locator('.doc-controls__controls #action-restore')
        await expect(restoreButton).toBeVisible()
      })

      test('should successfully permanently delete a trashed doc with Permanently Delete button', async ({
        page,
      }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const permanentlyDeleteButton = page.locator(
          '.doc-controls__controls #action-permanently-delete',
        )
        await expect(permanentlyDeleteButton).toBeVisible()

        await permanentlyDeleteButton.click()

        await expect(page.locator(`#perma-delete-${trashedPostDocOne.id}`)).toBeVisible()
        await expect(
          page.locator(`#perma-delete-${trashedPostDocOne.id} .dialog__body`),
        ).toContainText('You are about to permanently delete the Post')

        await page
          .locator(`#perma-delete-${trashedPostDocOne.id} [data-dialog-action="confirm"]`)
          .click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Post "Trashed Post" successfully deleted.',
        )

        // Verify that the post has been permanently deleted
        await expect
          .poll(async () => {
            const deletedPost = await payload.find({
              collection: postsSlug,
              trash: true,
              where: {
                and: [
                  {
                    deletedAt: {
                      exists: true,
                    },
                  },
                  {
                    id: {
                      equals: trashedPostDocOne.id,
                    },
                  },
                ],
              },
              overrideAccess: true,
            })
            return deletedPost.docs.length
          })
          .toBe(0)
      })

      test('should successfully restore a trashed doc with Restore button', async ({ page }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        const restoreButton = page.locator('.doc-controls__controls #action-restore')
        await expect(restoreButton).toBeVisible()

        await restoreButton.click()

        await expect(page.locator(`#restore-${trashedPostDocOne.id}`)).toBeVisible()
        await expect(page.locator(`#restore-${trashedPostDocOne.id} .dialog__body`)).toContainText(
          'You are about to restore the Post Trashed Post as a draft. Are you sure?',
        )

        await page
          .locator(`#restore-${trashedPostDocOne.id} [data-dialog-action="confirm"]`)
          .click()

        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          'Post "Trashed Post" successfully restored.',
        )

        // Check that restored doc has `_status = "draft"`
        await expect
          .poll(async () => {
            const { docs } = await payload.find({
              collection: postsSlug,
              where: {
                id: { equals: trashedPostDocOne.id },
              },
              overrideAccess: true,
            })
            return docs.length
          })
          .toBe(1)

        await expect
          .poll(async () => {
            const { docs } = await payload.find({
              collection: postsSlug,
              where: {
                id: { equals: trashedPostDocOne.id },
              },
              overrideAccess: true,
            })
            return docs[0]?._status === 'draft'
          })
          .toBe(true)
      })

      test('Should render fields as read-only', async ({ page }) => {
        await page.goto(postsUrl.trashEdit(trashedPostDocOne.id))

        // Check that the title field is read-only
        const titleField = page.locator('#field-title')
        await expect(titleField).toBeDisabled()
      })

      test('Should allow viewing of the Versions tab view from trash edit view', async ({
        page,
      }) => {
        const incomingTrashedDoc = await createPostDoc({
          _status: 'published',
          title: 'Post 1',
        })

        await page.goto(postsUrl.list)
        await page.locator('.row-1 .cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
        await closeAllToasts(page)

        // Navigate to the trash view
        await page.locator('#trash-view-pill').click()

        // Assert the URL is /posts/trash
        await expect(page).toHaveURL(/\/posts\/trash(\?|$)/)

        await expect(page.locator('table')).toBeVisible()

        await expect(page.locator('.row-1 .cell-title')).toHaveText('Post 1')

        // Navigate to the first row's trashed doc edit view
        const cellLink = page.locator('.row-1 .cell-title a')
        const linkURL = await cellLink.getAttribute('href')
        await page.goto(`${serverURL}${linkURL}`)

        await page.waitForURL(/\/posts\/trash\//)
        await page.getByRole('link', { name: 'Versions' }).waitFor({ state: 'visible' })

        await page.getByRole('link', { name: 'Versions' }).click()

        await expect(page.locator('.step-nav.app-header__step-nav a').nth(2)).toContainText('Trash')
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Versions',
        )

        await payload.delete({
          id: incomingTrashedDoc.id,
          collection: postsSlug,
          trash: true,
          overrideAccess: true,
        })
      })

      test('Should navigate back to the trashed doc view using the post name breadcrumb from the Versions tab view', async ({
        page,
      }) => {
        const incomingTrashedDoc = await createPostDoc({
          _status: 'published',
          title: 'Post 1',
        })

        await page.goto(postsUrl.list)
        await page.locator('.row-1 .cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
        await closeAllToasts(page)
        // Navigate to the trash view
        await page.locator('#trash-view-pill').click()

        // Assert the URL is /posts/trash
        await expect(page).toHaveURL(/\/posts\/trash(\?|$)/)

        await expect(page.locator('table')).toBeVisible()

        await expect(page.locator('.row-1 .cell-title')).toHaveText('Post 1')

        // Navigate to the first row's trashed doc edit view
        const cellLinkVersions = page.locator('.row-1 .cell-title a')
        const linkURLVersions = await cellLinkVersions.getAttribute('href')
        await page.goto(`${serverURL}${linkURLVersions}`)

        await page.waitForURL(/\/posts\/trash\//)
        await page.getByRole('link', { name: 'Versions' }).waitFor({ state: 'visible' })

        await page.getByRole('link', { name: 'Versions' }).click()

        await expect(page.locator('.step-nav.app-header__step-nav a').nth(2)).toContainText('Trash')
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Versions',
        )

        await page.locator('.step-nav.app-header__step-nav a').nth(3).click()

        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Post 1',
        )

        await payload.delete({
          id: incomingTrashedDoc.id,
          collection: postsSlug,
          trash: true,
          overrideAccess: true,
        })
      })

      test('Should allow viewing of a specific version from the versions tab in the trash document view', async ({
        page,
      }) => {
        const incomingTrashedDoc = await createPostDoc({
          _status: 'published',
          title: 'Post 1',
        })

        await page.goto(postsUrl.list)
        await page.locator('.row-1 .cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
        await closeAllToasts(page)
        // Navigate to the trash view
        await page.locator('#trash-view-pill').click()

        // Assert the URL is /posts/trash
        await expect(page).toHaveURL(/\/posts\/trash(\?|$)/)

        await expect(page.locator('table')).toBeVisible()

        await expect(page.locator('.row-1 .cell-title')).toHaveText('Post 1')

        // Navigate to the first row's trashed doc edit view
        const cellLinkVersionView = page.locator('.row-1 .cell-title a')
        const linkURLVersionView = await cellLinkVersionView.getAttribute('href')
        await page.goto(`${serverURL}${linkURLVersionView}`)

        await page.waitForURL(/\/posts\/trash\//)
        await page.getByRole('link', { name: 'Versions' }).waitFor({ state: 'visible' })

        await page.getByRole('link', { name: 'Versions' }).click()

        // Click on the first version link
        await page.locator('.versions table tbody tr td.cell-updatedAt a').first().click()

        await expect(page.locator('.step-nav.app-header__step-nav a').nth(2)).toContainText('Trash')
        await expect
          .poll(async () => {
            const text = await page
              .locator('.step-nav.app-header__step-nav .step-nav__last')
              .innerText()
            return text
          })
          .toMatch(/\w+ \d{1,2}(st|nd|rd|th) \d{4}, \d{1,2}:\d{2} [AP]M/)

        await payload.delete({
          id: incomingTrashedDoc.id,
          collection: postsSlug,
          trash: true,
          overrideAccess: true,
        })
      })

      test('Should allow viewing of the API tab view from trash edit view', async ({ page }) => {
        const incomingTrashedDoc = await createPostDoc({
          _status: 'published',
          title: 'Post 1',
        })

        await page.goto(postsUrl.list)
        await page.locator('.row-1 .cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
        await closeAllToasts(page)
        // Navigate to the trash view
        await page.locator('#trash-view-pill').click()

        // Assert the URL is /posts/trash
        await expect(page).toHaveURL(/\/posts\/trash(\?|$)/)

        await expect(page.locator('table')).toBeVisible()

        await expect(page.locator('.row-1 .cell-title')).toHaveText('Post 1')

        // Navigate to the first row's trashed doc edit view
        const cellLinkAPI = page.locator('.row-1 .cell-title a')
        const linkURLAPI = await cellLinkAPI.getAttribute('href')
        await page.goto(`${serverURL}${linkURLAPI}`)

        await page.waitForURL(/\/posts\/trash\//)
        await page.getByRole('link', { name: 'API' }).waitFor({ state: 'visible' })

        await page.getByRole('link', { name: 'API' }).click()

        await expect(page.locator('.step-nav.app-header__step-nav a').nth(2)).toContainText('Trash')
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'API',
        )

        await payload.delete({
          id: incomingTrashedDoc.id,
          collection: postsSlug,
          trash: true,
          overrideAccess: true,
        })
      })

      test('Should navigate back to the trashed doc view using the post name breadcrumb from the API tab view', async ({
        page,
      }) => {
        const incomingTrashedDoc = await createPostDoc({
          _status: 'published',
          title: 'Post 1',
        })

        await page.goto(postsUrl.list)
        await page.locator('.row-1 .cell-_select input').check()
        await page.locator('.list-selection__button[aria-label="Delete"]').click()

        // Skip the checkbox to delete permanently and default to trashing

        await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
        await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
          '1 Post moved to trash.',
        )
        await closeAllToasts(page)
        // Navigate to the trash view
        await page.locator('#trash-view-pill').click()

        // Assert the URL is /posts/trash
        await expect(page).toHaveURL(/\/posts\/trash(\?|$)/)

        await expect(page.locator('table')).toBeVisible()

        await expect(page.locator('.row-1 .cell-title')).toHaveText('Post 1')

        // Navigate to the first row's trashed doc edit view
        const cellLinkAPIBreadcrumb = page.locator('.row-1 .cell-title a')
        const linkURLAPIBreadcrumb = await cellLinkAPIBreadcrumb.getAttribute('href')
        await page.goto(`${serverURL}${linkURLAPIBreadcrumb}`)

        await page.waitForURL(/\/posts\/trash\//)
        await page.getByRole('link', { name: 'API' }).waitFor({ state: 'visible' })
        await page.getByRole('link', { name: 'API' }).click()

        await expect(page.locator('.step-nav.app-header__step-nav a').nth(2)).toContainText('Trash')
        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'API',
        )

        await page.locator('.step-nav.app-header__step-nav a').nth(3).click()

        await expect(page.locator('.step-nav.app-header__step-nav .step-nav__last')).toContainText(
          'Post 1',
        )

        await payload.delete({
          id: incomingTrashedDoc.id,
          collection: postsSlug,
          trash: true,
          overrideAccess: true,
        })
      })
    })
  })
  describe('Auth enabled collection', () => {
    beforeEach(async () => {
      // Ensure Dev user exists and store its ID
      const { docs } = await payload.find({
        collection: usersSlug,
        depth: 0,
        limit: 1,
        pagination: false,
        trash: true,
        where: { name: { equals: 'Dev' } },
        overrideAccess: true,
      })
      if (docs.length === 0) {
        throw new Error('Dev user not found! Ensure test seed data includes a Dev user.')
      }
      devUserID = docs[0]?.id as number | string
    })

    async function ensureDevUserTrashed() {
      const { docs } = await payload.find({
        collection: usersSlug,
        limit: 1,
        trash: true,
        where: {
          and: [{ name: { equals: 'Dev' } }, { deletedAt: { exists: true } }],
        },
        overrideAccess: true,
      })

      if (docs.length === 0) {
        // Trash the user if it's not already trashed
        await payload.update({
          id: devUserID,
          collection: usersSlug,
          data: { deletedAt: new Date().toISOString() },
          overrideAccess: true,
        })
      }
    }

    test('Should show trash tab in the list view of a collection with auth enabled', async ({
      page,
    }) => {
      await page.goto(usersUrl.list)

      await expect(page.locator('#trash-view-pill')).toBeVisible()
    })

    test('Should successfully trash a user from the list view and show it in the trash view', async ({
      page,
    }) => {
      await page.goto(usersUrl.list)

      await page.locator('.row-1 .cell-_select input').check()
      await page.locator('.list-selection__button[aria-label="Delete"]').click()

      // Skip the checkbox to delete permanently and default to trashing
      await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
      await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
        '1 User moved to trash.',
      )
      // Navigate to the trash view
      await page.locator('#trash-view-pill').click()
      await expect(page.locator('.row-1 .cell-name')).toHaveText('Dev')
    })

    test('Should be able to access trashed doc edit view from the trash view', async ({ page }) => {
      await ensureDevUserTrashed()

      await page.goto(usersUrl.trash)

      await expect(page.locator('.row-1 .cell-name')).toHaveText('Dev')
      const nameLink = page.locator('.row-1 .cell-name a')
      await expect(nameLink).toBeVisible()
      const linkURL = await nameLink.getAttribute('href')
      await page.goto(`${serverURL}${linkURL}`)

      await page.waitForURL(usersUrl.trashEdit(devUserID))
      await page.locator('input[name="email"]').waitFor({ state: 'visible' })

      await expect(page).toHaveURL(usersUrl.trashEdit(devUserID))
    })

    test('Should properly disable auth fields in the trashed user edit view', async ({ page }) => {
      await ensureDevUserTrashed()

      await page.goto(usersUrl.trash)

      await expect(page.locator('.row-1 .cell-name')).toHaveText('Dev')
      const cellLink = page.locator('.row-1 .cell-name a')
      const linkURL = await cellLink.getAttribute('href')
      await page.goto(`${serverURL}${linkURL}`)

      await page.waitForURL(usersUrl.trashEdit(devUserID))
      await page.locator('input[name="email"]').waitFor({ state: 'visible' })

      await expect(page).toHaveURL(usersUrl.trashEdit(devUserID))

      await expect(page.locator('input[name="email"]')).toBeDisabled()
      await expect(page.locator('#change-password')).toBeDisabled()

      await expect(page.locator('#field-name')).toBeDisabled()
      await expect(page.locator('#field-roles .rs__input')).toBeDisabled()
    })

    test('Should properly restore trashed user as draft', async ({ page }) => {
      await ensureDevUserTrashed()

      await page.goto(usersUrl.trash)

      await expect(page.locator('.row-1 .cell-name')).toHaveText('Dev')
      const nameLink = page.locator('.row-1 .cell-name a')
      await expect(nameLink).toBeVisible()
      const linkURLRestore = await nameLink.getAttribute('href')
      await page.goto(`${serverURL}${linkURLRestore}`)

      await page.waitForURL(usersUrl.trashEdit(devUserID))
      await page.locator('.doc-controls__controls #action-restore').waitFor({ state: 'visible' })

      await expect(page).toHaveURL(usersUrl.trashEdit(devUserID))

      await page.locator('.doc-controls__controls #action-restore').click()

      await expect(
        page.locator(`#restore-${devUserID} [data-dialog-action="confirm"]`),
      ).toBeVisible()
      await expect(page.locator(`#restore-${devUserID} .dialog__body`)).toContainText(
        'You are about to restore the User',
      )

      await page.locator(`#restore-${devUserID} [data-dialog-action="confirm"]`).click()

      await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
        'User "Dev" successfully restored.',
      )
    })
  })

  test('should preserve localized field data for all locales when trashing a draft document from the edit view', async ({
    page,
  }) => {
    const localizedFieldValueEN = 'Localized Draft Content EN'
    const localizedFieldValueES = 'Localized Draft Content ES'

    const draftPost = await payload.create({
      collection: postsSlug,
      data: {
        _status: 'draft',
        title: 'Draft with Localized Field',
      },
      overrideAccess: true,
    })

    await payload.update({
      id: draftPost.id,
      collection: postsSlug,
      data: {
        _status: 'draft',
        localizedField: localizedFieldValueEN,
      },
      draft: true,
      locale: 'en',
      overrideAccess: true,
    })

    await payload.update({
      id: draftPost.id,
      collection: postsSlug,
      data: {
        _status: 'draft',
        localizedField: localizedFieldValueES,
      },
      draft: true,
      locale: 'es',
      overrideAccess: true,
    })

    await page.goto(postsUrl.edit(draftPost.id))

    const threeDotMenu = page.locator('.doc-controls__popup')
    await expect(threeDotMenu).toBeVisible()
    await threeDotMenu.click()

    await page.locator('.popup__content #action-delete').click()

    await page.locator('.delete-document [data-dialog-action="confirm"]').click()

    await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
      'Post "Draft with Localized Field" moved to trash.',
    )
    await closeAllToasts(page)

    await page.goto(postsUrl.trashEdit(draftPost.id))
    await page.waitForURL(/\/posts\/trash\//)

    const localizedFieldInput = page.locator('#field-localizedField')
    await expect(localizedFieldInput).toBeVisible()
    await expect(localizedFieldInput).toHaveValue(localizedFieldValueEN)

    await changeLocale(page, 'es')
    await expect(localizedFieldInput).toHaveValue(localizedFieldValueES)
  })

  test('should preserve localized field data for all locales when bulk trashing draft documents', async ({
    page,
  }) => {
    const localizedFieldValueEN = 'Localized Draft Content EN'
    const localizedFieldValueES = 'Localized Draft Content ES'

    // Create a draft post without localized data initially
    const draftPost = await payload.create({
      collection: postsSlug,
      data: {
        _status: 'draft',
        title: 'Draft with Localized Field',
      },
      overrideAccess: true,
    })

    // Update en locale as draft - isSavingDraft = true skips updateOne on the main table,
    // storing localized data only in the versions table
    await payload.update({
      id: draftPost.id,
      collection: postsSlug,
      data: {
        _status: 'draft',
        localizedField: localizedFieldValueEN,
      },
      draft: true,
      locale: 'en',
      overrideAccess: true,
    })

    // Update es locale as draft
    await payload.update({
      id: draftPost.id,
      collection: postsSlug,
      data: {
        _status: 'draft',
        localizedField: localizedFieldValueES,
      },
      draft: true,
      locale: 'es',
      overrideAccess: true,
    })

    await page.goto(postsUrl.list)

    const postRow = page.locator('.table tr', { hasText: 'Draft with Localized Field' })

    await expect(postRow.locator('.cell-localizedField')).toHaveText(localizedFieldValueEN)

    await changeLocale(page, 'es')
    await expect(postRow.locator('.cell-localizedField')).toHaveText(localizedFieldValueES)

    await changeLocale(page, 'en')

    await postRow.locator('.cell-_select input').check()
    await page.locator('.list-selection__button[aria-label="Delete"]').click()

    await page.locator('#confirm-delete-many-docs [data-dialog-action="confirm"]').click()
    await expect(page.locator('.payload-toast-container .toast-success')).toHaveText(
      '1 Post moved to trash.',
    )
    await closeAllToasts(page)

    await page.locator('#trash-view-pill').click()
    await expect(page).toHaveURL(/\/posts\/trash(\?|$)/)

    const trashedRow = page.locator('.table tr', { hasText: 'Draft with Localized Field' })

    await expect(trashedRow.locator('.cell-localizedField')).toHaveText(localizedFieldValueEN)

    await changeLocale(page, 'es')
    await expect(trashedRow.locator('.cell-localizedField')).toHaveText(localizedFieldValueES)

    await changeLocale(page, 'en')

    const cellLink = trashedRow.locator('.cell-title a')
    const linkURL = await cellLink.getAttribute('href')
    await page.goto(`${serverURL}${linkURL}`)

    await page.waitForURL(/\/posts\/trash\//)

    const localizedFieldInput = page.locator('#field-localizedField')
    await expect(localizedFieldInput).toBeVisible()
    await expect(localizedFieldInput).toHaveValue(localizedFieldValueEN)

    await changeLocale(page, 'es')
    await expect(localizedFieldInput).toHaveValue(localizedFieldValueES)
  })
})

async function createPostDoc(data: RequiredDataFromCollectionSlug<'posts'>): Promise<Post> {
  return payload.create({
    collection: postsSlug,
    data,
    overrideAccess: true,
  })
}

async function createTrashedPostDoc(data: RequiredDataFromCollectionSlug<'posts'>): Promise<Post> {
  return payload.create({
    collection: postsSlug,
    data: {
      ...data,
      _status: 'published',
      deletedAt: new Date().toISOString(), // Set the post as trashed
    },
    overrideAccess: true,
  })
}
