import type { Request } from '@playwright/test'

import { expect, test } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config } from './payload-types.js'

import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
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
  try {
    const child = await payload.create({
      collection: foldersSlug,
      data: { title: 'Bulk trash child', [folderFieldName]: parent.id },
      overrideAccess: true,
    })

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator(`tr[data-id="${parent.id}"]`).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    await expect(confirmation).toContainText('trash')
    await expect(
      confirmation.locator('.hierarchy-deletion-dialog__footer #delete-forever'),
    ).toBeVisible()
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
  try {
    for (let index = 0; index < 26; index++) {
      await payload.create({
        collection: foldersSlug,
        data: { title: `Preview child ${index}`, [folderFieldName]: parent.id },
        overrideAccess: true,
      })
    }

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator(`tr[data-id="${parent.id}"]`).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const preview = confirmation.locator('.hierarchy-deletion-warning')
    await expect(preview.locator('.hierarchy-deletion-warning__row')).toHaveCount(26)
    await expect(preview.locator('.hierarchy-deletion-warning__count')).toHaveCount(0)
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
  try {
    const child = await payload.create({
      collection: pagesSlug,
      data: { title: 'Bulk preview child', parent: parent.id },
      overrideAccess: true,
    })

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, pagesSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator(`tr[data-id="${parent.id}"]`).getByRole('checkbox')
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

test('shows a compact hierarchy confirmation with accessible branch toggles', async ({
  page,
}, testInfo) => {
  const parent = await payload.create({
    collection: foldersSlug,
    data: { title: 'Permanent preview folder' },
    overrideAccess: true,
  })
  let childID: number | string | undefined
  const newPreviewRequests: Request[] = []
  const countPreviewRequest = (request: Request) => {
    newPreviewRequests.push(request)
  }
  try {
    const emptyFolder = await payload.create({
      collection: foldersSlug,
      data: { [folderFieldName]: parent.id, title: 'Empty nested folder' },
      overrideAccess: true,
    })
    await payload.update({
      id: emptyFolder.id,
      collection: foldersSlug,
      data: { deletedAt: new Date().toISOString() },
      overrideAccess: true,
    })
    const child = await payload.create({
      collection: localizedPagesSlug,
      data: { [folderFieldName]: parent.id, title: 'About page' },
      overrideAccess: true,
    })
    childID = child.id

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator(`tr[data-id="${parent.id}"]`).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const emptyBranch = confirmation
      .locator('.hierarchy-deletion-warning__item')
      .filter({
        has: page.getByRole('link', { name: /^Empty nested folder/ }),
      })
      .last()
    await expect(emptyBranch).toBeVisible()
    await expect(emptyBranch.locator('.hierarchy-deletion-warning__action-cell')).toHaveText(
      'Status: Trash',
    )
    await expect(emptyBranch.getByRole('button')).toHaveCount(0)
    await expect(emptyBranch.getByText('No documents', { exact: true })).toHaveCount(0)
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
    await expect(confirmation.locator('.hierarchy-deletion-warning__headings')).toHaveCount(0)
    await expect(confirmation.locator('.tree-connectors')).toHaveCount(0)
    await expect(childRow).toHaveAttribute('data-layout', 'floating')
    await expect(childRow).toHaveCSS('min-block-size', '32px')
    await expect(childRow.locator('.hierarchy-deletion-warning__icon')).toHaveCSS(
      'inline-size',
      '24px',
    )
    await expect(childRow.locator('.deletion-page-icon .icon--document')).toHaveAttribute(
      'width',
      '24',
    )
    await expect(childRow.locator('.deletion-page-icon .icon--document')).toBeVisible()
    const collapseParent = confirmation.getByRole('button', {
      name: `Collapse: ${parent.title}`,
      exact: true,
    })
    await expect(collapseParent).toHaveClass(/tree-row__default-toggle/)
    await expect(collapseParent).toHaveAttribute('aria-expanded', 'true')
    await collapseParent.focus()
    await page.keyboard.press('Enter')
    await expect(childRow).toHaveCount(0)
    const expandParent = confirmation.getByRole('button', {
      name: `Expand: ${parent.title}`,
      exact: true,
    })
    await expect(expandParent).toBeFocused()
    await page.keyboard.press('Space')
    await expect(childRow).toBeVisible()
    await expect(collapseParent).toHaveCSS('inline-size', '24px')
    const parentRow = confirmation.locator('.hierarchy-deletion-warning__row').filter({
      has: page.getByRole('button', { name: `Collapse: ${parent.title}`, exact: true }),
    })
    await expect(parentRow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await childRow.hover()
    await expect(childRow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await collapseParent.hover()
    await expect(parentRow).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(collapseParent).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(collapseParent).toHaveCSS('block-size', '24px')
    for (const [selector, expectedOffset] of [
      ['.tree-row__default-toggle', 6],
      ['.hierarchy-deletion-warning__icon', 30],
      ['.hierarchy-deletion-warning__title', 62],
    ] as const) {
      await expect
        .poll(async () => {
          const rowLeft = await parentRow.evaluate(
            (element) => element.getBoundingClientRect().left,
          )
          const contentLeft = await parentRow
            .locator(selector)
            .evaluate((element) => element.getBoundingClientRect().left)
          return Math.abs(contentLeft - rowLeft - expectedOffset)
        })
        .toBeLessThan(1)
    }
    await expect
      .poll(async () => {
        const parentIcon = await parentRow
          .locator('.hierarchy-deletion-warning__icon')
          .evaluate((element) => element.getBoundingClientRect().left)
        const childIcon = await childRow
          .locator('.hierarchy-deletion-warning__icon')
          .evaluate((element) => element.getBoundingClientRect().left)
        return Math.abs(childIcon - parentIcon - 24)
      })
      .toBeLessThan(1)
    await expect
      .poll(async () => {
        const parentLabel = await parentRow
          .locator('.hierarchy-deletion-warning__collection-cell')
          .evaluate((element) => element.getBoundingClientRect().right)
        const childLabel = await childRow
          .locator('.hierarchy-deletion-warning__collection-cell')
          .evaluate((element) => element.getBoundingClientRect().right)
        return Math.abs(parentLabel - childLabel)
      })
      .toBeLessThan(1)

    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText('Trash')
    const html = page.locator('html')
    const hadEnhancedContrast = (await html.getAttribute('data-enhanced-contrast')) !== null
    await html.evaluate((element) => element.setAttribute('data-enhanced-contrast', ''))
    try {
      const scan = await runAxeScan({
        include: ['#hierarchy-list-confirm-delete-many-docs'],
        page,
        testInfo,
      })
      // eslint-disable-next-line payload/no-flaky-assertions -- Axe returns a completed scan snapshot.
      expect(scan.violations).toEqual([])
    } finally {
      await html.evaluate(
        (element, enabled) => element.toggleAttribute('data-enhanced-contrast', enabled),
        hadEnhancedContrast,
      )
    }

    await expect(
      confirmation.getByText(
        'Documents in collections without Trash support are permanently deleted.',
      ),
    ).toBeVisible()

    await page.setViewportSize({ height: 800, width: 390 })
    const preview = confirmation.locator('.hierarchy-deletion-warning')
    const previewScroll = preview.locator('.hierarchy-deletion-warning__scroll')
    await expect(previewScroll).toHaveAttribute('tabindex', '0')
    await expect(previewScroll).toHaveCSS('scrollbar-width', 'thin')
    await expect(preview.getByRole('button', { name: 'Refresh' })).toHaveCount(0)
    await expect
      .poll(() => previewScroll.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1)
    await expect(
      confirmation.locator('.hierarchy-deletion-dialog__footer #delete-forever'),
    ).toBeVisible()
    await expect
      .poll(() => confirmation.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1)
    await previewScroll.evaluate((element) =>
      element.style.setProperty('--accessibility-focus-color', 'rgb(255, 0, 128)'),
    )
    try {
      await previewScroll.focus()
      await expect(previewScroll).toBeFocused()
      await expect(previewScroll).toHaveCSS('outline-color', 'rgb(255, 0, 128)')
    } finally {
      await previewScroll.evaluate((element) =>
        element.style.removeProperty('--accessibility-focus-color'),
      )
    }
    await expect(childRow.getByRole('link', { name: /About page.*Open in new tab/ })).toBeVisible()
    await page.setViewportSize({ height: 800, width: 1280 })

    await expect(
      confirmation.locator('.hierarchy-deletion-dialog__footer #delete-forever'),
    ).toBeVisible()
    await expect(confirmation.locator('.dialog')).toHaveClass(/dialog--medium/)
    await expect(confirmation.locator('.hierarchy-deletion-dialog__body')).toHaveCSS(
      'padding-block',
      '16px',
    )
    await expect(confirmation.getByRole('heading')).toHaveText(`Move “${parent.title}” to trash`)
    await expect(confirmation.locator('.hierarchy-deletion-warning__description')).toHaveText(
      'Preview',
    )
    await expect(confirmation.locator('[data-dialog-action="confirm"]')).toHaveText('Move to trash')
    await expect(confirmation.locator('[data-dialog-action="confirm"]')).toHaveClass(
      /btn--style-destructive/,
    )
    const permanentToggle = confirmation.getByRole('checkbox', {
      name: 'Skip trash and delete permanently',
    })
    await expect(confirmation.locator('.hierarchy-deletion-warning #delete-forever')).toHaveCount(0)
    page.on('request', countPreviewRequest)
    await permanentToggle.focus()
    await page.keyboard.press('Space')
    await expect(permanentToggle).toBeChecked()
    await expect(emptyBranch.locator('.hierarchy-deletion-warning__action')).toHaveText(
      'Permanently Delete',
    )
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText(
      'Permanently Delete',
    )
    await expect(confirmation.locator('[data-dialog-action="confirm"]')).toHaveText('Delete')
    await expect(confirmation.getByRole('heading')).toHaveText(`Delete "${parent.title}"`)
    await expect(confirmation.locator('.hierarchy-deletion-warning__description')).toHaveText(
      'Preview',
    )
    await page.keyboard.press('Space')
    await expect(permanentToggle).not.toBeChecked()
    await expect(childRow.locator('.hierarchy-deletion-warning__action')).toHaveText('Trash')
    await expect(confirmation.getByRole('heading')).toHaveText(`Move “${parent.title}” to trash`)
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
          ).docs[0]?.deletedAt,
      )
      .toBeTruthy()
    await expect(confirmation).toBeHidden()
    await expect
      .poll(
        () =>
          newPreviewRequests.filter(
            (request) =>
              request.method() === 'POST' &&
              request.postData()?.includes('get-hierarchy-deletion-preview'),
          ).length,
      )
      .toBe(0)
  } finally {
    page.off('request', countPreviewRequest)
    if (childID !== undefined) {
      await payload
        .delete({ collection: localizedPagesSlug, id: childID, overrideAccess: true, trash: true })
        .catch(() => {})
    }
    await payload
      .delete({ collection: foldersSlug, id: parent.id, overrideAccess: true, trash: true })
      .catch(() => {})
  }
})

test('refreshes the deletion preview when reopening after a document moves', async ({ page }) => {
  const source = await payload.create({
    collection: foldersSlug,
    data: { title: 'Source folder' },
    overrideAccess: true,
  })
  let destinationID: number | string | undefined
  let documentID: number | string | undefined
  try {
    const destination = await payload.create({
      collection: foldersSlug,
      data: { title: 'Destination folder' },
      overrideAccess: true,
    })
    destinationID = destination.id
    const document = await payload.create({
      collection: localizedPagesSlug,
      data: { [folderFieldName]: source.id, title: 'Moving page' },
      overrideAccess: true,
    })
    documentID = document.id

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).edit(source.id))
    await page.locator('.doc-controls__popup').click()
    await page.locator('.popup__content #action-delete').click()

    const confirmation = page.getByRole('alertdialog', {
      name: `Move “${source.title}” to trash`,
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

    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.locator('.doc-controls__popup').click()
    await page.locator('.popup__content #action-delete').click()
    await expect(confirmation.locator('[data-dialog-action="confirm"]')).toBeEnabled()
    await expect(documentRow).toHaveCount(0)
  } finally {
    if (documentID !== undefined) {
      await payload
        .delete({
          collection: localizedPagesSlug,
          id: documentID,
          overrideAccess: true,
          trash: true,
        })
        .catch(() => {})
    }
    await payload
      .delete({ collection: foldersSlug, id: source.id, overrideAccess: true, trash: true })
      .catch(() => {})
    if (destinationID !== undefined) {
      await payload
        .delete({ collection: foldersSlug, id: destinationID, overrideAccess: true, trash: true })
        .catch(() => {})
    }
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
  let contentID: number | string | undefined
  try {
    const content = await payload.create({
      collection: contentSlug,
      data: { [folderFieldName]: folder.id, title: 'Content without Trash' },
      overrideAccess: true,
    })
    contentID = content.id

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).edit(folder.id))
    await page.locator('.doc-controls__popup').click()
    await page.locator('.popup__content #action-delete').click()

    const confirmation = page.getByRole('alertdialog', {
      name: `Move “${folder.title}” to trash`,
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
    const footerToggle = confirmation.locator('.hierarchy-deletion-dialog__footer #delete-forever')
    await expect(footerToggle).toBeVisible()
    await expect(
      row.locator('.hierarchy-deletion-warning__warning-icon .icon--warning'),
    ).toBeVisible()
    await expect(
      confirmation.locator('.hierarchy-deletion-warning__notice .icon--warning'),
    ).toBeVisible()
    await expect(row.locator('.hierarchy-deletion-warning__warning-icon')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    const initialDialogHeight = await confirmation.evaluate(
      (element) => element.getBoundingClientRect().height,
    )
    await footerToggle.check()
    const permanentConfirmation = page.getByRole('alertdialog', {
      name: `Delete "${folder.title}"`,
    })
    await expect(
      permanentConfirmation.locator(
        '.hierarchy-deletion-warning__row .hierarchy-deletion-warning__warning-icon',
      ),
    ).toHaveCount(0)
    await expect(permanentConfirmation.locator('.hierarchy-deletion-warning__notice')).toHaveText(
      'Documents in collections without Trash support are permanently deleted.',
    )
    await expect(
      permanentConfirmation.locator('.hierarchy-deletion-warning__notice .icon--trash'),
    ).toHaveCount(0)
    await expect(
      permanentConfirmation.locator('.hierarchy-deletion-warning__notice .icon--warning'),
    ).toBeVisible()
    await expect
      .poll(async () =>
        Math.abs(
          (await permanentConfirmation.evaluate(
            (element) => element.getBoundingClientRect().height,
          )) - initialDialogHeight,
        ),
      )
      .toBeLessThan(1)
    await expect(permanentConfirmation.locator('[data-dialog-action="confirm"]')).toHaveText(
      'Delete',
    )
    await permanentConfirmation
      .locator('.hierarchy-deletion-dialog__footer #delete-forever')
      .uncheck()
    await expect(confirmation.locator('.hierarchy-deletion-warning__notice')).toHaveText(
      'Documents in collections without Trash support are permanently deleted.',
    )
    await expect(
      confirmation.locator('.hierarchy-deletion-warning__notice .icon--warning'),
    ).toBeVisible()
    await expect(
      confirmation.locator('.hierarchy-deletion-warning__notice .icon--trash'),
    ).toHaveCount(0)
  } finally {
    await payload
      .delete({ collection: foldersSlug, id: folder.id, overrideAccess: true, trash: true })
      .catch(() => {})
    if (contentID !== undefined) {
      await payload
        .delete({ collection: contentSlug, id: contentID, overrideAccess: true })
        .catch(() => {})
    }
  }
})

test('keeps the preview height stable while loading, loaded, or failed', async ({ page }) => {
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
  let failPreview = false

  await page.route('**/*', async (route) => {
    const request = route.request()
    if (
      request.method() === 'POST' &&
      request.postData()?.includes('get-hierarchy-deletion-preview')
    ) {
      interceptedPreviews += 1
      await blockedPreview
      if (failPreview) {
        await route.abort().catch(() => {})
      } else {
        await route.continue()
      }
      return
    }
    await route.continue()
  })

  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    const rowCheckbox = page.locator(`tr[data-id="${folder.id}"]`).getByRole('checkbox')
    await expect(rowCheckbox).toBeEnabled()
    await rowCheckbox.check()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const confirmButton = confirmation.locator('[data-dialog-action="confirm"]')
    const preview = confirmation.locator('.hierarchy-deletion-warning__scroll')
    const panel = confirmation.locator('.hierarchy-deletion-warning__table')
    const skeletons = confirmation.locator('.hierarchy-deletion-warning__skeleton-row')
    await expect.poll(() => interceptedPreviews).toBeGreaterThan(0)
    await expect(confirmButton).toBeDisabled()
    await expect(preview).toHaveAttribute('aria-busy', 'true')
    await expect(preview).toHaveCSS('overflow-y', 'clip')
    await expect(panel).toHaveCSS('block-size', '234px')
    await expect(preview).toHaveCSS('padding-block', '4px')
    await expect(skeletons).toHaveCount(7)
    await expect(
      confirmation.locator('.hierarchy-deletion-warning__loading [role="status"]'),
    ).toHaveText('Loading')
    await expect(skeletons.first().locator('.shimmer-effect__shine').first()).toHaveCSS(
      'animation-name',
      'none',
    )
    const loadingModalHeight = await confirmation.evaluate(
      (element) => element.getBoundingClientRect().height,
    )

    releasePreview()
    await expect(skeletons).toHaveCount(0)
    await expect(preview).toHaveAttribute('aria-busy', 'false')
    await expect(preview).toHaveCSS('overflow-y', 'auto')
    await expect(preview.getByText('No documents', { exact: true })).toHaveCount(0)
    await expect(preview.getByRole('button')).toHaveCount(0)
    await expect(
      confirmation.getByRole('link', { name: /Preview gate folder.*Open in new tab/ }),
    ).toBeVisible()
    await expect(confirmButton).toBeEnabled()
    await expect(panel).toHaveCSS('block-size', '234px')
    await expect(preview).toHaveCSS('padding-block', '4px')
    await expect
      .poll(async () =>
        Math.abs(
          (await confirmation.evaluate((element) => element.getBoundingClientRect().height)) -
            loadingModalHeight,
        ),
      )
      .toBeLessThan(1)

    failPreview = true
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(confirmation.locator('.hierarchy-deletion-warning__status > span')).toHaveText(
      'An unknown error has occurred.',
    )
    await expect(confirmButton).toBeDisabled()
    await expect(panel).toHaveCSS('block-size', '234px')
    await expect(preview).toHaveCSS('padding-block', '4px')
    await expect
      .poll(async () =>
        Math.abs(
          (await confirmation.evaluate((element) => element.getBoundingClientRect().height)) -
            loadingModalHeight,
        ),
      )
      .toBeLessThan(1)
    failPreview = false
    await expect(confirmation.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0)
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(confirmButton).toBeEnabled()
    await expect(confirmation.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0)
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

test('can permanently delete a folder and its descendants alongside a non-trashable selection', async ({
  page,
}) => {
  const root = await payload.create({
    collection: foldersSlug,
    data: { title: 'Selection root' },
    overrideAccess: true,
  })
  let contentID: number | string | undefined
  try {
    const folder = await payload.create({
      collection: foldersSlug,
      data: { [folderFieldName]: root.id, title: 'Selected folder' },
      overrideAccess: true,
    })
    const child = await payload.create({
      collection: foldersSlug,
      data: { [folderFieldName]: folder.id, title: 'Nested folder' },
      overrideAccess: true,
    })
    const content = await payload.create({
      collection: contentSlug,
      data: { [folderFieldName]: root.id, title: 'Selected notes' },
      overrideAccess: true,
    })
    contentID = content.id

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
    await expect(confirmation.locator('[data-dialog-action="confirm"]')).toHaveText('Move to trash')
    await expect(confirmation.locator('.hierarchy-deletion-warning__notice')).toHaveText(
      'Documents in collections without Trash support are permanently deleted.',
    )
    const preview = confirmation.locator('.hierarchy-deletion-warning')
    await expect(preview.getByText(folder.title)).toBeVisible()
    await expect(preview.getByText(content.title)).toBeVisible()
    const toggle = confirmation.getByRole('checkbox', { name: 'Skip trash and delete permanently' })
    await expect(toggle).toBeVisible()
    await expect(toggle).not.toBeChecked()
    await expect(
      preview.locator('.hierarchy-deletion-warning__row', {
        hasText: folder.title,
      }),
    ).toContainText('Trash')
    await expect(
      preview.locator('.hierarchy-deletion-warning__row', {
        hasText: content.title,
      }),
    ).toContainText('Delete')
    const actions = preview.locator('.hierarchy-deletion-warning__action')
    await expect(actions).toHaveText(['Trash', 'Trash', 'Permanently Delete'])
    await toggle.focus()
    await page.keyboard.press('Space')
    await expect(actions).toHaveText(Array(3).fill('Permanently Delete'))
    const confirm = confirmation.locator('[data-dialog-action="confirm"]')
    await expect(confirm).toHaveText('Delete')
    await confirm.click()
    await expect(confirmation).toBeHidden()
    await expect
      .poll(
        async () =>
          (
            await payload.find({
              collection: foldersSlug,
              trash: true,
              where: { id: { in: [folder.id, child.id] } },
            })
          ).docs,
      )
      .toHaveLength(0)
    await expect
      .poll(
        async () =>
          (
            await payload.find({
              collection: contentSlug,
              where: { id: { equals: content.id } },
            })
          ).docs,
      )
      .toHaveLength(0)
  } finally {
    await payload
      .delete({ collection: foldersSlug, id: root.id, overrideAccess: true, trash: true })
      .catch(() => {})
    if (contentID !== undefined) {
      await payload
        .delete({ collection: contentSlug, id: contentID, overrideAccess: true })
        .catch(() => {})
    }
  }
})

test('fits seven preview rows without scrolling and scrolls for an eighth', async ({ page }) => {
  const folder = await payload.create({
    collection: foldersSlug,
    data: { title: 'Seven-row preview' },
    overrideAccess: true,
  })

  try {
    for (let index = 0; index < 6; index++) {
      await payload.create({
        collection: contentSlug,
        data: { [folderFieldName]: folder.id, title: `Preview document ${index + 1}` },
        overrideAccess: true,
      })
    }

    await initPage({ page, serverURL })
    await page.goto(new AdminUrlUtil(serverURL, foldersSlug).hierarchy)
    await expect(async () => {
      const checkbox = page.locator(`tr[data-id="${folder.id}"]`).getByRole('checkbox')
      await checkbox.uncheck()
      await checkbox.check()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()
    }).toPass()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()

    const confirmation = page.locator('#hierarchy-list-confirm-delete-many-docs')
    const rows = confirmation.locator('.hierarchy-deletion-warning__row')
    const scroll = confirmation.locator('.hierarchy-deletion-warning__scroll')
    await expect(rows).toHaveCount(7)
    await expect
      .poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight))
      .toBe(0)

    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
    await payload.create({
      collection: contentSlug,
      data: { [folderFieldName]: folder.id, title: 'Eighth preview row' },
      overrideAccess: true,
    })
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(rows).toHaveCount(8)
    await expect
      .poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight))
      .toBeGreaterThan(0)
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
  } finally {
    await payload
      .delete({ collection: foldersSlug, id: folder.id, overrideAccess: true, trash: true })
      .catch(() => {})
  }
})
