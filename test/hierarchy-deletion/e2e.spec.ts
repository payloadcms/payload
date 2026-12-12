import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { TEST_TIMEOUT_LONG } from '../playwright.config.js'
import {
  contentSlug,
  folderFieldName,
  foldersSlug,
  localizedPagesSlug,
  pagesSlug,
} from './shared.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

let payload: PayloadTestSDK<Config>
let serverURL: string

test.beforeAll(async ({}, testInfo) => {
  testInfo.setTimeout(TEST_TIMEOUT_LONG)
  ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
  const existingUsers = await payload.find({
    collection: 'users',
    overrideAccess: true,
    where: { email: { equals: 'dev@payloadcms.com' } },
  })
  if (existingUsers.docs.length === 0) {
    await payload.create({
      collection: 'users',
      data: { email: 'dev@payloadcms.com', password: 'test' },
      overrideAccess: true,
    })
  }
})

test('bulk deleting a hierarchy item trashes it and its descendants', async ({ page }) => {
  const parent = await payload.create({
    collection: foldersSlug,
    data: { title: 'Bulk trash parent' },
    overrideAccess: true,
  })
  const child = await payload.create({
    collection: foldersSlug,
    data: { title: 'Bulk trash child', [folderFieldName]: parent.id },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    await expect(confirmation).toContainText('trash')
    await expect(confirmation.locator('#delete-forever')).toBeVisible()
    await confirmation.locator('[data-dialog-action="confirm"]').click()

    await expect
      .poll(
        async () =>
          (
            await payload.findByID({
              collection: foldersSlug,
              id: parent.id,
              trash: true,
            })
          ).deletedAt,
      )
      .toBeTruthy()
    await expect
      .poll(
        async () =>
          (
            await payload.findByID({
              collection: foldersSlug,
              id: child.id,
              trash: true,
            })
          ).deletedAt,
      )
      .toBeTruthy()
  } finally {
    await payload
      .delete({
        collection: foldersSlug,
        id: parent.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
  }
})

test('shows when additional affected documents are omitted from the preview', async ({ page }) => {
  const parent = await payload.create({
    collection: foldersSlug,
    data: { title: 'Preview limit parent' },
    overrideAccess: true,
  })
  for (let index = 0; index < 26; index++) {
    await payload.create({
      collection: foldersSlug,
      data: { title: `Preview child ${index}`, [folderFieldName]: parent.id },
      overrideAccess: true,
    })
  }

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const preview = confirmation.locator('.hierarchy-deletion-warning')
    await expect(preview.locator('.hierarchy-deletion-warning__row')).toHaveCount(26)
    await expect(preview.getByText('Showing 26 documents')).toBeVisible()
    await expect(preview.getByText('More documents not shown')).toBeVisible()
    await expect(
      confirmation.getByText(
        'Documents in collections without Trash support are permanently deleted.',
      ),
    ).toBeVisible()
  } finally {
    await payload
      .delete({
        collection: foldersSlug,
        id: parent.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
  }
})

test('bulk deleting a hierarchy page previews and trashes its descendants', async ({ page }) => {
  const parent = await payload.create({
    collection: pagesSlug,
    data: { title: 'Bulk preview parent' },
    overrideAccess: true,
  })
  const child = await payload.create({
    collection: pagesSlug,
    data: { title: 'Bulk preview child', parent: parent.id },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, pagesSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    await expect(
      confirmation.locator('.hierarchy-deletion-warning__title', {
        hasText: child.title,
      }),
    ).toBeVisible()
    await confirmation.locator('[data-dialog-action="confirm"]').click()
    await expect
      .poll(
        async () =>
          (
            await payload.findByID({
              collection: pagesSlug,
              id: child.id,
              trash: true,
            })
          ).deletedAt,
      )
      .toBeTruthy()
  } finally {
    await payload
      .delete({
        collection: pagesSlug,
        id: parent.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
  }
})

test('switches between prefetched deletion previews without another request', async ({ page }) => {
  const parent = await payload.create({
    collection: foldersSlug,
    data: { title: 'Permanent preview folder' },
    overrideAccess: true,
  })
  const child = await payload.create({
    collection: localizedPagesSlug,
    data: { [folderFieldName]: parent.id, title: 'About page' },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator('tr', { hasText: parent.title }).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    await expect(
      confirmation.getByRole('link', {
        name: /Permanent preview folder.*Open in new tab/,
      }),
    ).toHaveAttribute(
      'href',
      `/admin/collections/${foldersSlug}?${folderFieldName}=${parent.id}&view=hierarchy`,
    )
    const childRow = confirmation.locator('.hierarchy-deletion-warning__row', {
      hasText: child.title,
    })
    const childLink = childRow.getByRole('link', {
      name: /About page.*Open in new tab/,
    })
    await expect(childLink).toHaveAttribute(
      'href',
      `/admin/collections/${localizedPagesSlug}?parent=${child.id}&view=hierarchy`,
    )
    const [documentTab] = await Promise.all([page.waitForEvent('popup'), childLink.click()])
    await expect(documentTab).toHaveURL(
      new RegExp(`/admin/collections/${localizedPagesSlug}\\?parent=${child.id}&view=hierarchy$`),
    )
    await expect(documentTab.getByRole('heading', { name: child.title, exact: true })).toBeVisible()
    await documentTab.close()
    await expect(confirmation).toBeVisible()
    const headings = confirmation.locator('.hierarchy-deletion-warning__headings')
    await expect(headings.getByText('Document', { exact: true })).toBeVisible()
    await expect(headings.getByText('Collection', { exact: true })).toBeVisible()
    await expect(headings.getByText('Actions', { exact: true })).toBeVisible()
    await expect
      .poll(async () => {
        const documentHeadingLeft = await headings
          .getByText('Document', { exact: true })
          .evaluate((element) => element.getBoundingClientRect().left)
        const iconLeft = await confirmation
          .locator('.hierarchy-deletion-warning__icon')
          .first()
          .evaluate((element) => element.getBoundingClientRect().left)
        return Math.abs(documentHeadingLeft - iconLeft)
      })
      .toBeLessThan(1)
    await expect(childRow.locator('.deletion-page-icon .icon--document')).toBeVisible()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText('Trash')
    await expect(
      confirmation.getByText(
        'Documents in collections without Trash support are permanently deleted.',
      ),
    ).toBeVisible()

    await page.setViewportSize({ height: 800, width: 390 })
    const preview = confirmation.locator('.hierarchy-deletion-warning')
    const previewScroll = preview.locator('.hierarchy-deletion-warning__scroll')
    const refreshButton = preview.getByRole('button', { name: 'Refresh' })
    await expect(headings).toBeVisible()
    await expect(previewScroll).toHaveAttribute('tabindex', '0')
    await expect(previewScroll).toHaveCSS('scrollbar-width', 'thin')
    await expect(refreshButton).toBeVisible()
    await expect
      .poll(() =>
        refreshButton.evaluate((element) => element.getBoundingClientRect().right <= innerWidth),
      )
      .toBe(true)
    await expect
      .poll(() => previewScroll.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeGreaterThan(0)
    const refreshButtonLeft = await refreshButton.evaluate(
      (element) => element.getBoundingClientRect().left,
    )
    await previewScroll.focus()
    await expect
      .poll(() =>
        previewScroll.evaluate((element) => {
          element.scrollLeft = element.scrollWidth
          return element.scrollLeft
        }),
      )
      .toBeGreaterThan(0)
    await expect
      .poll(() => refreshButton.evaluate((element) => element.getBoundingClientRect().left))
      .toBe(refreshButtonLeft)
    await page.setViewportSize({ height: 800, width: 1280 })

    const skipTrashCheckbox = confirmation.locator('#delete-forever')
    const skipTrashRow = confirmation.locator('.checkbox-input')
    await expect(skipTrashRow.locator('label')).toHaveText('Skip trash and delete permanently')
    await expect(skipTrashRow).toHaveCSS('cursor', 'default')
    await expect(skipTrashCheckbox).toHaveCSS('cursor', 'pointer')
    await expect(skipTrashRow.locator('label')).toHaveCSS('cursor', 'pointer')

    const anotherPreviewRequest = page
      .waitForRequest((request) => request.method() === 'POST', {
        timeout: 1000,
      })
      .then(
        () => true,
        () => false,
      )

    await confirmation.locator('#delete-forever').check()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText(
      'Permanently Delete',
    )
    await confirmation.locator('#delete-forever').uncheck()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText('Trash')
    await confirmation.locator('#delete-forever').check()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText(
      'Permanently Delete',
    )
    await expect.poll(() => anotherPreviewRequest).toBe(false)

    await confirmation.locator('[data-dialog-action="confirm"]').click()
    await expect
      .poll(
        async () =>
          (
            await payload.find({
              collection: localizedPagesSlug,
              trash: true,
              where: { id: { equals: child.id } },
            })
          ).docs.length,
      )
      .toBe(0)
  } finally {
    await payload
      .delete({
        collection: localizedPagesSlug,
        id: child.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
    await payload
      .delete({
        collection: foldersSlug,
        id: parent.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
  }
})

test('refreshes the deletion preview after a document moves to another folder', async ({
  page,
}) => {
  const source = await payload.create({
    collection: foldersSlug,
    data: { title: 'Source folder' },
    overrideAccess: true,
  })
  const destination = await payload.create({
    collection: foldersSlug,
    data: { title: 'Destination folder' },
    overrideAccess: true,
  })
  const document = await payload.create({
    collection: localizedPagesSlug,
    data: { [folderFieldName]: source.id, title: 'Moving page' },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).edit(source.id))
    await page.locator('.doc-controls__popup').click()
    await page.locator('.popup__content #action-delete').click()

    const confirmation = page.getByRole('alertdialog', {
      name: 'Confirm deletion',
    })
    const documentRow = confirmation.locator('.hierarchy-deletion-warning__row', {
      hasText: document.title,
    })
    await expect(documentRow).toBeVisible()

    await payload.update({
      id: document.id,
      collection: localizedPagesSlug,
      data: { [folderFieldName]: destination.id },
      overrideAccess: true,
    })
    await expect(documentRow).toBeVisible()

    await confirmation.getByRole('button', { name: 'Refresh' }).click()
    await expect(documentRow).toHaveCount(0)
    await expect(confirmation.locator('[data-dialog-action="confirm"]')).toBeEnabled()
  } finally {
    await payload
      .delete({
        collection: localizedPagesSlug,
        id: document.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
    await payload
      .delete({
        collection: foldersSlug,
        id: source.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
    await payload
      .delete({
        collection: foldersSlug,
        id: destination.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
  }
})

test('explains why assigned content is deleted permanently when Trash is unavailable', async ({
  page,
}) => {
  const folder = await payload.create({
    collection: foldersSlug,
    data: { title: 'Folder with content' },
    overrideAccess: true,
  })
  const content = await payload.create({
    collection: contentSlug,
    data: { [folderFieldName]: folder.id, title: 'Content without Trash' },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).edit(folder.id))
    await page.locator('.doc-controls__popup').click()
    await page.locator('.popup__content #action-delete').click()

    const confirmation = page.getByRole('alertdialog', {
      name: 'Confirm deletion',
    })
    const row = confirmation.locator('.hierarchy-deletion-warning__row', {
      hasText: content.title,
    })
    await expect(row.locator('.hierarchy-deletion-warning__action')).toHaveText(
      'Permanently Delete',
    )
    await expect(
      confirmation.getByText(
        'Documents in collections without Trash support are permanently deleted.',
      ),
    ).toBeVisible()
    await expect(confirmation.locator('.checkbox-input label')).toHaveText(
      'Skip trash and delete permanently',
    )

    await confirmation.locator('#delete-forever').check()
    await expect(
      confirmation.getByText(
        'Documents in collections without Trash support are permanently deleted.',
      ),
    ).toHaveCount(0)
  } finally {
    await payload
      .delete({
        collection: foldersSlug,
        id: folder.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
    await payload
      .delete({ collection: contentSlug, id: content.id, overrideAccess: true })
      .catch(() => {})
  }
})

test('keeps confirmation disabled while the deletion preview loads or fails', async ({ page }) => {
  const folder = await payload.create({
    collection: foldersSlug,
    data: { title: 'Preview gate folder' },
    overrideAccess: true,
  })
  let releasePreview: () => void = () => {}
  const blockedPreview = new Promise<void>((resolve) => {
    releasePreview = resolve
  })
  let interceptedPreviews = 0

  await page.route('**/*', async (route) => {
    const request = route.request()
    if (
      request.method() === 'POST' &&
      request.postData()?.includes('get-hierarchy-deletion-preview')
    ) {
      interceptedPreviews += 1
      await blockedPreview
      await route.abort().catch(() => {})
      return
    }
    await route.continue()
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    const rowCheckbox = page.locator(`tr[data-id="${folder.id}"]`).getByRole('checkbox')
    await expect(rowCheckbox).toBeEnabled()
    await rowCheckbox.check()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const confirmButton = confirmation.locator('[data-dialog-action="confirm"]')
    await expect.poll(() => interceptedPreviews).toBeGreaterThan(0)
    await expect(confirmButton).toBeDisabled()

    releasePreview()
    await expect(confirmation.locator('.hierarchy-deletion-warning__status')).toHaveText(
      'An unknown error has occurred.',
    )
    await expect(confirmButton).toBeDisabled()
  } finally {
    releasePreview()
    await page.unroute('**/*').catch(() => {})
    await payload
      .delete({
        collection: foldersSlug,
        id: folder.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
  }
})

test('shows an unrelated selected document alongside a selected folder', async ({ page }) => {
  const root = await payload.create({
    collection: foldersSlug,
    data: { title: 'Selection root' },
    overrideAccess: true,
  })
  const folder = await payload.create({
    collection: foldersSlug,
    data: { [folderFieldName]: root.id, title: 'Selected folder' },
    overrideAccess: true,
  })
  const content = await payload.create({
    collection: contentSlug,
    data: { [folderFieldName]: root.id, title: 'Selected notes' },
    overrideAccess: true,
  })

  try {
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await page.getByRole('link', { name: root.title }).click()
    await page.locator('tr', { hasText: folder.title }).getByRole('checkbox').check()
    await page
      .locator('tr', {
        has: page.getByRole('link', { name: String(content.id), exact: true }),
      })
      .getByRole('checkbox')
      .check()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const preview = confirmation.locator('.hierarchy-deletion-warning')
    await expect(preview.getByText(folder.title)).toBeVisible()
    await expect(preview.getByText(content.title)).toBeVisible()
    await expect(
      preview.locator('.hierarchy-deletion-warning__row', {
        hasText: folder.title,
      }),
    ).toContainText('Delete')
    await expect(
      preview.locator('.hierarchy-deletion-warning__row', {
        hasText: content.title,
      }),
    ).toContainText('Delete')
  } finally {
    await payload
      .delete({
        collection: foldersSlug,
        id: root.id,
        overrideAccess: true,
        trash: true,
      })
      .catch(() => {})
    await payload
      .delete({ collection: contentSlug, id: content.id, overrideAccess: true })
      .catch(() => {})
  }
})
