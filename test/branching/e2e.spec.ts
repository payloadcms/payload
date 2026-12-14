import type { Page, Response } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'path'
import { PREFERENCE_KEYS } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { changeLocale, gotoAndWaitForForm, saveDocAndAssert } from '../__helpers/e2e/helpers.js'
import { moveRow } from '../__helpers/e2e/sort/moveRow.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { devUser } from '../credentials.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import {
  autosaveSlug,
  branchChangesSlug,
  branchMergesSlug,
  headerGlobalSlug,
  homepageGlobalSlug,
  localizedSlug,
  mediaSlug,
  nestedSlug,
  orderableDraftsSlug,
  orderableJoinSlug,
  orderableSlug,
  pagesSlug,
  postsSlug,
  slugDraftsSlug,
  uniqueSlug,
  versionedMediaSlug,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/** Seeded by the suite's `onInit`. */
const branchName = 'Halloween Updates'
const encodedBranchName = new URLSearchParams({ branch: branchName }).toString().slice(7)
const branchNamePattern = 'Halloween(?:\\+|%20)Updates'

let payload: PayloadTestSDK<Config>
let serverURL: string

/**
 * Switches the admin panel onto a branch through the header switcher, and waits
 * for the URL navigation and the preference write to finish.
 *
 * Returns early when the panel is already on `name`: selecting the active branch
 * is a no-op in the provider, so waiting for a preference write there would hang
 * until the test timed out.
 */
async function switchBranch({ name, page }: { name: string; page: Page }): Promise<void> {
  const label = page.locator('.branch-selector__trigger-name')
  await expect(label).toBeVisible()

  if ((await label.innerText()) === name) {
    return
  }

  await page.locator('.branch-selector__trigger').click()

  const preferenceUpdate = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/payload-preferences/${PREFERENCE_KEYS.NAV}`) &&
      response.request().method() === 'POST' &&
      response.ok(),
  )

  await page.locator('.branch-selector__popup .combobox__entry', { hasText: name }).first().click()
  await preferenceUpdate

  await expect(label).toHaveText(name)
  await expect
    .poll(() => new URL(page.url()).searchParams.get('branch'))
    .toBe(name === 'main' ? null : name)
}

function withCurrentBranch({ href, page }: { href: string; page: Page }): string {
  const url = new URL(href)
  const branch = new URL(page.url()).searchParams.get('branch')

  if (branch) {
    url.searchParams.set('branch', branch)
  }

  return url.href
}

test.describe('Branching', () => {
  let page: Page
  let nestedURL: AdminUrlUtil
  let mediaURL: AdminUrlUtil
  let pagesURL: AdminUrlUtil
  let postsURL: AdminUrlUtil
  let versionedMediaURL: AdminUrlUtil

  async function gotoBranchView() {
    const branch = await payload.find({
      collection: 'payload-branches',
      pagination: false,
      where: { name: { equals: branchName } },
    })

    await page.goto(
      withCurrentBranch({
        page,
        href: `${serverURL}/admin/collections/payload-branches/${branch.docs[0]!.id}`,
      }),
    )
  }

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)

    const { payload: payloadFromInit, serverURL: serverFromInit } =
      await initPayloadE2ENoConfig<Config>({ dirname })

    payload = payloadFromInit
    serverURL = serverFromInit
    nestedURL = new AdminUrlUtil(serverURL, nestedSlug)
    mediaURL = new AdminUrlUtil(serverURL, mediaSlug)
    pagesURL = new AdminUrlUtil(serverURL, pagesSlug)
    postsURL = new AdminUrlUtil(serverURL, postsSlug)
    versionedMediaURL = new AdminUrlUtil(serverURL, versionedMediaSlug)

    const context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))
  })

  test.beforeEach(async () => {
    await page.goto(`${serverURL}/admin`)
  })

  test.afterEach(async () => {
    // Shadow rows are addressed by their real primary key, so these deletes
    // bypass branch resolution rather than writing tombstones.
    for (const collection of [
      autosaveSlug,
      orderableSlug,
      orderableDraftsSlug,
      orderableJoinSlug,
      localizedSlug,
      slugDraftsSlug,
      uniqueSlug,
      mediaSlug,
      nestedSlug,
      pagesSlug,
      postsSlug,
      versionedMediaSlug,
    ] as const) {
      const documents = await payload.find({ branch: false, collection, pagination: false })

      for (const doc of documents.docs) {
        await payload.delete({ id: doc.id, branch: false, collection }).catch(() => {})
      }
    }

    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
    })

    for (const change of changes.docs) {
      await payload
        .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
        .catch(() => {})
    }

    // The ledger is append-only and survives the branch being reset to `open`, so
    // without this a merge in one test puts a "last merged on…" line in every test
    // after it.
    const merges = await payload.find({
      collection: branchMergesSlug,
      overrideAccess: true,
      pagination: false,
    })

    for (const merge of merges.docs) {
      await payload
        .delete({ id: merge.id, collection: branchMergesSlug, overrideAccess: true })
        .catch(() => {})
    }

    const scheduledMergeJobs = await payload.find({
      collection: 'payload-jobs',
      overrideAccess: true,
      pagination: false,
      where: { taskSlug: { equals: 'scheduleMerge' } },
    })

    for (const scheduledMergeJob of scheduledMergeJobs.docs) {
      await payload
        .delete({
          id: scheduledMergeJob.id,
          collection: 'payload-jobs',
          overrideAccess: true,
        })
        .catch(() => {})
    }

    // Reset the stored selection server-side rather than clicking back to main:
    // the panel is sometimes already on main, where a UI switch does nothing.
    const preferences = await payload.find({
      collection: 'payload-preferences',
      overrideAccess: true,
      pagination: false,
      where: { key: { equals: PREFERENCE_KEYS.NAV } },
    })

    for (const preference of preferences.docs) {
      await payload
        .delete({ id: preference.id, collection: 'payload-preferences', overrideAccess: true })
        .catch(() => {})
    }
  })

  for (const branch of ['main', branchName]) {
    for (const collection of [pagesSlug, postsSlug, autosaveSlug]) {
      test(`should render the create document form for ${collection} on ${branch}`, async () => {
        const query = new URLSearchParams({ branch })

        await gotoAndWaitForForm(
          page,
          `${serverURL}/admin/collections/${collection}/create?${query}`,
        )
        await expect(page.locator('#field-title')).toBeVisible()
        await expect(page.locator('#field-title')).toBeEditable()
        await expect(page.locator('#field-title')).toHaveAccessibleName(/Title/)
      })
    }

    test(`should render the create document form after renaming a draft slug on ${branch}`, async () => {
      const draft = await payload.create({
        branch,
        collection: slugDraftsSlug,
        data: {},
        draft: true,
        locale: 'en',
      })

      await payload.update({
        id: draft.id,
        branch,
        collection: slugDraftsSlug,
        data: { slug: 'renamed-draft' },
        draft: true,
        locale: 'en',
      })

      const query = new URLSearchParams({ branch })

      await gotoAndWaitForForm(
        page,
        `${serverURL}/admin/collections/${slugDraftsSlug}/create?${query}`,
      )
      await expect(page.locator('#field-title')).toBeVisible()
      await expect(page.locator('#field-title')).toBeEditable()
      await expect(page.locator('#field-title')).toHaveAccessibleName(/Title/)
    })
  }

  test('should create and switch using the exact name and report duplicate names', async () => {
    const name = 'Campaign / 日本語 & launch'
    let branchID: string | undefined

    const openCreate = async () => {
      await page.locator('.branch-selector__trigger').click()
      await page.getByRole('button', { name: 'Create new branch', exact: true }).click()
      await page.locator('#new-branch').getByLabel('Branch name', { exact: false }).fill(name)
    }

    try {
      await openCreate()
      await page
        .locator('#new-branch')
        .getByRole('button', { name: 'Create and switch', exact: true })
        .click()
      await expect.poll(() => new URL(page.url()).searchParams.get('branch')).toBe(name)
      await expect(page.locator('.branch-selector__trigger-name')).toHaveText(name)

      const branches = await payload.find({
        collection: 'payload-branches',
        where: { name: { equals: name } },
      })

      branchID = branches.docs[0]!.id
      expect(branches.docs[0]).not.toHaveProperty('slug')
      await expect
        .poll(
          async () =>
            (
              await (
                await page.request.get(
                  `${serverURL}/api/payload-preferences/${PREFERENCE_KEYS.NAV}`,
                )
              ).json()
            ).value?.branch,
        )
        .toBe(name)
      await page.reload()
      await expect(page.locator('.branch-selector__trigger-name')).toHaveText(name)
      await openCreate()
      await page
        .locator('#new-branch')
        .getByRole('button', { name: 'Create and switch', exact: true })
        .click()
      await expect(page.locator('.payload-toast-container .toast-error')).toContainText(
        'Branch name',
      )
      await expect(page.locator('#new-branch')).toBeVisible()
      await page.locator('#new-branch').getByRole('button', { name: 'Cancel', exact: true }).click()
    } finally {
      await switchBranch({ name: 'main', page })
      if (branchID) {
        await payload.delete({ collection: 'payload-branches', id: branchID })
      }
    }
  })

  test('should create a branch by name from the full create view', async () => {
    const name = 'Full create view / launch'
    let branchID: string | undefined

    try {
      await gotoAndWaitForForm(page, `${serverURL}/admin/collections/payload-branches/create`)
      await expect(page.locator('#field-name')).toHaveAccessibleName('Branch name')
      await expect(page.locator('#field-description')).toHaveAccessibleName('Branch description')
      await page.locator('#field-name').fill(name)

      const created = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/payload-branches' &&
          response.request().method() === 'POST',
      )

      await page.locator('#action-save').click()

      const response = await created
      const { doc } = await response.json()

      expect(response.status()).toBe(201)
      expect(doc.name).toBe(name)
      branchID = doc.id
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === `/admin/collections/payload-branches/${branchID}` &&
          url.searchParams.get('branch') === name,
      )
      await expect(page.locator('.branch-selector__trigger-name')).toHaveText(name)
    } finally {
      await switchBranch({ name: 'main', page })
      if (branchID) {
        await payload.delete({ collection: 'payload-branches', id: branchID })
      }
    }
  })

  test('should update the version count when switching branches without refreshing', async () => {
    const document = await payload.create({
      collection: pagesSlug,
      data: { title: 'Main version', _status: 'published' },
    })

    for (const title of ['First branch version', 'Second branch version']) {
      await payload.update({
        id: document.id,
        branch: branchName,
        collection: pagesSlug,
        data: { title },
      })
    }

    const [mainVersions, branchVersions] = await Promise.all([
      payload.findVersions({
        branch: 'main',
        collection: pagesSlug,
        where: { parent: { equals: document.id } },
      }),
      payload.findVersions({
        branch: branchName,
        collection: pagesSlug,
        where: { parent: { equals: document.id } },
      }),
    ])

    await expect.poll(() => mainVersions.totalDocs).toBeGreaterThan(0)
    await expect.poll(() => branchVersions.totalDocs).not.toBe(mainVersions.totalDocs)

    await switchBranch({ name: 'main', page })
    await gotoAndWaitForForm(page, pagesURL.edit(document.id))

    const versionCount = page.locator('.doc-tabs__tabs .pill-version-count')

    await expect(versionCount).toHaveText(String(mainVersions.totalDocs))
    await switchBranch({ name: branchName, page })
    await expect(page.locator('#field-title')).toHaveValue('Second branch version')
    await expect(versionCount).toHaveText(String(branchVersions.totalDocs))
    await switchBranch({ name: 'main', page })
    await expect(page.locator('#field-title')).toHaveValue('Main version')
    await expect(versionCount).toHaveText(String(mainVersions.totalDocs))
  })

  test.describe('Media files', () => {
    test.afterEach(async () => {
      const branch = await payload.find({
        collection: 'payload-branches',
        pagination: false,
        where: { name: { equals: branchName } },
      })

      if (branch.docs[0]?.status !== 'open') {
        await payload.update({
          id: branch.docs[0]!.id,
          collection: 'payload-branches',
          data: { mergedAt: null, status: 'open' },
          overrideAccess: true,
        })
      }
    })

    const expectImagePreviewToLoad = async ({
      expectedFilename,
    }: {
      expectedFilename: string
    }): Promise<void> => {
      const image = page.locator('.file-preview__thumbnail img')

      await expect(image).toBeVisible()
      await expect
        .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0)
      await expect(image).toHaveAttribute(
        'src',
        new RegExp(encodeURIComponent(expectedFilename).replace('.', '\\.')),
      )
    }

    test('should upload and render media created on a branch', async () => {
      await page.goto(withCurrentBranch({ page, href: mediaURL.list }))
      await switchBranch({ name: branchName, page })
      await gotoAndWaitForForm(page, withCurrentBranch({ page, href: mediaURL.create }))
      await page.setInputFiles(
        '.file-manager input[type="file"]',
        path.resolve(dirname, '../uploads/image.png'),
      )
      await page.locator('#field-alt').fill('Branch-created image')

      const saveResponse = page.waitForResponse((response) => {
        const requestURL = new URL(response.url())

        return requestURL.pathname === `/api/${mediaSlug}` && response.request().method() === 'POST'
      })

      await saveDocAndAssert(page)

      const response = await saveResponse

      await expect.poll(() => response.ok()).toBe(true)
      await expect.poll(() => new URL(response.url()).searchParams.get('branch')).toBe(branchName)

      const documentID = new URL(page.url()).pathname.split('/').pop()!
      const [onBranch, onMain] = await Promise.all([
        payload.find({
          branch: branchName,
          collection: mediaSlug,
          pagination: false,
          where: { id: { equals: documentID } },
        }),
        payload.find({
          collection: mediaSlug,
          pagination: false,
          where: { id: { equals: documentID } },
        }),
      ])
      const branchDocument = onBranch.docs[0]!

      await expect.poll(() => branchDocument.filename).toContain(encodeURIComponent(branchName))
      await expectImagePreviewToLoad({ expectedFilename: branchDocument.filename! })
      await expect.poll(() => onMain.docs).toHaveLength(0)
    })

    test('should render separate files after replacing main media on a branch', async () => {
      await gotoAndWaitForForm(page, withCurrentBranch({ page, href: mediaURL.create }))
      await page.setInputFiles(
        '.file-manager input[type="file"]',
        path.resolve(dirname, '../uploads/image.png'),
      )
      await page.locator('#field-alt').fill('Main image')
      await saveDocAndAssert(page)

      const documentID = new URL(page.url()).pathname.split('/').pop()!
      const originalResult = await payload.find({
        collection: mediaSlug,
        pagination: false,
        where: { id: { equals: documentID } },
      })
      const original = originalResult.docs[0]!

      await page.goto(withCurrentBranch({ page, href: mediaURL.list }))
      await switchBranch({ name: branchName, page })
      await gotoAndWaitForForm(page, withCurrentBranch({ page, href: mediaURL.edit(documentID) }))
      await page.locator('#field-alt').fill('Branch metadata edit')

      const metadataSaveResponse = page.waitForResponse((response) => {
        const requestURL = new URL(response.url())

        return requestURL.pathname === `/api/${mediaSlug}/${documentID}`
      })

      await saveDocAndAssert(page)

      const metadataResponse = await metadataSaveResponse
      const metadataResponseBody = (await metadataResponse.json()) as {
        doc: { updatedAt: string }
      }

      await expect.poll(() => metadataResponse.ok()).toBe(true)
      await expect
        .poll(() => new URL(metadataResponse.url()).searchParams.get('branch'))
        .toBe(branchName)

      const [metadataOnBranch, metadataOnMain] = await Promise.all([
        payload.find({
          branch: branchName,
          collection: mediaSlug,
          pagination: false,
          where: { id: { equals: documentID } },
        }),
        payload.find({
          collection: mediaSlug,
          pagination: false,
          where: { id: { equals: documentID } },
        }),
      ])
      const branchCopy = metadataOnBranch.docs[0]!

      await expect.poll(() => branchCopy.updatedAt).toBe(metadataResponseBody.doc.updatedAt)
      await expect.poll(() => branchCopy.filename).not.toBe(original.filename)
      await expect.poll(() => branchCopy.filename).toContain(encodeURIComponent(branchName))
      await expect.poll(() => metadataOnMain.docs[0]?.filename).toBe(original.filename)
      await expectImagePreviewToLoad({ expectedFilename: branchCopy.filename! })

      await page.locator('.file-toolbar__filename-btn').click()
      await page.locator('.popup-button-list__button', { hasText: 'Replace file' }).click()
      await page.setInputFiles(
        '.file-manager input[type="file"]',
        path.resolve(dirname, '../uploads/image.jpg'),
      )
      await page.locator('#field-alt').fill('Branch replacement image')

      const saveResponse = page.waitForResponse((response) => {
        const requestURL = new URL(response.url())

        return requestURL.pathname === `/api/${mediaSlug}/${documentID}`
      })

      await saveDocAndAssert(page)

      const response = await saveResponse

      await expect.poll(() => response.ok()).toBe(true)
      await expect.poll(() => new URL(response.url()).searchParams.get('branch')).toBe(branchName)

      const [onBranch, onMain] = await Promise.all([
        payload.find({
          branch: branchName,
          collection: mediaSlug,
          pagination: false,
          where: { id: { equals: documentID } },
        }),
        payload.find({
          collection: mediaSlug,
          pagination: false,
          where: { id: { equals: documentID } },
        }),
      ])
      const branchDocument = onBranch.docs[0]!
      const mainDocument = onMain.docs[0]!

      await expect.poll(() => branchDocument.filename).not.toBe(original.filename)
      await expect.poll(() => branchDocument.filename).toContain(encodeURIComponent(branchName))
      await expect.poll(() => mainDocument.filename).toBe(original.filename)
      await expectImagePreviewToLoad({ expectedFilename: branchDocument.filename! })

      await switchBranch({ name: 'main', page })
      await expectImagePreviewToLoad({ expectedFilename: original.filename! })
    })

    test('should restore the previous media file after merging a branch replacement', async () => {
      await gotoAndWaitForForm(page, withCurrentBranch({ page, href: versionedMediaURL.create }))
      await page.setInputFiles(
        '.file-manager input[type="file"]',
        path.resolve(dirname, '../uploads/image.png'),
      )
      await page.locator('#field-alt').fill('Original versioned image')
      await saveDocAndAssert(page)

      const documentID = new URL(page.url()).pathname.split('/').pop()!
      const originalVersions = (await payload.findVersions({
        branch: false,
        collection: versionedMediaSlug,
        pagination: false,
        where: { parent: { equals: documentID } },
      })) as unknown as {
        docs: Array<{ id: number | string; version: { alt?: string } }>
      }
      const originalVersion = originalVersions.docs.find(
        ({ version }) => version.alt === 'Original versioned image',
      )

      expect(originalVersion).toBeDefined()

      await page.goto(withCurrentBranch({ page, href: versionedMediaURL.list }))
      await switchBranch({ name: branchName, page })
      await gotoAndWaitForForm(
        page,
        withCurrentBranch({ page, href: versionedMediaURL.edit(documentID) }),
      )
      await page.locator('.file-toolbar__filename-btn').click()
      await page.locator('.popup-button-list__button', { hasText: 'Replace file' }).click()
      await page.setInputFiles(
        '.file-manager input[type="file"]',
        path.resolve(dirname, '../uploads/image.jpg'),
      )
      await page.locator('#field-alt').fill('Branch replacement versioned image')
      await saveDocAndAssert(page)

      await gotoBranchView()
      await page.locator('.branch-changes__actions .btn--style-primary').click()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await switchBranch({ name: 'main', page })
      const editURL = versionedMediaURL.edit(documentID)

      await page.goto(
        withCurrentBranch({ page, href: `${editURL}/versions/${originalVersion!.id}` }),
      )
      await expect(page.locator('.render-field-diffs').first()).toBeVisible()
      await page.getByRole('button', { name: 'Restore this version' }).click()
      await page.getByRole('button', { name: 'Confirm' }).click()
      await page.waitForURL(editURL)

      await expect(page.locator('#field-alt')).toHaveValue('Original versioned image')

      const restored = await payload.find({
        branch: false,
        collection: versionedMediaSlug,
        pagination: false,
        where: { id: { equals: documentID } },
      })

      await expectImagePreviewToLoad({ expectedFilename: restored.docs[0]!.filename! })
    })
  })

  test('should preserve shareable branch URLs across navigation and history', async () => {
    const post = await payload.create({ collection: postsSlug, data: { title: 'Main content' } })

    await payload.update({
      id: post.id,
      branch: branchName,
      collection: postsSlug,
      data: { title: 'Branch content' },
    })
    await page.goto(`${postsURL.list}?branch=${encodedBranchName}`)
    await expect(page.locator('.branch-selector__trigger-name')).toHaveText(branchName)

    const link = page.locator('.table a', { hasText: 'Branch content' }).first()

    await expect(link).toHaveAttribute('href', new RegExp(`branch=${branchNamePattern}`))
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#field-title')).toHaveValue('Branch content')
    await expect.poll(() => new URL(page.url()).searchParams.get('branch')).toBe(branchName)

    const sharedURL = page.url()

    await switchBranch({ name: 'main', page })
    await expect(page.locator('#field-title')).toHaveValue('Main content')
    await page.goBack()
    await expect(page.locator('#field-title')).toHaveValue('Branch content')
    await page.goForward()
    await expect(page.locator('#field-title')).toHaveValue('Main content')
    await page.goto(sharedURL)
    await expect(page.locator('#field-title')).toHaveValue('Branch content')
    await page.goto(postsURL.edit(post.id))
    await expect(page.locator('#field-title')).toHaveValue('Main content')
    await expect(page.locator('.branch-selector__trigger-name')).toHaveText('main')
  })

  test.describe('Canonical document identity', () => {
    test('should keep the main document ID after editing the document on a branch', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Autumn Sale' },
      })

      await page.goto(withCurrentBranch({ page, href: postsURL.list }))
      await switchBranch({ name: branchName, page })

      await page.goto(withCurrentBranch({ page, href: postsURL.edit(post.id) }))
      await expect(page.locator('.branch-selector__trigger-name')).toHaveText(branchName)
      await page.locator('#field-title').fill('Halloween Sale')

      const saveResponse = page.waitForResponse((response) => {
        const requestURL = new URL(response.url())

        return (
          response.request().method() === 'PATCH' &&
          requestURL.pathname === `/api/${postsSlug}/${post.id}`
        )
      })

      await page.locator('#action-save').click()
      const response = await saveResponse

      expect(response.ok()).toBe(true)
      expect(new URL(response.url()).searchParams.get('branch')).toBe(branchName)
      await expect(page.locator('.payload-toast-item')).toContainText('Updated successfully')

      const [mainPosts, branchPosts] = await Promise.all([
        payload.find({
          branch: false,
          collection: postsSlug,
          pagination: false,
          where: { id: { equals: post.id } },
        }),
        payload.find({
          branch: branchName,
          collection: postsSlug,
          pagination: false,
          where: { id: { equals: post.id } },
        }),
      ])

      expect(mainPosts.docs[0]?.title).toBe('Autumn Sale')
      expect(branchPosts.docs[0]?.title).toBe('Halloween Sale')

      // The edit view stays on the canonical ID rather than hopping to the
      // shadow row's primary key.
      expect(page.url()).toContain(String(post.id))

      await page.goto(withCurrentBranch({ page, href: postsURL.list }))

      const row = page.locator('.table .row-1')
      await expect(row.locator('.cell-title')).toContainText('Halloween Sale')

      // The row links to the canonical ID, not to the shadow row that holds the
      // branch's copy of the document.
      await expect(row.locator('a').first()).toHaveAttribute(
        'href',
        new RegExp(`/${postsSlug}/${post.id}[?]branch=${branchNamePattern}$`),
      )
    })

    test('should open the edit view of a document edited on a branch', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Autumn Sale' },
      })

      await payload.update({
        id: post.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await page.goto(withCurrentBranch({ page, href: postsURL.list }))
      await switchBranch({ name: branchName, page })

      const row = page.locator('.table .row-1')

      // The URL can update before the branch's list has finished rendering.
      await expect(row.locator('.cell-title')).toContainText('Halloween Sale')
      await row.locator('a').first().click()

      await expect(page.locator('.branch-selector__trigger-name')).toHaveText(branchName)

      // A shadow-row ID in the list link used to send the edit view looking for a
      // document that no ID resolves to. That redirects back to the list with a
      // "could not be found" banner rather than erroring in place, so the absence
      // of the banner is the assertion that matters here.
      await expect(page.locator('.list-view__not-found-banner')).toBeHidden()
      await expect(page.locator('#field-title')).toHaveValue('Halloween Sale')
      expect(page.url()).toContain(String(post.id))
    })

    test('should show main content for the same ID after switching back to main', async () => {
      const post = await payload.create({
        collection: postsSlug,
        data: { title: 'Autumn Sale' },
      })

      await payload.update({
        id: post.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await page.goto(withCurrentBranch({ page, href: postsURL.list }))
      await switchBranch({ name: branchName, page })
      await expect(page.locator('.table .row-1 .cell-title')).toContainText('Halloween Sale')

      await switchBranch({ name: 'main', page })

      await expect(page.locator('.table .row-1 .cell-title')).toContainText('Autumn Sale')
      await expect(page.locator('.table .row-1 .cell-title a')).toHaveAttribute(
        'href',
        new RegExp(`/${postsSlug}/${post.id}$`),
      )
    })
  })

  test.describe('Changed documents', () => {
    /** Everything a branch can do to a document, in one branch. */
    async function seedChanges() {
      const [updated, doomed] = await Promise.all([
        payload.create({ collection: postsSlug, data: { order: 1, title: 'Autumn Sale' } }),
        payload.create({ collection: postsSlug, data: { title: 'Doomed Post' } }),
      ])

      await payload.update({
        id: updated.id,
        branch: branchName,
        collection: postsSlug,
        data: { order: 99, title: 'Halloween Sale' },
      })

      await payload.delete({ id: doomed.id, branch: branchName, collection: postsSlug })

      const created = await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      return { created, doomed, updated }
    }

    test('should name the view in the trail only when it is not the branch default', async () => {
      await gotoBranchView()

      // Scoped past the hidden copy of the trail that StepNav keeps for measuring
      // how much of it fits.
      const crumbs = page.locator('.app-header__step-nav > .step-nav__item')

      // The branch opens to its changed documents, so naming that view would
      // repeat the branch crumb directly beside it.
      await expect(crumbs).toHaveText(['Dashboard', 'Branches', branchName])

      await page.locator('.doc-tab').last().click()

      // Scoped to the view: the create-branch modal keeps a `name` field of its
      // own mounted in the header.
      await expect(page.locator('.collection-edit #field-name')).toBeVisible()
      await expect(crumbs).toHaveText(['Dashboard', 'Branches', branchName, 'Edit'])

      // The branch crumb goes back to what the branch opens to.
      await crumbs.filter({ hasText: branchName }).click()
      await expect(page.locator('.changed-docs, .branch-changes__empty')).toBeVisible()
      await expect(crumbs).toHaveText(['Dashboard', 'Branches', branchName])
    })

    test('should list every changed document with its operation, selected by default', async () => {
      await seedChanges()
      await gotoBranchView()

      const rows = page.locator('.changed-docs__row')
      await expect(rows).toHaveCount(3)
      await expect(page.locator('.pill-branch-changes')).toHaveText('3')

      const rowFor = (title: string) => rows.filter({ hasText: title })

      await expect(rowFor('Halloween Sale').locator('.changed-docs__operation')).toContainText(
        'Updated',
      )
      await expect(rowFor('Spooky Exclusive').locator('.changed-docs__operation')).toContainText(
        'Created',
      )
      await expect(rowFor('Doomed Post').locator('.changed-docs__operation')).toContainText(
        'Deleted',
      )

      // Merging the whole branch is the common intent, so the work left to the
      // user is deselecting exceptions rather than selecting the rule.
      const checkboxes = page.locator('.changed-docs__row input[type="checkbox"]')

      for (let i = 0; i < 3; i++) {
        await expect(checkboxes.nth(i)).toBeChecked()
      }

      await expect(rowFor('Halloween Sale').getByRole('checkbox')).toHaveAccessibleName(
        'Select Halloween Sale',
      )
      await expect(rowFor('Spooky Exclusive').getByRole('checkbox')).toHaveAccessibleName(
        'Select Spooky Exclusive',
      )
      await expect(rowFor('Doomed Post').getByRole('checkbox')).toHaveAccessibleName(
        'Select Doomed Post',
      )
    })

    test('should render only the changed fields when a document is expanded', async () => {
      await seedChanges()
      await gotoBranchView()

      const row = page.locator('.changed-docs__row').filter({ hasText: 'Halloween Sale' })
      await row.locator('.changed-docs__toggle').click()

      const diff = row.locator('.changed-docs__diff')
      await expect(diff.locator('.field-diff-label', { hasText: 'Title' })).toBeVisible()
      await expect(diff.locator('.field-diff-label', { hasText: 'Order' })).toBeVisible()

      // Both sides of the change, from main and from the branch.
      await expect(diff).toContainText('Autumn')
      await expect(diff).toContainText('Hallowee')

      // `updatedAt` differs on every branched document, so it is excluded rather
      // than shown as the one row present in every diff.
      await expect(diff.locator('.field-diff-label', { hasText: 'Updated At' })).toBeHidden()
    })

    test('should expand from anywhere in the row without the checkbox toggling it', async () => {
      await seedChanges()
      await gotoBranchView()

      const row = page.locator('.changed-docs__row').filter({ hasText: 'Halloween Sale' })
      const toggle = row.locator('.changed-docs__toggle')

      // Anywhere in the header, not just the chevron. The overlay covering the
      // header is what the click lands on.
      await row.locator('.changed-docs__header').click({ position: { x: 300, y: 12 } })
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(row.locator('.changed-docs__diff')).toBeVisible()

      const collapsed = page.locator('.changed-docs__row').filter({ hasText: 'Spooky Exclusive' })

      await collapsed.locator('input[type="checkbox"]').uncheck()
      await expect(collapsed.locator('.changed-docs__toggle')).toHaveAttribute(
        'aria-expanded',
        'false',
      )
    })

    test('should offer the active branch its own actions at the top of the switcher', async () => {
      await gotoBranchView()
      await switchBranch({ name: branchName, page })

      await expect(page.locator('.branch-selector__trigger')).toHaveAccessibleName(
        `Select branch: ${branchName}`,
      )

      await page.locator('.branch-selector__trigger').click()

      const current = page.locator('.branch-selector__current')
      await expect(current).toContainText(branchName)

      // The name itself is the way into the manage view, so there is no separate
      // "Manage" link beside it — only the merge action.
      const branch = await payload.find({
        collection: 'payload-branches',
        pagination: false,
        where: { name: { equals: branchName } },
      })

      await expect(current.locator('a')).toHaveAttribute(
        'href',
        new RegExp(`/payload-branches/${branch.docs[0]!.id}[?]branch=${branchNamePattern}$`),
      )
      await expect(current.locator('.btn')).toContainText('Merge')

      // Pinned above the list, and no longer offered as somewhere to switch to.
      await expect(
        page.locator('.branch-selector__popup .combobox__entry', { hasText: branchName }),
      ).toHaveCount(0)
      await expect(
        page.locator('.branch-selector__popup .combobox__entry', { hasText: 'main' }),
      ).toHaveCount(1)
    })

    test('should search branches by their unique name and persist the selected name', async () => {
      await gotoBranchView()
      await switchBranch({ name: branchName, page })
      await page.locator('.branch-selector__trigger').click()

      const search = page.locator('.branch-selector__popup input')

      await search.fill('Q4 Camp')
      await expect(page.locator('.branch-selector__popup .combobox__entry')).toHaveCount(1)
      await expect(page.locator('.branch-selector__popup .combobox__entry')).toContainText(
        'Q4 Campaign',
      )
      await search.press('Tab')
      await page.keyboard.press('Enter')
      await expect.poll(() => new URL(page.url()).searchParams.get('branch')).toBe('Q4 Campaign')
      await page.reload()
      await expect(page.locator('.branch-selector__trigger-name')).toHaveText('Q4 Campaign')
      await switchBranch({ name: 'main', page })
    })

    test('should lead each row with its operation', async () => {
      await seedChanges()
      await gotoBranchView()

      const row = page.locator('.changed-docs__row').filter({ hasText: 'Spooky Exclusive' })
      const content = row.locator('.changed-docs__header-content')

      // Operation, then entity, then title — the row reads as a sentence, and a
      // long changeset can be scanned down one column of verbs.
      await expect(content.locator('.pill').first()).toContainText('Created')
      await expect(content.locator('.pill').nth(1)).toContainText('Post')
    })

    test('should deselect a single document without affecting the others', async () => {
      await seedChanges()
      await gotoBranchView()

      const rows = page.locator('.changed-docs__row')
      await expect(rows).toHaveCount(3)

      await rows.first().locator('input[type="checkbox"]').uncheck()

      await expect(rows.first().locator('input[type="checkbox"]')).not.toBeChecked()
      await expect(rows.nth(1).locator('input[type="checkbox"]')).toBeChecked()
      await expect(rows.nth(2).locator('input[type="checkbox"]')).toBeChecked()
    })
  })

  test.describe('Merging from the panel', () => {
    // Emptying a branch's changeset marks it merged, which drops it from the
    // switcher — and every later test that switches onto the seeded branch would
    // then hang waiting for a branch that is no longer listed.
    test.afterEach(async () => {
      const branch = await payload.find({
        collection: 'payload-branches',
        pagination: false,
        where: { name: { equals: branchName } },
      })

      if (branch.docs[0]?.status !== 'open') {
        await payload.update({
          id: branch.docs[0]!.id,
          collection: 'payload-branches',
          data: { mergedAt: null, status: 'open' },
          overrideAccess: true,
        })
      }
    })

    // Discard sits beside merge in the same bar, so the merge button is named by
    // its style rather than by being the only one there.
    async function openMergeModal() {
      await page.locator('.branch-changes__actions .btn--style-primary').click()

      await expect(page.locator('.merge-branch-modal')).toBeVisible()
    }

    /** Clicked by label rather than id, which the radio derives from edit depth. */
    const mergeMode = (label: string) =>
      page.locator('.merge-branch-modal__modes label').filter({ hasText: label })

    for (const collection of [orderableSlug, orderableDraftsSlug] as const) {
      test(`should preserve branch ordering after merging from the panel (${collection})`, async () => {
        const hasDrafts = collection === orderableDraftsSlug

        for (const title of ['A', 'B', 'C']) {
          await payload.create({
            collection,
            data: { ...(hasDrafts ? { _status: 'published' as const } : {}), title },
          })
        }

        const url = new AdminUrlUtil(serverURL, collection)
        const titles = page.locator('tbody .cell-title > :first-child')

        await page.goto(`${url.list}?sort=_order`)
        await expect(titles).toHaveText(['A', 'B', 'C'])
        await switchBranch({ name: branchName, page })
        await expect(titles).toHaveText(['A', 'B', 'C'])

        const reorderResponse = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith('/reorder') &&
            response.request().method() === 'POST',
        )

        await moveRow(page, { fromIndex: 2, toIndex: 0 })
        // oxlint-disable-next-line payload/no-flaky-assertions -- This completed HTTP response is immutable.
        expect((await reorderResponse).status()).toBe(200)
        await expect(titles).toHaveText(['C', 'A', 'B'])
        await page.reload()
        await expect(titles).toHaveText(['C', 'A', 'B'])

        await switchBranch({ name: 'main', page })
        await expect(titles).toHaveText(['A', 'B', 'C'])
        await switchBranch({ name: branchName, page })
        await expect(titles).toHaveText(['C', 'A', 'B'])

        await gotoBranchView()
        await openMergeModal()
        await page.locator('.merge-branch-modal .btn--style-primary').click()
        await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
        await page.locator('.merge-branch-modal .btn--style-primary').click()
        await switchBranch({ name: 'main', page })
        await page.goto(`${url.list}?sort=_order`)
        await expect(titles).toHaveText(['C', 'A', 'B'])
      })
    }

    for (const { collection, hasDrafts, joinField } of [
      { collection: orderableSlug, hasDrafts: false, joinField: 'items' },
      { collection: orderableDraftsSlug, hasDrafts: true, joinField: 'draftItems' },
    ] as const) {
      test(`should preserve orderable join ordering after merging from the panel (${collection})`, async () => {
        const parent = await payload.create({
          collection: orderableJoinSlug,
          data: { title: 'Ordered parent' },
        })

        for (const title of ['A', 'B', 'C', 'D']) {
          await payload.create({
            collection,
            data: {
              ...(hasDrafts ? { _status: 'published' as const } : {}),
              parent: parent.id,
              title,
            },
          })
        }

        const url = new AdminUrlUtil(serverURL, orderableJoinSlug)
        const scope = page.locator(`#field-${joinField}`)
        const titles = scope.locator('tbody .cell-title > :first-child')

        await page.goto(url.edit(parent.id))
        await expect(titles).toHaveText(['A', 'B', 'C', 'D'])
        await switchBranch({ name: branchName, page })
        await expect(titles).toHaveText(['A', 'B', 'C', 'D'])

        for (const fromIndex of [2, 3]) {
          const reorderResponse = page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname.endsWith('/reorder') &&
              response.request().method() === 'POST',
          )

          await moveRow(page, { fromIndex, toIndex: 1, scope })
          // oxlint-disable-next-line payload/no-flaky-assertions -- This completed HTTP response is immutable.
          expect((await reorderResponse).status()).toBe(200)
          await expect(titles).toHaveText(
            fromIndex === 2 ? ['A', 'C', 'B', 'D'] : ['A', 'D', 'C', 'B'],
          )
        }

        await page.reload()
        await expect(titles).toHaveText(['A', 'D', 'C', 'B'])
        await switchBranch({ name: 'main', page })
        await expect(titles).toHaveText(['A', 'B', 'C', 'D'])
        await switchBranch({ name: branchName, page })
        await expect(titles).toHaveText(['A', 'D', 'C', 'B'])

        await gotoBranchView()
        await openMergeModal()
        await page.locator('.merge-branch-modal .btn--style-primary').click()
        await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
        await page.locator('.merge-branch-modal .btn--style-primary').click()
        await switchBranch({ name: 'main', page })
        await page.goto(url.edit(parent.id))
        await expect(titles).toHaveText(['A', 'D', 'C', 'B'])
      })
    }

    test('should identify the document and field path when a merge write fails', async () => {
      await payload.create({
        branch: false,
        collection: uniqueSlug,
        data: { slug: 'merge-conflict' },
      })

      const doc = await payload.create({
        branch: branchName,
        collection: uniqueSlug,
        data: { slug: 'merge-conflict' },
      })

      await gotoBranchView()
      await openMergeModal()

      const modal = page.locator('.merge-branch-modal')

      await modal.getByRole('button', { name: 'Merge', exact: true }).click()

      const errors = modal.getByRole('alert')

      await expect(modal.getByRole('heading', { name: 'Merge blocked', exact: true })).toBeVisible()
      await expect(errors).toContainText('Please correct invalid fields.')
      await expect(errors.getByRole('listitem')).toHaveText(
        `Unique Doc / #${doc.id} / en / data.slug: Value must be unique`,
      )
      await expect(page.getByText('No changes on this branch yet.', { exact: true })).toHaveCount(0)
      await expect(modal.getByRole('progressbar')).toHaveCount(0)

      await modal
        .locator('.dialog__footer')
        .getByRole('button', { name: 'Close', exact: true })
        .click()

      await expect(modal).toBeHidden()
      await expect(page.locator('.changed-docs__row')).toHaveCount(1)
    })

    test('should require a date before a merge can be scheduled', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await gotoBranchView()
      await openMergeModal()

      const confirm = page.locator('.merge-branch-modal .btn--style-primary')

      await expect(confirm).toBeEnabled()

      await mergeMode('Schedule merge').click()

      // A schedule with no date is not a decision yet.
      await expect(page.locator('.merge-branch-modal__schedule')).toBeVisible()
      await expect(confirm).toBeDisabled()
      await expect(confirm).toContainText('Schedule merge')

      await mergeMode('Merge now').click()
      await expect(confirm).toBeEnabled()
      await expect(confirm).toContainText('Merge')
    })

    test('should queue a job when a merge is scheduled', async () => {
      const post = await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Treat' },
      })

      await gotoBranchView()
      await openMergeModal()
      await mergeMode('Schedule merge').click()

      // The picker writes through its text input, which is the stable handle.
      await page.locator('.merge-branch-modal__schedule input').first().fill('12/31/2030 9:00 AM')
      await page.locator('.merge-branch-modal__schedule input').first().press('Enter')

      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.payload-toast-item')).toContainText('scheduled')

      const jobs = await payload.find({
        collection: 'payload-jobs',
        overrideAccess: true,
        pagination: false,
        where: { taskSlug: { equals: 'scheduleMerge' } },
      })

      expect(jobs.docs).toHaveLength(1)
      expect((jobs.docs[0]!.input as { branch?: string })?.branch).toBe(branchName)

      // Queued, not applied: the branch still holds its change.
      const onMain = await payload.find({
        collection: postsSlug,
        pagination: false,
        where: { id: { equals: post.id } },
      })

      expect(onMain.docs).toHaveLength(0)

      for (const job of jobs.docs) {
        await payload.delete({ id: job.id, collection: 'payload-jobs', overrideAccess: true })
      }
    })

    test('should state how many documents the branch changed', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Trick' } })

      await gotoBranchView()
      await openMergeModal()

      const summary = page.locator('.merge-branch-modal__summary')

      await expect(summary).toContainText('2')

      // The ledger says what the count is made of, by collection and by operation.
      const ledger = page.locator('.merge-branch-modal .change-summary')

      await expect(ledger).toContainText('2 Posts')
      await expect(ledger.locator('.change-summary__operations')).toContainText('2 Created')

      // Already on the page that offers the choice, so no link back to it.
      await expect(page.locator('.merge-branch-modal__review')).toHaveCount(0)
    })

    test('should describe the merge by collection when the changes span several', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Trick' } })

      const page1 = await payload.create({ collection: pagesSlug, data: { title: 'About' } })

      await payload.update({
        id: page1.id,
        branch: branchName,
        collection: pagesSlug,
        data: { title: 'About us' },
      })

      await gotoBranchView()
      await openMergeModal()

      // Biggest group first, joined by the locale's own conjunction rather than a
      // hand-built ", and".
      await expect(page.locator('.merge-branch-modal .change-summary__sentence')).toHaveText(
        'Changes to 2 Posts and 1 Page',
      )
      await expect(page.locator('.merge-branch-modal .change-summary__operations')).toContainText(
        '2 Created · 1 Updated',
      )

      // Both rows: the page on main and the branch's shadow copy of it. The suite's
      // `afterEach` sweeps posts, not pages.
      const pages = await payload.find({ branch: false, collection: pagesSlug, pagination: false })

      for (const doc of pages.docs) {
        await payload.delete({ id: doc.id, branch: false, collection: pagesSlug }).catch(() => {})
      }
    })

    test('should count the changes and link to the review page when opened from the switcher', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Trick' } })

      // From the switcher there is no selection to make, so the count has to be
      // fetched and the way to narrow it has to be offered.
      await page.goto(withCurrentBranch({ page, href: postsURL.list }))
      await switchBranch({ name: branchName, page })
      await page.locator('.branch-selector__trigger').click()
      await page.locator('.branch-selector__current .btn').click()

      await expect(page.locator('.merge-branch-modal')).toBeVisible()
      await expect(page.locator('.merge-branch-modal__summary')).toContainText('2')

      const branch = await payload.find({
        collection: 'payload-branches',
        pagination: false,
        where: { name: { equals: branchName } },
      })

      await expect(page.locator('.merge-branch-modal__review')).toHaveAttribute(
        'href',
        new RegExp(`/payload-branches/${branch.docs[0]!.id}[?]branch=${branchNamePattern}$`),
      )
    })

    test('should merge every change and report progress', async () => {
      const main = await payload.create({ collection: postsSlug, data: { title: 'Autumn Sale' } })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      const branchCreated = await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      await gotoBranchView()
      await expect(page.locator('.changed-docs__row')).toHaveCount(2)

      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await expect(page.locator('.payload-toast-item')).toContainText('merged')

      // Both changes landed on main, and the branch's changeset is empty.
      const onMain = await payload.find({
        collection: postsSlug,
        pagination: false,
        where: { id: { equals: main.id } },
      })
      const branchCreatedOnMain = await payload.find({
        collection: postsSlug,
        pagination: false,
        where: { id: { equals: branchCreated.id } },
      })
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
      })

      expect(onMain.docs[0]?.title).toBe('Halloween Sale')
      expect(branchCreatedOnMain.docs[0]?.title).toBe('Spooky Exclusive')
      expect(changes.docs).toHaveLength(0)
    })

    test('should keep nested array and block edits off main until the merge completes', async () => {
      const main = await payload.create({
        collection: nestedSlug,
        data: {
          items: [{ label: 'main item' }],
          layout: [{ blockType: 'hero', heading: 'main hero' }],
          title: 'Nested campaign',
        },
      })

      await page.goto(withCurrentBranch({ page, href: nestedURL.list }))
      await switchBranch({ name: branchName, page })
      await page.goto(withCurrentBranch({ page, href: nestedURL.edit(main.id) }))

      await page.locator('#field-items__0__label').fill('branch item')
      await page.locator('#field-layout__0__heading').fill('branch hero')
      await page.locator('#action-save').click()
      await expect(page.locator('.payload-toast-item')).toContainText('Updated successfully')

      const beforeMerge = await payload.find({
        branch: false,
        collection: nestedSlug,
        pagination: false,
        where: { id: { equals: main.id } },
      })

      expect(beforeMerge.docs[0]?.items?.[0]?.label).toBe('main item')
      expect(beforeMerge.docs[0]?.layout?.[0]?.heading).toBe('main hero')

      await gotoBranchView()
      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()

      const afterMerge = await payload.find({
        branch: false,
        collection: nestedSlug,
        pagination: false,
        where: { id: { equals: main.id } },
      })

      expect(afterMerge.docs[0]?.items?.[0]?.label).toBe('branch item')
      expect(afterMerge.docs[0]?.layout?.[0]?.heading).toBe('branch hero')
    })

    test('should raise exactly one merge modal from the compare view', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await gotoBranchView()
      await openMergeModal()

      // The switcher lives in the app header, above this view, and can raise the same
      // modal — so mounting one per entry point stacked two dialogs on one slug, and
      // only the top one showed progress once merging began.
      await expect(page.locator('.merge-branch-modal')).toHaveCount(1)

      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await expect(page.locator('.merge-branch-modal')).toHaveCount(1)
    })

    test('should raise exactly one merge modal from the branch switcher', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })

      await page.goto(withCurrentBranch({ page, href: postsURL.list }))
      await switchBranch({ name: branchName, page })
      await page.locator('.branch-selector__trigger').click()
      await page.locator('.branch-selector__current .btn').click()

      await expect(page.locator('.merge-branch-modal')).toHaveCount(1)
      // Raised from the switcher, so it offers the way to narrow the selection.
      await expect(page.locator('.merge-branch-modal__review')).toBeVisible()
    })

    test('should hold the modal open on a completed merge until dismissed', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await gotoBranchView()
      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      // A small branch merges faster than the bar can be read, so the receipt is
      // what tells the reader it happened at all.
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await expect(page.locator('.merge-branch-modal__progress-label')).toContainText('1 of 1')
      await expect(page.locator('.merge-branch-modal')).toBeVisible()

      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal')).toBeHidden()
    })

    test('should diff a merged document from the branch history', async () => {
      const main = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Autumn Sale' },
        draft: false,
      })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: pagesSlug,
        data: { _status: 'published', title: 'Halloween Sale' },
        draft: false,
      })

      await gotoBranchView()
      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await gotoBranchView()

      const row = page.locator('.merge-ledger__row').filter({ hasText: 'Halloween Sale' })

      // Clicked at the row's leading edge: the title is a real link to the document
      // on main, so aiming at the middle would follow it instead of expanding.
      await row.locator('.merge-ledger__row-header').click({ position: { x: 8, y: 12 } })

      // Both sides come from the exact target versions recorded either side of the
      // merge write. The live document cannot reconstruct this after main moves on.
      const diff = row.locator('.merge-ledger__diff')

      await expect(diff.locator('.field-diff-label', { hasText: 'Title' })).toBeVisible()
      await expect(diff).toContainText('Autumn')
      await expect(diff).toContainText('Halloween')
    })

    test('should report unavailable history when the collection has no versions', async () => {
      const main = await payload.create({
        collection: postsSlug,
        data: { title: 'Autumn Sale' },
      })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await gotoBranchView()
      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await gotoBranchView()

      const row = page.locator('.merge-ledger__row').filter({ hasText: 'Halloween Sale' })

      await row.locator('.merge-ledger__row-header').click({ position: { x: 8, y: 12 } })
      await expect(row.locator('.merge-ledger__diff')).toContainText('Not Found')
    })

    /** Schedules from the open modal, which is the only way to create one. */
    async function scheduleFromModal(when: string) {
      await mergeMode('Schedule merge').click()
      await page.locator('.merge-branch-modal__schedule input').first().fill(when)
      await page.locator('.merge-branch-modal__schedule input').first().press('Enter')
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.payload-toast-item')).toContainText('scheduled')
    }

    async function deleteScheduledJobs() {
      const jobs = await payload.find({
        collection: 'payload-jobs',
        overrideAccess: true,
        pagination: false,
        where: { taskSlug: { equals: 'scheduleMerge' } },
      })

      for (const job of jobs.docs) {
        await payload.delete({ id: job.id, collection: 'payload-jobs', overrideAccess: true })
      }
    }

    async function createPendingPost({ title }: { title: string }) {
      const options = {
        branch: branchName,
        collection: postsSlug,
        // The branch is assigned by Payload, but the generated post type requires it.
        data: { title } as Pick<Config['collections']['posts'], '_branch' | 'title'>,
        overrideAccess: true,
      } as const

      await payload.create(options)
    }

    test('should announce a scheduled merge of all changes without repeating the current list', async () => {
      await createPendingPost({ title: 'Scheduled Exclusive' })
      await gotoBranchView()
      await openMergeModal()
      await scheduleFromModal('12/31/2030 9:00 AM')

      // The banner changes what everything below it means, so it leads.
      await expect(page.locator('.scheduled-merges__banner')).toContainText(
        'This branch is scheduled to merge on',
      )

      const scheduled = page.locator('.scheduled-merges__schedule')

      await expect(scheduled).toHaveCount(1)
      await expect(scheduled).toContainText('Will apply everything pending (1)')
      await expect(scheduled.locator('.changed-docs')).toHaveCount(0)
      await expect(
        page.locator('.changed-docs__title', { hasText: 'Scheduled Exclusive' }),
      ).toHaveCount(1)
      await expect(page.getByRole('checkbox', { name: 'Select Scheduled Exclusive' })).toBeChecked()

      const toggle = page.getByRole('button', { exact: true, name: 'Scheduled Exclusive' })

      await toggle.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(toggle).toBeFocused()

      // And the switcher says so too, without having to open the branch.
      await page.locator('.branch-selector__trigger').click()
      await expect(page.locator('.branch-selector__popup')).toContainText('Scheduled to merge')
      await page.keyboard.press('Escape')

      await deleteScheduledJobs()
    })

    test('should preview only the selected documents for a scheduled merge', async () => {
      await createPendingPost({ title: 'Immediate' })
      await createPendingPost({ title: 'Scheduled' })

      await gotoBranchView()
      await page.getByRole('checkbox', { name: 'Select Immediate' }).press('Space')
      await openMergeModal()
      await scheduleFromModal('12/31/2030 9:00 AM')

      const scheduled = page.locator('.scheduled-merges__schedule')

      await expect(scheduled.locator('.changed-docs__title')).toHaveText(['Scheduled'])
      await expect(scheduled.getByRole('checkbox')).toHaveCount(0)
    })

    test('should render every schedule on a branch', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })

      await gotoBranchView()
      await openMergeModal()
      await scheduleFromModal('12/31/2030 9:00 AM')

      // Scheduling does not end the branch, so a second one is a legitimate move:
      // schedule a merge, keep working, schedule another.
      await openMergeModal()
      await scheduleFromModal('01/31/2031 9:00 AM')

      await expect(page.locator('.scheduled-merges__schedule')).toHaveCount(2)
      // The banner names the soonest of them, and counts the rest.
      await expect(page.locator('.scheduled-merges__banner')).toContainText('December 31, 2030')
      await expect(page.locator('.scheduled-merges__banner .pill')).toContainText('2')

      await deleteScheduledJobs()
    })

    test('should cancel a scheduled merge from the branch view', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })

      await gotoBranchView()
      await openMergeModal()
      await scheduleFromModal('12/31/2030 9:00 AM')

      // Actions live in the modal rather than beside every row, so one schedule and
      // five are managed the same way.
      await page.locator('.scheduled-merges__banner .btn').click()

      const row = page.locator('.scheduled-merges__manage-row')

      await expect(row).toHaveCount(1)

      // The modal says what is merging, not just when: a date alone is not enough to
      // decide whether to cancel it.
      await expect(row.locator('.change-summary')).toContainText('1 Post')

      // Cancelling is why this modal exists, so it is the action on the row — and it
      // is destructive, so it looks it.
      const cancel = row.locator('.btn--style-destructive')

      await expect(cancel).toContainText('Cancel merge')
      await cancel.click()

      // Filtered: the toast confirming the schedule is still on screen behind it.
      await expect(
        page.locator('.payload-toast-item', { hasText: 'Scheduled merge cancelled' }),
      ).toBeVisible()
      await expect(page.locator('.scheduled-merges__banner')).toBeHidden()

      const jobs = await payload.find({
        collection: 'payload-jobs',
        overrideAccess: true,
        pagination: false,
        where: { taskSlug: { equals: 'scheduleMerge' } },
      })

      expect(jobs.docs).toHaveLength(0)
    })

    test('should exclude failed and uncommitted attempts from merge history', async () => {
      const { docs } = await payload.find({
        collection: 'users',
        overrideAccess: true,
        where: { email: { equals: devUser.email } },
      })

      for (const status of ['failed', 'awaitingCommit', 'cleanupFailed'] as const) {
        await payload.create({
          collection: branchMergesSlug,
          data: {
            branch: branchName,
            changes: [
              { collectionSlug: postsSlug, docID: '4', docTitle: status, operation: 'create' },
            ],
            mergedAt: status === 'failed' ? null : new Date().toISOString(),
            mergedByCollection: 'users',
            mergedByID: String(docs[0]!.id),
            status,
          },
          overrideAccess: true,
        })
      }

      await gotoBranchView()

      await expect(page.locator('.merge-ledger__title')).toHaveText(['cleanupFailed'])
    })

    test('should show current changes and the merge history together', async () => {
      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Merged Exclusive' },
      })

      await gotoBranchView()
      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      // Kept open, then worked on again — the case where replacing the history with
      // the new work hid everything the branch had already done.
      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Later Exclusive' },
      })

      await gotoBranchView()

      const sections = page.locator('.branch-changes__section')

      await expect(sections).toHaveCount(2)
      await expect(sections.nth(0).locator('.branch-changes__section-title')).toHaveText(
        'Current changes',
      )
      await expect(sections.nth(1).locator('.branch-changes__section-title')).toHaveText(
        'Merge history',
      )

      // The new work is pending above; what already merged is still recorded below.
      await expect(sections.nth(0).locator('.changed-docs__row')).toHaveCount(1)
      await expect(sections.nth(0)).toContainText('Later Exclusive')
      await expect(sections.nth(1).locator('.merge-ledger__row')).toHaveCount(1)
      await expect(sections.nth(1)).toContainText('Merged Exclusive')
    })

    test('should show what was merged once the branch has nothing pending', async () => {
      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      await gotoBranchView()
      await openMergeModal()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await gotoBranchView()

      // The archive replaces "no changes yet": the branch did something, and this
      // is the record of it.
      await expect(page.locator('.branch-changes__empty')).toHaveCount(0)

      const row = page.locator('.merge-ledger__row')

      await expect(row).toHaveCount(1)
      await expect(row.locator('.pill').first()).toContainText('Created')
      await expect(row.locator('.merge-ledger__title')).toContainText('Spooky Exclusive')

      // Merging is not terminal, so the branch is still offered as somewhere to work.
      const branch = await payload.find({
        collection: 'payload-branches',
        pagination: false,
        where: { name: { equals: branchName } },
      })

      expect(branch.docs[0]?.status).toBe('merged')
    })

    test('should close the branch when asked, and stop offering to merge it', async () => {
      await payload.create({ branch: branchName, collection: postsSlug, data: { title: 'Treat' } })
      await gotoBranchView()
      await openMergeModal()

      await page.locator('#merge-close-branch').check()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-fill--complete')).toBeVisible()
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await gotoBranchView()

      await expect(page.locator('.branch-changes__closed')).toBeVisible()
      // Nothing further to take, so the action is withdrawn rather than disabled.
      await expect(page.locator('.branch-changes__controls .btn')).toHaveCount(0)

      const branch = await payload.find({
        collection: 'payload-branches',
        pagination: false,
        where: { name: { equals: branchName } },
      })

      expect(branch.docs[0]?.status).toBe('closed')
    })

    test('should not offer to close the branch when only some changes are selected', async () => {
      const main = await payload.create({ collection: postsSlug, data: { title: 'Autumn Sale' } })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      await gotoBranchView()
      await openMergeModal()

      await expect(page.locator('#merge-close-branch')).toBeVisible()

      await page.locator('.merge-branch-modal .btn--style-secondary').click()
      await page
        .locator('.changed-docs__row')
        .filter({ hasText: 'Spooky Exclusive' })
        .locator('input[type="checkbox"]')
        .uncheck()
      await openMergeModal()

      // Work would be left on the branch, so closing it would abandon that work.
      await expect(page.locator('#merge-close-branch')).toHaveCount(0)
    })

    test('should discard every change when nothing is deselected', async () => {
      const main = await payload.create({ collection: postsSlug, data: { title: 'Autumn Sale' } })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      await gotoBranchView()
      await expect(page.locator('.changed-docs__row')).toHaveCount(2)

      await page.locator('.branch-changes__actions .btn--style-secondary').click()
      await page.locator('.discard-changes-modal [data-dialog-action="confirm"]').click()

      await expect(page.locator('.payload-toast-item')).toContainText('discarded')

      // The branch reads through to main again, and main never moved.
      const onBranch = await payload.find({
        branch: branchName,
        collection: postsSlug,
        pagination: false,
      })
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
      })

      expect(onBranch.docs.map((doc) => doc.title)).toEqual(['Autumn Sale'])
      expect(changes.docs).toHaveLength(0)
    })

    test('should discard only the selected changes', async () => {
      const main = await payload.create({ collection: postsSlug, data: { title: 'Autumn Sale' } })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      await gotoBranchView()

      // Deselect the create, so only the edit is discarded.
      await page
        .locator('.changed-docs__row')
        .filter({ hasText: 'Spooky Exclusive' })
        .locator('input[type="checkbox"]')
        .uncheck()

      const discard = page.locator('.branch-changes__actions .btn--style-secondary')

      // Scoped by the same checkboxes the merge button reads.
      await expect(discard).toContainText('1')

      await discard.click()
      await page.locator('.discard-changes-modal [data-dialog-action="confirm"]').click()
      await expect(page.locator('.payload-toast-item')).toContainText('discarded')

      const onBranch = await payload.find({
        branch: branchName,
        collection: postsSlug,
        pagination: false,
      })
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
      })

      expect(onBranch.docs.map((doc) => doc.title).sort()).toEqual([
        'Autumn Sale',
        'Spooky Exclusive',
      ])
      expect(changes.docs).toHaveLength(1)

      const remainingRows = page.locator('.changed-docs__row')
      const merge = page.locator('.branch-changes__actions .btn--style-primary')
      const selectAll = page.locator('.changed-docs__controls input[type="checkbox"]')

      await expect(remainingRows).toHaveCount(1)
      await expect(remainingRows.getByRole('checkbox')).not.toBeChecked()
      await expect(selectAll).not.toBeChecked()
      await expect(merge).toBeDisabled()
      await expect(discard).toBeDisabled()

      await selectAll.focus()
      await page.keyboard.press('Space')

      await expect(selectAll).toBeChecked()
      await expect(remainingRows.getByRole('checkbox')).toBeChecked()
      await expect(merge).toBeEnabled()
      await expect(discard).toBeEnabled()

      await remainingRows.getByRole('checkbox').focus()
      await page.keyboard.press('Space')

      await expect(selectAll).not.toBeChecked()
      await expect(merge).toBeDisabled()
      await expect(discard).toBeDisabled()
    })

    test('should merge only the selected changes, leaving the rest on the branch', async () => {
      const main = await payload.create({ collection: postsSlug, data: { title: 'Autumn Sale' } })

      await payload.update({
        id: main.id,
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Halloween Sale' },
      })

      await payload.create({
        branch: branchName,
        collection: postsSlug,
        data: { title: 'Spooky Exclusive' },
      })

      await gotoBranchView()

      const created = page.locator('.changed-docs__row').filter({ hasText: 'Spooky Exclusive' })
      await created.locator('input[type="checkbox"]').uncheck()

      await openMergeModal()
      await expect(page.locator('.merge-branch-modal__summary')).toContainText('1')
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await expect(page.locator('.payload-toast-item')).toContainText('merged')

      const onMain = await payload.find({
        collection: postsSlug,
        pagination: false,
        where: { id: { equals: main.id } },
      })
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
      })

      expect(onMain.docs[0]?.title).toBe('Halloween Sale')
      // The deselected create keeps the branch open.
      expect(changes.docs).toHaveLength(1)
      expect(changes.docs[0]!.operation).toBe('create')
    })
  })

  /**
   * Saving a draft goes through its own action URL rather than the form's, so the
   * branch has to be threaded onto it separately — these cover that it is.
   */
  test.describe('Globals in the changeset', () => {
    test.afterEach(async () => {
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
      })

      for (const change of changes.docs) {
        await payload
          .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
          .catch(() => {})
      }

      const merges = await payload.find({
        collection: branchMergesSlug,
        overrideAccess: true,
        pagination: false,
      })

      for (const merge of merges.docs) {
        await payload
          .delete({ id: merge.id, collection: branchMergesSlug, overrideAccess: true })
          .catch(() => {})
      }
    })

    // A global edited on a branch used to be recorded and then dropped by the view, so it
    // was invisible in the changeset and unmergeable from the panel.
    test('should list a changed global and diff it against main', async () => {
      await payload.updateGlobal({
        slug: headerGlobalSlug,
        data: { navLabel: 'main label' },
      })

      await payload.updateGlobal({
        slug: headerGlobalSlug,
        branch: branchName,
        data: { navLabel: 'branch label' },
      })

      await gotoBranchView()

      const row = page.locator('.changed-docs__row').filter({ hasText: 'Header' })

      await expect(row).toHaveCount(1)
      await row.locator('.changed-docs__toggle').click()

      // The same diff renderer the documents use, against the global's own fields.
      const diff = row.locator('.changed-docs__diff')

      await expect(diff.locator('.field-diff-label', { hasText: 'Nav Label' })).toBeVisible()
      await expect(diff).toContainText('main label')
      await expect(diff).toContainText('branch label')
    })

    test('should diff a merged global in the branch history', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { heroTitle: 'main hero' },
      })

      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch: branchName,
        data: { heroTitle: 'branch hero' },
      })

      await gotoBranchView()
      await page.locator('.branch-changes__actions .btn--style-primary').click()
      await page.locator('.merge-branch-modal .btn--style-primary').click()
      await expect(page.locator('.merge-branch-modal__progress-label')).toContainText('1 of 1')
      await page.locator('.merge-branch-modal .btn--style-primary').click()

      await gotoBranchView()

      const row = page.locator('.merge-ledger__row').filter({ hasText: 'Homepage' })

      await expect(row).toHaveCount(1)
      await row.locator('.merge-ledger__row-header').click({ position: { x: 8, y: 12 } })

      // Both sides come from the exact target versions recorded at merge time. The
      // branch's copy of the global is gone by now.
      const diff = row.locator('.merge-ledger__diff')

      await expect(diff.locator('.field-diff-label', { hasText: 'Hero Title' })).toBeVisible()
      await expect(diff).toContainText('main hero')
      await expect(diff).toContainText('branch hero')
    })
  })

  test('should leave the Spanish title empty for an inherited English-only document', async () => {
    const englishTitle = 'Published in English only'
    const { id } = await payload.create({
      collection: localizedSlug,
      data: { _branch: 'main', _status: 'published', title: englishTitle },
      locale: 'en',
      overrideAccess: false,
    })
    const newBranch = await payload.create({
      collection: 'payload-branches',
      data: { name: 'Untranslated document' },
      overrideAccess: false,
    })

    try {
      await switchBranch({ name: 'main', page })
      const editURL = new URL(new AdminUrlUtil(serverURL, localizedSlug).edit(id))
      editURL.searchParams.set('locale', 'en')
      await gotoAndWaitForForm(page, editURL.href)
      const title = page.locator('#field-title')
      await expect(title).toHaveValue(englishTitle)
      await changeLocale(page, 'es')
      await expect(title).toHaveValue('')

      await changeLocale(page, 'en')
      await switchBranch({ name: newBranch.name, page })
      await expect(title).toHaveValue(englishTitle)
      await changeLocale(page, 'es')
      await expect(page).toHaveURL((url) => url.searchParams.get('branch') === newBranch.name)
      await expect(title).toHaveValue('')
      await page.reload()
      await expect(title).toHaveValue('')
    } finally {
      await changeLocale(page, 'en')
      await switchBranch({ name: 'main', page })
      await payload.delete({
        id: newBranch.id,
        collection: 'payload-branches',
        overrideAccess: false,
      })
    }
  })

  test('should copy a branch-only document to another locale', async () => {
    const localizedURL = new AdminUrlUtil(serverURL, localizedSlug)
    const doc = await payload.create({
      branch: branchName,
      collection: localizedSlug,
      data: { title: 'Branch English copy' },
      draft: true,
      locale: 'en',
    })

    await page.goto(withCurrentBranch({ page, href: localizedURL.list }))
    await switchBranch({ name: branchName, page })
    await gotoAndWaitForForm(
      page,
      withCurrentBranch({ page, href: `${localizedURL.edit(doc.id)}?locale=en` }),
    )
    await page.locator('.doc-controls__popup .popup__trigger-wrap button').click()
    await page.locator('#copy-locale-data__button').click()
    await expect(page.locator('.copy-locale-data__content')).toBeVisible()
    await page.locator('#field-toLocale').click()
    await page.locator('.rs__option', { hasText: 'es' }).click()
    await page.locator('.copy-locale-data__sub-header button').click()
    await expect(page).toHaveURL(/locale=es/)
    await expect(page.locator('#field-title')).toHaveValue('Branch English copy')

    const copied = await payload.find({
      branch: branchName,
      collection: localizedSlug,
      draft: true,
      locale: 'es',
      where: { id: { equals: doc.id } },
    })

    expect(copied.docs[0]?.title).toBe('Branch English copy')
  })

  test.describe('API view', () => {
    test.afterEach(async () => {
      const pages = await payload.find({ branch: false, collection: pagesSlug, pagination: false })

      for (const doc of pages.docs) {
        await payload.delete({ id: doc.id, branch: false, collection: pagesSlug }).catch(() => {})
      }
    })

    // The tab showed `?branch=` in the URL it claimed to have requested, and then
    // rendered main's document: the request carried the param, but a by-ID read
    // narrowed the request before the branch was ever read off it.
    test('should load the branch copy of the document', async () => {
      const page1 = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Autumn Page' },
      })

      await payload.update({
        id: page1.id,
        branch: branchName,
        collection: pagesSlug,
        data: { _status: 'published', title: 'Halloween Page' },
      })

      await page.goto(withCurrentBranch({ page, href: pagesURL.edit(page1.id) }))
      await switchBranch({ name: branchName, page })

      // The first inspector fetch can be cancelled when its origin initializes.
      // Wait for a response whose body completed, rather than an aborted request.
      let json: { title?: string }
      const loaded = page.waitForResponse(async (response) => {
        if (
          !response.url().includes(`/api/${pagesSlug}/${page1.id}`) ||
          new URL(response.url()).searchParams.get('branch') !== branchName ||
          !response.ok()
        ) {
          return false
        }

        try {
          json = await response.json()
          return true
        } catch {
          return false
        }
      })

      await page.goto(withCurrentBranch({ page, href: `${pagesURL.edit(page1.id)}/api` }))
      await loaded

      expect(json.title).toBe('Halloween Page')

      // And the URL on screen is the one that was requested.
      await expect(page.locator('.query-inspector__api-url-input input')).toHaveValue(
        new RegExp(`branch=${branchNamePattern}`),
      )
    })
  })

  test('should publish the current locale of an autosaved branch-only page', async () => {
    const slugDraftsURL = new AdminUrlUtil(serverURL, slugDraftsSlug)
    const doc = await payload.create({
      branch: branchName,
      collection: slugDraftsSlug,
      data: { title: 'Initial branch draft' },
      draft: true,
      locale: 'en',
    })

    await page.goto(withCurrentBranch({ page, href: slugDraftsURL.list }))
    await switchBranch({ name: branchName, page })
    await gotoAndWaitForForm(
      page,
      withCurrentBranch({ page, href: `${slugDraftsURL.edit(doc.id)}?locale=en` }),
    )
    await expect(page.locator('#field-title')).toHaveValue('Initial branch draft')

    const autosaved = page.waitForResponse((response) => {
      const url = new URL(response.url())

      return (
        url.pathname === `/api/${slugDraftsSlug}/${doc.id}` &&
        url.searchParams.get('autosave') === 'true' &&
        response.request().method() === 'PATCH'
      )
    })

    await page.locator('#field-title').fill('Ready to publish')
    await expect.poll(async () => (await autosaved).status()).toBe(200)

    const published = page.waitForResponse((response) => {
      const url = new URL(response.url())

      return (
        url.pathname === `/api/${slugDraftsSlug}/${doc.id}` &&
        !url.searchParams.has('autosave') &&
        response.request().method() === 'PATCH'
      )
    })

    await page.locator('#action-save').click()

    const response = await published
    const query = new URL(response.url()).searchParams

    expect(query.get('branch')).toBe(branchName)
    expect(query.get('locale')).toBe('en')
    expect(response.status()).toBe(200)
    await expect(page.locator('.payload-toast-container')).toContainText('successfully')
    await page.reload()
    await expect(page.locator('#field-title')).toHaveValue('Ready to publish')
    await expect(page.locator('.status')).toContainText('Published')

    const publishedDoc = await payload.find({
      branch: branchName,
      collection: slugDraftsSlug,
      draft: false,
      locale: 'all',
      where: { id: { equals: doc.id } },
    })
    const main = await payload.find({
      branch: 'main',
      collection: slugDraftsSlug,
      draft: true,
      where: { id: { equals: doc.id } },
    })

    expect(publishedDoc.docs[0]).toMatchObject({ _status: { en: 'published', es: 'draft' } })
    expect(main.docs).toHaveLength(0)
  })

  for (const branch of ['main', branchName]) {
    test(`should autosave a title change with an unchanged native slug on ${branch}`, async () => {
      const slugDraftsURL = new AdminUrlUtil(serverURL, slugDraftsSlug)
      const doc = await payload.create({
        collection: slugDraftsSlug,
        data: { code: 'website-code', slug: 'website-page', title: 'Website page' },
      })

      await page.goto(withCurrentBranch({ page, href: slugDraftsURL.list }))
      await switchBranch({ name: branch === 'main' ? 'main' : branchName, page })
      await gotoAndWaitForForm(
        page,
        withCurrentBranch({ page, href: `${slugDraftsURL.edit(doc.id)}?locale=en` }),
      )
      await expect(page.locator('#field-title')).toHaveValue('Website page')

      const autosaved = page.waitForResponse((response) => {
        const url = new URL(response.url())

        return (
          url.pathname === `/api/${slugDraftsSlug}/${doc.id}` &&
          url.searchParams.get('autosave') === 'true' &&
          response.request().method() === 'PATCH'
        )
      })

      await page.locator('#field-title').fill('Updated website page')

      const response = await autosaved

      expect(response.ok()).toBe(true)
      expect(await response.json()).toMatchObject({
        doc: {
          id: doc.id,
          code: 'website-code',
          slug: 'website-page',
          title: 'Updated website page',
        },
      })
      await page.reload()
      await expect(page.locator('#field-title')).toHaveValue('Updated website page')
    })
  }

  for (const collectionSlug of [localizedSlug, slugDraftsSlug] as const) {
    test(`should publish all locales on a branch-only ${collectionSlug} document`, async () => {
      const localizedURL = new AdminUrlUtil(serverURL, collectionSlug)
      const doc = await payload.create({
        branch: branchName,
        collection: collectionSlug,
        data: { title: 'Branch-only English draft' },
        draft: true,
        locale: 'en',
      })

      await payload.update({
        id: doc.id,
        branch: branchName,
        collection: collectionSlug,
        data: { title: 'Borrador solo en la rama' },
        draft: true,
        locale: 'es',
      })

      await page.goto(withCurrentBranch({ page, href: localizedURL.list }))
      await switchBranch({ name: branchName, page })
      await gotoAndWaitForForm(
        page,
        withCurrentBranch({ page, href: `${localizedURL.edit(doc.id)}?locale=en` }),
      )
      await expect(page.locator('#field-title')).toHaveValue('Branch-only English draft')

      const validationRequests: { branch: null | string; locales: string[]; status: number }[] = []
      const recordValidation = (response: Response) => {
        const url = new URL(response.url())

        if (
          url.pathname === `/api/${collectionSlug}/${doc.id}/validate` &&
          response.request().method() === 'POST'
        ) {
          validationRequests.push({
            branch: url.searchParams.get('branch'),
            locales: url.searchParams.getAll('locale'),
            status: response.status(),
          })
        }
      }

      page.on('response', recordValidation)

      try {
        await page.getByRole('button', { name: 'More options: Publish', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Publish all locales', exact: true }).click()

        await expect
          .poll(() => validationRequests)
          .toEqual([
            { branch: branchName, locales: ['en'], status: 200 },
            { branch: branchName, locales: ['es'], status: 200 },
          ])
        await expect(page.locator('.payload-toast-container')).toContainText('successfully')
        await expect
          .poll(async () => {
            const published = await payload.find({
              branch: branchName,
              collection: collectionSlug,
              draft: false,
              fallbackLocale: false,
              locale: 'all',
              where: { id: { equals: doc.id } },
            })

            return published.docs[0]
          })
          .toMatchObject({
            _status: { en: 'published', es: 'published' },
            title: { en: 'Branch-only English draft', es: 'Borrador solo en la rama' },
          })

        await expect
          .poll(async () => {
            const onMain = await payload.find({
              branch: 'main',
              collection: collectionSlug,
              draft: true,
              where: { id: { equals: doc.id } },
            })

            return onMain.docs
          })
          .toHaveLength(0)
      } finally {
        page.off('response', recordValidation)
      }
    })
  }

  test.describe('Drafts saved from the admin panel', () => {
    test.afterEach(async () => {
      const pages = await payload.find({ branch: false, collection: pagesSlug, pagination: false })

      for (const doc of pages.docs) {
        await payload.delete({ id: doc.id, branch: false, collection: pagesSlug }).catch(() => {})
      }
    })

    async function saveDraftOnBranch(title: string) {
      await page.goto(withCurrentBranch({ page, href: pagesURL.create }))
      await switchBranch({ name: branchName, page })

      await page.goto(withCurrentBranch({ page, href: pagesURL.create }))
      await page.locator('#field-title').fill(title)

      const saved = page.waitForResponse(
        (response) =>
          response.url().includes(`/api/${pagesSlug}`) &&
          response.request().method() === 'POST' &&
          response.ok(),
      )

      await page.locator('#action-save-draft').click()
      await saved
    }

    test('should keep a draft saved on a branch off main', async () => {
      await saveDraftOnBranch('Spooky Draft')

      const onMain = await payload.find({ collection: pagesSlug, draft: true, pagination: false })
      const onBranch = await payload.find({
        branch: branchName,
        collection: pagesSlug,
        draft: true,
        pagination: false,
      })

      expect(onMain.docs).toHaveLength(0)
      expect(onBranch.docs.map((doc) => doc.title)).toEqual(['Spooky Draft'])
    })

    test('should list a draft saved on a branch among its changed documents', async () => {
      await saveDraftOnBranch('Spooky Draft')
      await gotoBranchView()

      const row = page.locator('.changed-docs__row').filter({ hasText: 'Spooky Draft' })

      await expect(row).toHaveCount(1)
      await expect(row.locator('.changed-docs__operation')).toContainText('Created')
    })

    // A draft edit never touches the document row, so a diff that reads published
    // state on both sides shows main's own values twice and renders nothing.
    test('should diff the draft values when a branch only drafted its edit', async () => {
      const existing = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Autumn Landing' },
      })

      await payload.update({
        id: existing.id,
        branch: branchName,
        collection: pagesSlug,
        data: { title: 'Halloween Landing' },
        draft: true,
      })

      await gotoBranchView()

      const row = page.locator('.changed-docs__row').filter({ hasText: 'Landing' })
      await row.locator('.changed-docs__toggle').click()

      const diff = row.locator('.changed-docs__diff')

      await expect(diff.locator('.field-diff-label', { hasText: 'Title' })).toBeVisible()
      await expect(diff).toContainText('Autumn')
      await expect(diff).toContainText('Halloween')
    })
  })
})
