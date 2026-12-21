/**
 * TODO: Versions, 3 separate collections
 * - drafts
 *  - save draft before publishing
 *  - publish immediately
 *  - validation should be skipped when creating a draft
 *
 * - autosave
 * - versions (no drafts)
 *  - version control shown
 *  - assert version counts increment
 *  - navigate to versions
 *  - versions view accurately shows number of versions
 *  - compare
 *    - iterable
 *    - nested
 *    - relationship
 *    - select w/ i18n options (label: { en: 'example', ... })
 *    - tabs
 *    - text
 *    - richtext
 *  - specify locales to show
 */

import type { BrowserContext, Dialog, Locator, Page } from '@playwright/test'
import type { TypeWithID } from 'payload'

import { expect, test } from '@playwright/test'
import mongoose from 'mongoose'
import path from 'path'
import { formatAdminURL, wait } from 'payload/shared'
import { fileURLToPath } from 'url'

import type { PayloadTestSDK } from '../__helpers/shared/sdk/index.js'
import type { Config, Diff } from './payload-types.js'

import { assertNetworkRequests } from '../__helpers/e2e/assertNetworkRequests.js'
import { checkFocusIndicators } from '../__helpers/e2e/checkFocusIndicators.js'
import { expectScreenshot } from '../__helpers/e2e/expectScreenshot.js'
import {
  changeLocale,
  exactText,
  getRoutes,
  openDocDrawer,
  saveDocAndAssert,
  waitForFormReady,
  // throttleTest,
} from '../__helpers/e2e/helpers.js'
import { navigateToDiffVersionView as _navigateToDiffVersionView } from '../__helpers/e2e/navigateToDiffVersionView.js'
import { openDocControls } from '../__helpers/e2e/openDocControls.js'
import { runAxeScan } from '../__helpers/e2e/runAxeScan.js'
import { getSelectMenu } from '../__helpers/e2e/selectInput.js'
import { visual } from '../__helpers/e2e/visual.js'
import { waitForAutoSaveToRunAndComplete } from '../__helpers/e2e/waitForAutoSaveToRunAndComplete.js'
import { AdminUrlUtil } from '../__helpers/shared/adminUrlUtil.js'
import { reInitializeDB } from '../__helpers/shared/clearAndSeed/reInitializeDB.js'
import { initPayloadE2ENoConfig } from '../__helpers/shared/initPayloadE2ENoConfig.js'
import { ensureCompilationIsDone } from '../__setup/e2e/ensureCompilationIsDone.js'
import { initPage } from '../__setup/e2e/initPage.js'
import { postsCollectionSlug } from '../admin/slugs.js'
import { POLL_TOPASS_TIMEOUT, TEST_TIMEOUT_LONG } from '../playwright.config.js'
import { draftWithCustomUnpublishSlug } from './collections/DraftsWithCustomUnpublish.js'
import { BASE_PATH } from './shared.js'
import {
  autosaveCollectionSlug,
  autoSaveGlobalSlug,
  autosaveWithDraftButtonGlobal,
  autosaveWithDraftButtonSlug,
  autosaveWithDraftValidateSlug,
  autosaveWithoutLocalizationGlobalSlug,
  autosaveWithVirtualSlug,
  customIDSlug,
  diffCollectionSlug,
  disablePublishGlobalSlug,
  disablePublishSlug,
  draftCollectionSlug,
  draftGlobalSlug,
  draftsNoReadVersionsSlug,
  draftWithChangeHookCollectionSlug,
  draftWithMaxCollectionSlug,
  draftWithMaxGlobalSlug,
  draftWithUploadCollectionSlug,
  draftWithValidateCollectionSlug,
  errorOnUnpublishSlug,
  localizedCollectionSlug,
  localizedGlobalSlug,
  postCollectionSlug,
  restoreAccessCollectionSlug,
  simpleDraftGlobalSlug,
  textCollectionSlug,
  versionCollectionSlug,
} from './slugs.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
process.env.NEXT_BASE_PATH = BASE_PATH

const { beforeAll, beforeEach, describe } = test

let payload: PayloadTestSDK<Config>
let context: BrowserContext

const londonTimezone = 'Europe/London'

describe('Versions', () => {
  let page: Page
  let url: AdminUrlUtil
  let serverURL: string
  let autosaveURL: AdminUrlUtil
  let autosaveWithDraftButtonURL: AdminUrlUtil
  let autosaveWithDraftValidateURL: AdminUrlUtil
  let autosaveWithVirtualURL: AdminUrlUtil
  let draftWithValidateURL: AdminUrlUtil
  let draftWithChangeHookURL: AdminUrlUtil
  let disablePublishURL: AdminUrlUtil
  let customIDURL: AdminUrlUtil
  let postURL: AdminUrlUtil
  let errorOnUnpublishURL: AdminUrlUtil
  let draftsNoReadVersionsURL: AdminUrlUtil
  let versionURL: AdminUrlUtil
  let adminRoute: string

  beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(TEST_TIMEOUT_LONG)
    ;({ payload, serverURL } = await initPayloadE2ENoConfig<Config>({ dirname }))
    context = await browser.newContext()
    ;({ page } = await initPage({ context, serverURL }))

    const {
      routes: { admin: adminRouteFromConfig },
    } = getRoutes({})
    adminRoute = adminRouteFromConfig
  })

  beforeEach(async () => {
    // await throttleTest({
    //   page,
    //   context,
    //   delay: 'Fast 4G',
    // })

    await reInitializeDB({
      serverURL,
    })

    await ensureCompilationIsDone({ page, serverURL })
  })

  describe('Restore historical content', () => {
    for (const entity of ['collection'] as Array<'collection' | 'global'>) {
      for (const historicalStatus of ['draft', 'published', 'mixed'] as const) {
        test(`should restore a historical ${historicalStatus} localized ${entity} as drafts without changing live content`, async () => {
          const field = entity === 'collection' ? 'text' : 'title'
          const slug = entity === 'collection' ? localizedCollectionSlug : localizedGlobalSlug
          const enStatus = historicalStatus === 'published' ? 'published' : 'draft'
          let id: number | string = ''

          if (entity === 'collection') {
            const doc = await payload.create({
              collection: localizedCollectionSlug,
              data: { _status: enStatus, text: 'Historical en' },
              draft: enStatus === 'draft',
              locale: 'en',
              overrideAccess: true,
            })

            id = doc.id
          } else {
            await updateLocalizedContent({
              apiURL: formatAdminURL({
                apiRoute: '/api',
                path: `/globals/${localizedGlobalSlug}`,
                serverURL,
              }),
              entity,
              page,
              data: { _status: enStatus, title: 'Historical en' },
              draft: enStatus === 'draft',
              locale: 'en',
            })
          }

          const entityPath: `/${string}` =
            entity === 'collection' ? `/${slug}/${id}` : `/globals/${slug}`
          const apiURL = formatAdminURL({ apiRoute: '/api', path: entityPath, serverURL })
          const editorURL = formatAdminURL({
            adminRoute: '/admin',
            path: entity === 'collection' ? `/collections/${slug}/${id}` : `/globals/${slug}`,
            serverURL,
          })

          for (const locale of ['de', 'es'] as const) {
            const status = historicalStatus === 'draft' ? 'draft' : 'published'

            await updateLocalizedContent({
              apiURL,
              data: { _status: status, [field]: `Historical ${locale}` },
              draft: status === 'draft',
              entity,
              locale,
              page,
            })
          }

          const versionsURL = formatAdminURL({
            apiRoute: '/api',
            path: entity === 'collection' ? `/${slug}/versions` : `/globals/${slug}/versions`,
            serverURL,
          })
          const versionsResponse = await page.request.get(versionsURL, {
            params: {
              limit: 1,
              locale: 'all',
              sort: '-updatedAt',
              ...(entity === 'collection' ? { 'where[parent][equals]': String(id) } : {}),
            },
          })

          await expect(versionsResponse).toBeOK()

          const { docs } = await versionsResponse.json()
          const version = docs[0]

          expect(version.version._status).toEqual({
            de: historicalStatus === 'draft' ? 'draft' : 'published',
            en: enStatus,
            es: historicalStatus === 'draft' ? 'draft' : 'published',
          })

          for (const locale of ['en', 'de', 'es'] as const) {
            await updateLocalizedContent({
              apiURL,
              data: { _status: 'published', [field]: `Current ${locale}` },
              entity,
              locale,
              page,
            })
          }

          await updateLocalizedContent({
            apiURL,
            data: { _status: 'draft' },
            entity,
            locale: 'es',
            page,
          })

          const publishedResponse = await page.request.get(apiURL, {
            params: { draft: false, locale: 'all' },
          })

          await expect(publishedResponse).toBeOK()

          const publishedBefore = await publishedResponse.json()

          expect(publishedBefore._status).toEqual({ de: 'published', en: 'published', es: 'draft' })

          await page.goto(`${editorURL}/versions/${version.id}`)

          const restore = page.getByRole('button', { name: 'Restore as draft', exact: true })

          await expect(restore).toBeVisible()
          await expect(page.locator('.restore-version button')).toHaveCount(1)
          await restore.click()

          const dialog = page.getByRole('dialog', { name: 'Restore as draft', exact: true })

          await expect(dialog).toContainText('across all locales')
          await expect(dialog).toContainText('Published content will remain unchanged')
          await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
          await page.waitForURL(editorURL)
          await expect(page.locator(`#field-${field}`)).toHaveValue('Historical en')

          const restoredResponse = await page.request.get(apiURL, {
            params: { draft: true, locale: 'all' },
          })

          await expect(restoredResponse).toBeOK()

          const restoredDraft = await restoredResponse.json()
          const liveResponse = await page.request.get(apiURL, {
            params: { draft: false, locale: 'all' },
          })

          await expect(liveResponse).toBeOK()
          expect(restoredDraft[field]).toEqual({
            de: 'Historical de',
            en: 'Historical en',
            es: 'Historical es',
          })
          expect(restoredDraft._status).toEqual({ de: 'draft', en: 'draft', es: 'draft' })
          expect(await liveResponse.json()).toEqual(publishedBefore)

          if (historicalStatus === 'published') {
            await waitForFormReady(page)
            await saveDocAndAssert(page)

            const publishedLocaleResponse = await page.request.get(apiURL, {
              params: { draft: false, locale: 'en' },
            })
            const publishedLocale = await publishedLocaleResponse.json()

            expect(publishedLocale[field]).toBe('Historical en')
            expect(publishedLocale._status).toBe('published')
          }
        })
      }
    }

    test('should restore a historical published scalar collection as a draft', async () => {
      const doc = await payload.create({
        collection: restoreAccessCollectionSlug,
        data: { _status: 'published', title: 'Historical' },
        overrideAccess: true,
      })
      const { docs } = await payload.findVersions({
        collection: restoreAccessCollectionSlug,
        limit: 1,
        sort: '-updatedAt',
        overrideAccess: true,
        where: { parent: { equals: doc.id } },
      })

      await payload.update({
        id: doc.id,
        collection: restoreAccessCollectionSlug,
        data: { _status: 'published', title: 'Current' },
        overrideAccess: true,
      })

      const editorURL = `${serverURL}/admin/collections/${restoreAccessCollectionSlug}/${doc.id}`

      await page.goto(`${editorURL}/versions/${docs[0]!.id}`)
      await page.getByRole('button', { name: 'Restore as draft', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
      await page.waitForURL(editorURL)
      await expect(page.locator('#field-title')).toHaveValue('Historical')

      const live = await page.request.get(
        `${serverURL}/api/${restoreAccessCollectionSlug}/${doc.id}`,
      )
      const published = await live.json()

      expect(published.title).toBe('Current')
      expect(published._status).toBe('published')
    })

    for (const historicalStatus of ['draft', 'published'] as const) {
      test(`should restore a historical ${historicalStatus} scalar global as a draft`, async () => {
        const apiURL = `${serverURL}/api/globals/${simpleDraftGlobalSlug}`
        const editorURL = `${serverURL}/admin/globals/${simpleDraftGlobalSlug}`

        await updateLocalizedContent({
          apiURL,
          data: { _status: historicalStatus, title: 'Historical' },
          draft: historicalStatus === 'draft',
          entity: 'global',
          locale: 'en',
          page,
        })

        const versionsResponse = await page.request.get(`${apiURL}/versions`, {
          params: { limit: 1, sort: '-updatedAt' },
        })
        const { docs } = await versionsResponse.json()

        await updateLocalizedContent({
          apiURL,
          data: { _status: 'published', title: 'Current' },
          entity: 'global',
          locale: 'en',
          page,
        })

        await page.goto(`${editorURL}/versions/${docs[0].id}`)
        await page.getByRole('button', { name: 'Restore as draft', exact: true }).click()

        const dialog = page.getByRole('dialog', { name: 'Restore as draft', exact: true })

        await expect(dialog).not.toContainText('across all locales')
        await expect(dialog).toContainText('Published content will remain unchanged')
        await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
        await page.waitForURL(editorURL)
        await expect(page.locator('#field-title')).toHaveValue('Historical')

        const live = await page.request.get(apiURL)
        const published = await live.json()

        expect(published.title).toBe('Current')
        expect(published._status).toBe('published')
      })
    }

    test('should directly restore a version when drafts are disabled', async () => {
      const doc = await payload.create({
        collection: customIDSlug,
        data: { id: 'restore-without-drafts', title: 'Historical' },
        overrideAccess: true,
      })
      const { docs } = await payload.findVersions({
        collection: customIDSlug,
        limit: 1,
        sort: '-updatedAt',
        overrideAccess: true,
        where: { parent: { equals: doc.id } },
      })

      await payload.update({
        id: doc.id,
        collection: customIDSlug,
        data: { title: 'Current' },
        overrideAccess: true,
      })

      const editorURL = `${serverURL}/admin/collections/${customIDSlug}/${doc.id}`

      await page.goto(`${editorURL}/versions/${docs[0]!.id}`)
      await page.getByRole('button', { name: 'Restore this version', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
      await page.waitForURL(editorURL)
      await expect(page.locator('#field-title')).toHaveValue('Historical')

      const response = await page.request.get(`${serverURL}/api/${customIDSlug}/${doc.id}`)

      expect((await response.json()).title).toBe('Historical')
    })
  })

  describe('draft collections', () => {
    beforeAll(() => {
      url = new AdminUrlUtil(serverURL, draftCollectionSlug)
      autosaveURL = new AdminUrlUtil(serverURL, autosaveCollectionSlug)
      autosaveWithDraftButtonURL = new AdminUrlUtil(serverURL, autosaveWithDraftButtonSlug)
      autosaveWithDraftValidateURL = new AdminUrlUtil(serverURL, autosaveWithDraftValidateSlug)
      autosaveWithVirtualURL = new AdminUrlUtil(serverURL, autosaveWithVirtualSlug)
      disablePublishURL = new AdminUrlUtil(serverURL, disablePublishSlug)
      customIDURL = new AdminUrlUtil(serverURL, customIDSlug)
      postURL = new AdminUrlUtil(serverURL, postCollectionSlug)
      errorOnUnpublishURL = new AdminUrlUtil(serverURL, errorOnUnpublishSlug)
      draftsNoReadVersionsURL = new AdminUrlUtil(serverURL, draftsNoReadVersionsSlug)
      versionURL = new AdminUrlUtil(serverURL, versionCollectionSlug)
    })

    visual('should render draft document controls', async () => {
      const { docs } = await payload.find({
        collection: draftCollectionSlug,
        draft: true,
        limit: 1,
        overrideAccess: true,
        where: {
          title: {
            equals: 'Draft Title',
          },
        },
      })
      const draftDocument = docs[0]

      if (!draftDocument) {
        throw new Error('Expected the seeded draft document to exist')
      }

      await page.goto(url.edit(draftDocument.id))
      await waitForFormReady(page)

      const documentControls = page.locator('.doc-controls')

      await expect(documentControls.locator('.status__value')).toHaveText('Draft')
      await expect(documentControls.locator('#action-save-draft')).toBeVisible()
      await expect(documentControls.locator('#action-save')).toBeVisible()
      await expectScreenshot({
        name: 'draft-document-controls.png',
        mask: [documentControls.locator('.doc-controls__value-wrap')],
        page,
        target: documentControls,
      })
    })

    visual('should render changed document controls', async () => {
      const publishedDocument = await payload.create({
        collection: draftCollectionSlug,
        data: {
          _status: 'published',
          description: 'Published description',
          title: 'Lifecycle Published Document',
        },
        overrideAccess: true,
      })

      await payload.update({
        id: publishedDocument.id,
        collection: draftCollectionSlug,
        data: {
          _status: 'draft',
          description: 'Draft changes',
          title: 'Lifecycle Published Document',
        },
        draft: true,
        overrideAccess: true,
      })

      await page.goto(url.edit(publishedDocument.id))
      await waitForFormReady(page)

      const documentControls = page.locator('.doc-controls')

      await expect(documentControls.locator('.status__value')).toHaveText('Changed')
      await expect(documentControls.locator('#action-revert-to-published')).toBeVisible()
      await expect(documentControls.locator('#action-save')).toBeVisible()
      await expectScreenshot({
        name: 'changed-document-controls.png',
        mask: [documentControls.locator('.doc-controls__value-wrap')],
        page,
        target: documentControls,
      })
    })

    visual('should render autosave in progress', async () => {
      const autosaveDocument = await payload.create({
        collection: autosaveCollectionSlug,
        data: {
          description: 'Visual autosave description',
          title: 'Visual autosave title',
        },
        draft: true,
        overrideAccess: true,
      })

      await page.goto(autosaveURL.edit(autosaveDocument.id))
      await waitForFormReady(page)

      let markAutosaveRequestStarted!: () => void
      let markAutosaveRouteHandled!: () => void
      let releaseAutosaveRequest!: () => void
      const autosaveRequestStarted = new Promise<void>((resolve) => {
        markAutosaveRequestStarted = resolve
      })
      const autosaveRouteHandled = new Promise<void>((resolve) => {
        markAutosaveRouteHandled = resolve
      })
      const autosaveRequestCanComplete = new Promise<void>((resolve) => {
        releaseAutosaveRequest = resolve
      })
      const autosaveRequestPattern = `**/api/${autosaveCollectionSlug}/**`

      await page.route(autosaveRequestPattern, async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.continue()
          return
        }

        markAutosaveRequestStarted()
        await autosaveRequestCanComplete

        try {
          await route.continue()
        } finally {
          markAutosaveRouteHandled()
        }
      })

      const autosaveIndicator = page.locator('.autosave')
      const documentControls = page.locator('.doc-controls')

      try {
        await page.locator('#field-title').fill('Updated visual autosave title')
        await autosaveRequestStarted
        await expect(autosaveIndicator).toContainText('Saving...')
        await expectScreenshot({
          name: 'autosave-in-progress.png',
          mask: [documentControls.locator('.doc-controls__value-wrap')],
          page,
          target: documentControls,
        })
      } finally {
        releaseAutosaveRequest()
        await autosaveRouteHandled
        await page.unroute(autosaveRequestPattern)
      }
    })

    visual('should render the document versions list', async () => {
      const { docs } = await payload.find({
        collection: draftCollectionSlug,
        draft: true,
        limit: 1,
        overrideAccess: true,
        where: {
          title: {
            equals: 'Title With Many Versions 11',
          },
        },
      })
      const documentWithVersions = docs[0]

      if (!documentWithVersions) {
        throw new Error('Expected the seeded document with versions to exist')
      }

      await page.goto(`${url.edit(documentWithVersions.id)}/versions`)

      const versionsView = page.locator('main.versions')

      await expect(versionsView.locator('tbody tr').first()).toBeVisible()
      await expectScreenshot({
        name: 'document-versions-list.png',
        mask: [versionsView.locator('.cell-updatedAt'), versionsView.locator('.cell-id')],
        page,
        target: versionsView,
      })
    })

    visual('should render a document version comparison', async () => {
      const { docs } = await payload.find({
        collection: diffCollectionSlug,
        draft: true,
        limit: 1,
        overrideAccess: true,
      })
      const documentWithDifferences = docs[0]

      if (!documentWithDifferences) {
        throw new Error('Expected the seeded document with differences to exist')
      }

      await _navigateToDiffVersionView({
        adminRoute,
        collectionSlug: diffCollectionSlug,
        docID: documentWithDifferences.id,
        page,
        serverURL,
      })

      const versionComparison = page.locator('main.view-version')

      await expect(versionComparison.locator('.render-field-diffs').first()).toBeVisible()
      await expectScreenshot({
        name: 'document-version-comparison.png',
        mask: [
          versionComparison.locator('[data-field-path="richtextWithConstrainedRelationship"]'),
          versionComparison.locator('[data-field-path="updatedAt"]'),
          versionComparison.locator('.version-pill-label-date'),
          versionComparison.locator('.view-version__time-elapsed'),
        ],
        page,
        target: versionComparison,
      })
    })

    test('collection — should show "has published version" status in list view when draft is saved after publish', async () => {
      // Create a published document
      const publishedDoc = await payload.create({
        collection: draftCollectionSlug,
        data: {
          _status: 'published',
          description: 'This is published',
          title: 'Published Document',
        },
        overrideAccess: true,
      })

      // Navigate to the document
      await page.goto(url.edit(publishedDoc.id))

      // Verify status shows "Published"
      const status = page.locator('.status__value')
      await expect(status).toContainText('Published')

      // Modify the document and save as draft
      await page.locator('#field-description').fill('Modified description')
      await saveDocAndAssert(page, '#action-save-draft')

      // Verify status shows "Changed" in the document view
      await expect(status).toContainText('Changed')

      // Go back to list view
      await page.goto(url.list)

      // Find the row for our document
      const documentRow = page.locator(`tbody tr:has(.cell-title a:has-text("Published Document"))`)
      await expect(documentRow).toBeVisible()

      // Verify the status column shows "Changed" and not "Draft"
      const statusCell = documentRow.locator('.cell-_status')
      await expect(statusCell).toContainText('Draft (has published version)')
    })

    test('collection — has versions tab', async () => {
      await page.goto(url.list)
      const firstRowLink = page.locator('tbody tr .cell-title a').first()
      const docHref = await firstRowLink.getAttribute('href')
      await page.goto(`${serverURL}${docHref}`)

      const versionsTab = page.locator('.doc-tab:has-text("Versions")')
      await versionsTab.waitFor({ state: 'visible' })
      await expect(() => expect(versionsTab).toBeTruthy()).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      const docURL = page.url()
      const pathname = new URL(docURL).pathname
      const href = await versionsTab.getAttribute('href')
      await expect(() => expect(href).toBe(`${pathname}/versions`)).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })
    })

    test('collection — tab displays proper number of versions', async () => {
      await page.goto(url.list)
      // Wait for hydration
      const linkToDoc = page
        .locator('tbody tr .cell-title a', {
          hasText: exactText('Title With Many Versions 11'),
        })
        .first()
      expect(linkToDoc).toBeTruthy()
      const linkHref = await linkToDoc.getAttribute('href')
      await page.goto(`${serverURL}${linkHref}`)
      const versionsTab = page.locator('.doc-tab', {
        hasText: 'Versions',
      })
      await versionsTab.waitFor({ state: 'visible' })
      const versionsPill = versionsTab.locator('.pill-version-count')
      await versionsPill.waitFor({ state: 'visible' })
      const versionCount = versionsTab.locator('.pill-version-count').first()
      await expect(versionCount).toHaveText('11')
    })

    test('collection — has versions route', async () => {
      await page.goto(url.list)
      const firstRowLink = page.locator('tbody tr .cell-title a').first()
      const docHref = await firstRowLink.getAttribute('href')
      await page.goto(`${serverURL}${docHref}/versions`)
      await expect(() => {
        expect(page.url()).toMatch(/\/versions/)
      }).toPass({ intervals: [100], timeout: 10000 })
    })

    test('autosave relationships - should select doc after creating from relationship field', async () => {
      await page.goto(postURL.create)
      const autosaveRelationField = page.locator('#field-relationToAutosaves')
      await expect(autosaveRelationField).toBeVisible()
      const addNewButton = autosaveRelationField.locator(
        '.relationship-add-new__add-button.doc-drawer__toggler',
      )
      await addNewButton.click()
      const drawer = page.locator('.doc-drawer')
      const titleField = drawer.getByRole('textbox', { name: /^Title\b/ })
      const descriptionField = drawer.getByRole('textbox', { name: /^Description\b/ })
      await titleField.fill('test')
      await descriptionField.fill('test')

      await waitForAutoSaveToRunAndComplete(page)

      const closeDrawer = page.locator('.doc-drawer__header-close')
      await closeDrawer.click()
      const fieldValue = autosaveRelationField.locator('.value-container')
      await expect(fieldValue).toContainText('test')
    })

    test('should show collection versions view level action in collection versions view', async () => {
      await page.goto(url.list)
      const firstRowLink = page.locator('tbody tr .cell-title a').first()
      const docHref = await firstRowLink.getAttribute('href')
      await page.goto(`${serverURL}${docHref}`)

      // Wait for the document to load
      const versionsTab = page.locator('.doc-tab', {
        hasText: 'Versions',
      })
      await versionsTab.waitFor({ state: 'visible' })

      await page.goto(`${page.url()}/versions`)
      await expect(page.locator('.app-header .collection-versions-button')).toHaveCount(1)
    })

    test('should restore a draft without changing the published document', async () => {
      const doc = await payload.create({
        collection: restoreAccessCollectionSlug,
        data: { _status: 'draft', title: 'Historical' },
        draft: true,
        overrideAccess: true,
      })
      const { docs } = await payload.findVersions({
        collection: restoreAccessCollectionSlug,
        limit: 1,
        overrideAccess: true,
        sort: '-updatedAt',
        where: { parent: { equals: doc.id } },
      })

      await payload.update({
        id: doc.id,
        collection: restoreAccessCollectionSlug,
        data: { _status: 'published', title: 'Current' },
        overrideAccess: true,
      })

      const restoreURL = new AdminUrlUtil(serverURL, restoreAccessCollectionSlug)
      const editorURL = restoreURL.edit(doc.id)
      const apiURL = formatAdminURL({
        apiRoute: '/api',
        path: `/${restoreAccessCollectionSlug}/${doc.id}`,
        serverURL,
      })

      await page.goto(restoreURL.version(doc.id, docs[0]!.id))
      await page.getByRole('button', { name: 'Restore as draft', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click()
      await page.waitForURL(editorURL)
      await expect(page.locator('#field-title')).toHaveValue('Historical')

      const draftResponse = await page.request.get(apiURL, { params: { draft: true } })

      await expect(draftResponse).toBeOK()
      expect(await draftResponse.json()).toMatchObject({ _status: 'draft', title: 'Historical' })

      const liveResponse = await page.request.get(apiURL, { params: { draft: false } })

      await expect(liveResponse).toBeOK()
      expect(await liveResponse.json()).toMatchObject({ _status: 'published', title: 'Current' })
    })

    test('should restore version with correct data', async () => {
      await page.goto(url.create)
      await waitForFormReady(page)
      await page.locator('#field-title').fill('v1')
      await page.locator('#field-description').fill('hello')
      await saveDocAndAssert(page)
      await page.locator('#field-title').fill('v2')
      await saveDocAndAssert(page, '#action-save-draft')
      const savedDocURL = page.url()
      await page.goto(`${savedDocURL}/versions`)
      const row2 = page.locator('tbody .row-2')
      const versionID = await row2.locator('.cell-id').textContent()
      await page.goto(`${savedDocURL}/versions/${versionID}`)
      await expect(page.locator('.render-field-diffs').first()).toBeVisible()
      await page.getByRole('button', { name: 'Restore as draft', exact: true }).click()
      await page.locator('button:has-text("Confirm")').click()
      await page.waitForURL(savedDocURL)
      await expect(page.locator('#field-title')).toHaveValue('v1')
    })

    test('should restore version as draft', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('v1')
      await saveDocAndAssert(page, '#action-save-draft')
      await page.locator('#field-title').fill('v2')
      await page.locator('#field-description').fill('restore me as draft')
      await saveDocAndAssert(page)
      await page.locator('#field-title').fill('v3')
      await page.locator('#field-description').fill('published')
      await saveDocAndAssert(page)

      const savedDocURL = page.url()
      await page.goto(`${savedDocURL}/versions`)
      const row2 = page.locator('tbody .row-2')
      const versionID = await row2.locator('.cell-id').textContent()
      await page.goto(`${savedDocURL}/versions/${versionID}`)
      await expect(page.locator('.render-field-diffs').first()).toBeVisible()
      await page.getByRole('button', { name: 'Restore as draft', exact: true }).click()
      await page.locator('button:has-text("Confirm")').click()
      await page.waitForURL(savedDocURL)

      await expect(page.locator('#field-title')).toHaveValue('v2')
      await page.goto(`${savedDocURL}/api`)
      await page.locator('#field-draft').check()
      // The API view renders JSON via the Monaco editor. Wait for the restored v2 draft
      // content to render, then assert v3's "published" description value is absent.
      await expect(page.locator('.query-inspector__results')).toContainText('restore me as draft')
      await expect(page.locator('.query-inspector__results')).not.toContainText(/published/i)
    })

    test('should show currently published version status in versions view', async () => {
      const publishedDoc = await payload.create({
        collection: draftCollectionSlug,
        data: {
          _status: 'published',
          description: 'description',
          title: 'title',
        },
        overrideAccess: true,
      })

      await page.goto(`${url.edit(publishedDoc.id)}/versions`)
      await expect(page.locator('main.versions')).toContainText('Currently Published')
    })

    test('should show unpublished version status in versions view', async () => {
      const publishedDoc = await payload.create({
        collection: draftCollectionSlug,
        data: {
          _status: 'published',
          description: 'description',
          title: 'title',
        },
        overrideAccess: true,
      })

      // Unpublish the document
      await payload.update({
        id: publishedDoc.id,
        collection: draftCollectionSlug,
        data: {
          _status: 'draft',
        },
        draft: false,
        overrideAccess: true,
      })

      await page.goto(`${url.edit(publishedDoc.id)}/versions`)
      await expect(page.locator('main.versions')).toContainText('Previously Published')
    })

    test('should show global versions view level action in globals versions view', async () => {
      const global = new AdminUrlUtil(serverURL, draftGlobalSlug)
      await page.goto(`${global.global(draftGlobalSlug)}/versions`)
      await expect(page.locator('.app-header .global-versions-button')).toHaveCount(1)
    })

    test('global — has versions tab', async () => {
      const global = new AdminUrlUtil(serverURL, draftGlobalSlug)
      await page.goto(global.global(draftGlobalSlug))

      const docURL = page.url()
      const pathname = new URL(docURL).pathname

      const versionsTab = page.locator('.doc-tab:has-text("Versions")')
      await versionsTab.waitFor({ state: 'visible' })
      await expect(() => expect(versionsTab).toBeTruthy()).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      const href = await versionsTab.getAttribute('href')
      await expect(() => expect(href).toBe(`${pathname}/versions`)).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })
    })

    test('global — respects max number of versions', async () => {
      await payload.updateGlobal({
        slug: draftWithMaxGlobalSlug,
        data: {
          title: 'initial title',
        },
        overrideAccess: true,
      })

      const global = new AdminUrlUtil(serverURL, draftWithMaxGlobalSlug)
      await page.goto(global.global(draftWithMaxGlobalSlug))

      const titleFieldInitial = page.locator('#field-title')
      await titleFieldInitial.fill('updated title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(titleFieldInitial).toHaveValue('updated title')

      const versionsTab = page.locator('.doc-tab', {
        hasText: '1',
      })

      await versionsTab.waitFor({ state: 'visible' })

      expect(versionsTab).toBeTruthy()

      const titleFieldUpdated = page.locator('#field-title')
      await titleFieldUpdated.fill('latest title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(titleFieldUpdated).toHaveValue('latest title')

      const versionsTabUpdated = page.locator('.doc-tab', {
        hasText: '1',
      })

      await versionsTabUpdated.waitFor({ state: 'visible' })

      expect(versionsTabUpdated).toBeTruthy()
    })

    test('global — has versions route', async () => {
      const global = new AdminUrlUtil(serverURL, autoSaveGlobalSlug)
      const versionsURL = `${global.global(autoSaveGlobalSlug)}/versions`
      await page.goto(versionsURL)
      await expect(() => {
        expect(page.url()).toMatch(/\/versions/)
      }).toPass({ intervals: [100], timeout: 10000 })
    })

    test('collection - should autosave', async () => {
      await page.goto(autosaveURL.create)
      await page.locator('#field-title').fill('autosave title')
      await waitForAutoSaveToRunAndComplete(page)
      await expect(page.locator('#field-title')).toHaveValue('autosave title')

      const { id: postID } = await payload.create({
        collection: postCollectionSlug,
        data: {
          description: 'post description',
          title: 'post title',
        },
        overrideAccess: true,
      })

      await page.goto(postURL.edit(postID))

      await assertNetworkRequests(
        page,
        formatAdminURL({
          adminRoute,
          path: `/collections/${postCollectionSlug}/${postID}`,
          serverURL,
        }),
        async () => {
          await page
            .locator(
              '#field-relationToAutosaves.field-type.relationship .relationship-add-new__add-button.doc-drawer__toggler',
            )
            .click()
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      const drawer = page.locator('[id^=doc-drawer_autosave-posts_1_]')
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('heading', { level: 3 }).getByRole('link')).toHaveAttribute(
        'href',
        new RegExp(`/${autosaveCollectionSlug}/[^/]+$`),
      )
    })

    test('collection - autosave - should redirect from create to edit URL after first save', async () => {
      await page.goto(autosaveURL.list)
      await page.locator('#create-new-doc').click()

      await page.locator('#field-title').fill('autosave redirect title')
      await waitForAutoSaveToRunAndComplete(page)

      await expect.poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT }).not.toContain('/create')

      const editURLPattern = new RegExp(`/collections/${autosaveCollectionSlug}/[^/]+$`)
      await expect
        .poll(() => new URL(page.url()).pathname, { timeout: POLL_TOPASS_TIMEOUT })
        .toMatch(editURLPattern)

      // value should persist across the redirect, confirming it's the same doc
      await expect(page.locator('#field-title')).toHaveValue('autosave redirect title')
    })

    test('collection - should autosave using proper depth', async () => {
      const { id: postID } = await payload.create({
        collection: postCollectionSlug,
        data: {
          description: 'post description',
          title: 'post title',
        },
        overrideAccess: true,
      })

      const { id: docID } = await payload.create({
        collection: autosaveCollectionSlug,
        data: {
          description: 'autosave description',
          relationship: postID,
          title: 'autosave title',
        },
        overrideAccess: true,
      })

      await page.goto(autosaveURL.edit(docID))

      await expect(page.locator('#custom-field-label')).toHaveText(
        `Value in DocumentInfoContext: ${postID}`,
      )

      await assertNetworkRequests(
        page,
        // Important: assert that depth is 0 in this request
        formatAdminURL({
          apiRoute: '/api',
          path: `/autosave-posts/${docID}?autosave=true&depth=0&draft=true&fallback-locale=null&locale=en`,
          serverURL,
        }),
        async () => {
          await page.locator('#field-title').fill('changed title')
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      // Ensure that the value in context remains consistent across saves
      await expect(page.locator('#custom-field-label')).toHaveText(
        `Value in DocumentInfoContext: ${postID}`,
      )
    })

    test('collection - autosave - should not re-autosave when virtual fields change in the response', async () => {
      // Virtual fields are recomputed by `afterRead` on every autosave response and merged back
      // into form state. They must not be mistaken for user edits and trigger another autosave.
      const { id: docID } = await payload.create({
        collection: autosaveWithVirtualSlug,
        data: {
          array: [{ title: 'array title' }],
          title: 'title',
        },
      })

      await page.goto(autosaveWithVirtualURL.edit(docID))

      await expect(page.locator('#field-titleDerived')).toHaveValue('derived:title')

      const autosaveRequestURL = formatAdminURL({
        apiRoute: '/api',
        path: `/${autosaveWithVirtualSlug}/${docID}?autosave=true&depth=0&draft=true&fallback-locale=null&locale=en`,
        serverURL,
      })

      // The double autosave only surfaces on the second edit, once the virtual value from the
      // previous response has been merged into form state
      await assertNetworkRequests(
        page,
        autosaveRequestURL,
        async () => {
          await page.locator('#field-title').fill('first change')
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      await expect(page.locator('#field-titleDerived')).toHaveValue('derived:first change')

      await assertNetworkRequests(
        page,
        autosaveRequestURL,
        async () => {
          await page.locator('#field-title').fill('second change')
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      await expect(page.locator('#field-titleDerived')).toHaveValue('derived:second change')
    })

    test('collection - autosave - should not re-autosave when nested virtual fields change in the response', async () => {
      const { id: docID } = await payload.create({
        collection: autosaveWithVirtualSlug,
        data: {
          array: [{ title: 'array title' }],
          title: 'title',
        },
      })

      await page.goto(autosaveWithVirtualURL.edit(docID))

      const nestedTitle = page.locator('#field-array__0__title')
      await expect(nestedTitle).toHaveValue('array title')

      const autosaveRequestURL = formatAdminURL({
        apiRoute: '/api',
        path: `/${autosaveWithVirtualSlug}/${docID}?autosave=true&depth=0&draft=true&fallback-locale=null&locale=en`,
        serverURL,
      })

      await assertNetworkRequests(
        page,
        autosaveRequestURL,
        async () => {
          await nestedTitle.fill('first change')
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      await assertNetworkRequests(
        page,
        autosaveRequestURL,
        async () => {
          await nestedTitle.fill('second change')
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      await expect(page.locator('#field-array__0__titleDerived')).toHaveValue(
        'derived:second change',
      )
    })

    test('collection - autosave - should save edits to writable virtual fields', async () => {
      const { id: docID } = await payload.create({
        collection: autosaveWithVirtualSlug,
        data: {
          title: 'original title',
        },
      })

      await page.goto(autosaveWithVirtualURL.edit(docID))

      await expect(page.locator('#field-titleDerived')).toHaveValue('derived:original title')

      const autosaveRequestURL = formatAdminURL({
        apiRoute: '/api',
        path: `/${autosaveWithVirtualSlug}/${docID}?autosave=true&depth=0&draft=true&fallback-locale=null&locale=en`,
        serverURL,
      })

      await assertNetworkRequests(
        page,
        autosaveRequestURL,
        async () => {
          await page.locator('#field-editableTitle').fill('title from virtual input')
        },
        {
          allowedNumberOfRequests: 1,
        },
      )

      await expect(page.locator('#field-title')).toHaveValue('title from virtual input')

      const { docs } = await payload.find({
        collection: autosaveWithVirtualSlug,
        draft: true,
        where: {
          id: { equals: docID },
        },
      })

      expect(docs[0]?.title).toBe('title from virtual input')
    })

    test('collection - should show "save as draft" button when showSaveDraftButton is true', async () => {
      await page.goto(autosaveWithDraftButtonURL.create)
      await expect(page.locator('#action-save-draft')).toBeVisible()
    })

    test('collection - should not show "save as draft" button when showSaveDraftButton is false', async () => {
      await page.goto(autosaveURL.create)
      await expect(page.locator('#action-save-draft')).toBeHidden()
    })

    test('collection - autosave - should not create duplicates when clicking Create new', async () => {
      // This test checks that when we click "Create new" in the list view, it only creates 1 extra document and not more
      const { totalDocs: initialDocsCount } = await payload.find({
        collection: autosaveCollectionSlug,
        draft: true,
        overrideAccess: true,
      })

      await page.goto(autosaveURL.create)
      await page.locator('#field-title').fill('autosave title')
      await waitForAutoSaveToRunAndComplete(page)
      await expect(page.locator('#field-title')).toHaveValue('autosave title')

      const { totalDocs: updatedDocsCount } = await payload.find({
        collection: autosaveCollectionSlug,
        draft: true,
        overrideAccess: true,
      })

      await expect(() => {
        expect(updatedDocsCount).toBe(initialDocsCount + 1)
      }).toPass({ intervals: [100], timeout: POLL_TOPASS_TIMEOUT })

      await page.goto(autosaveURL.list)
      const createNewButton = page.locator('#create-new-doc')
      const href = await createNewButton.getAttribute('href')
      await page.goto(`${serverURL}${href}`)

      await page.locator('#field-title').fill('autosave title')
      await waitForAutoSaveToRunAndComplete(page)
      await expect(page.locator('#field-title')).toHaveValue('autosave title')

      const { totalDocs: latestDocsCount } = await payload.find({
        collection: autosaveCollectionSlug,
        draft: true,
        overrideAccess: true,
      })

      await expect(() => {
        expect(latestDocsCount).toBe(updatedDocsCount + 1)
      }).toPass({ intervals: [100], timeout: POLL_TOPASS_TIMEOUT })
    })

    test('collection - should update updatedAt', async () => {
      await page.goto(url.create)

      // fill out doc in english
      await page.locator('#field-title').fill('title')
      await page.locator('#field-description').fill('initial description')
      await saveDocAndAssert(page)

      const updatedAtWrapper = page.locator(
        '.doc-controls .doc-controls__content .doc-controls__value-wrap',
      )
      const initialTitle = await updatedAtWrapper.getAttribute('title')

      // wait for 1 second so that the timestamp can be different
      await wait(1000)

      await page.locator('#field-description').fill('changed description')
      await saveDocAndAssert(page)

      await expect(async () => {
        const newTitle = updatedAtWrapper
        await expect(newTitle).not.toHaveAttribute('title', initialTitle!)
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('collection - should update updatedAt on autosave', async () => {
      await page.goto(autosaveURL.create)
      await page.locator('#field-title').fill('autosave title')
      await waitForAutoSaveToRunAndComplete(page)
      await expect(page.locator('#field-title')).toHaveValue('autosave title')

      const updatedAtWrapper = page.locator(
        '.doc-controls .doc-controls__content .doc-controls__value-wrap',
      )
      const initialTitle = await updatedAtWrapper.getAttribute('title')

      // wait for 1 second so that the timestamp can be different
      await wait(1000)

      await page.locator('#field-title').fill('autosave title updated')
      await waitForAutoSaveToRunAndComplete(page)

      await expect(async () => {
        const newTitle = updatedAtWrapper
        await expect(newTitle).not.toHaveAttribute('title', initialTitle!)
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should retain localized data during autosave', async () => {
      const en = 'en'
      const es = 'es'
      const englishTitle = 'english title'
      const spanishTitle = 'spanish title'
      const newDescription = 'new description'
      await page.goto(autosaveURL.create)
      const titleField = page.locator('#field-title')
      await expect(titleField).toBeEnabled()
      await titleField.fill(englishTitle)
      const descriptionField = page.locator('#field-description')
      await expect(descriptionField).toBeEnabled()
      await descriptionField.fill('description')
      await waitForAutoSaveToRunAndComplete(page)
      await changeLocale(page, es)
      await titleField.fill(spanishTitle)
      await waitForAutoSaveToRunAndComplete(page)
      await changeLocale(page, en)
      await expect(titleField).toHaveValue(englishTitle)
      await descriptionField.fill(newDescription)
      await waitForAutoSaveToRunAndComplete(page)
      await changeLocale(page, es)
      await page.reload()
      await expect(titleField).toHaveValue(spanishTitle)
      await expect(descriptionField).toHaveValue(newDescription)
    })

    test('should restore localized docs correctly', async () => {
      const es = 'es'
      const spanishTitle = 'spanish title'
      const englishTitle = 'english title'

      await page.goto(url.create)

      // fill out doc in english
      await page.locator('#field-title').fill(englishTitle)
      await page.locator('#field-description').fill('unchanged description')
      await saveDocAndAssert(page)

      // change locale to spanish
      await changeLocale(page, es)

      // fill out doc in spanish
      await page.locator('#field-title').fill(spanishTitle)
      await saveDocAndAssert(page)

      // wait for the page to load with the new version
      await expect
        .poll(
          async () =>
            await page
              .getByRole('link', { name: /^Versions\b/ })
              .locator('.pill-version-count')
              .textContent(),
          { timeout: POLL_TOPASS_TIMEOUT },
        )
        .toEqual('2')

      // fill out draft content in spanish
      await page.locator('#field-title').fill(`${spanishTitle}--draft`)
      await saveDocAndAssert(page, '#action-save-draft')

      // revert to last published version
      await page.locator('#action-revert-to-published').click()
      await saveDocAndAssert(page, '[id^=confirm-revert-] [data-dialog-action="confirm"]')

      // verify that spanish content is reverted correctly
      await expect(page.locator('#field-title')).toHaveValue(spanishTitle)
    })

    test('collection — autosave should only update the current document', async () => {
      await page.goto(autosaveURL.create)
      await expect(page.locator('#field-title')).toBeEnabled()
      await page.locator('#field-title').fill('first post title')
      await expect(page.locator('#field-description')).toBeEnabled()
      await page.locator('#field-description').fill('first post description')
      await saveDocAndAssert(page)
      await page.goto(autosaveURL.create)
      await wait(500)
      await expect(page.locator('#field-title')).toBeEnabled()
      await page.locator('#field-title').fill('second post title')
      await expect(page.locator('#field-description')).toBeEnabled()
      await page.locator('#field-description').fill('second post description')
      await saveDocAndAssert(page)
      await page.locator('#field-title').fill('updated second post title')
      await page.locator('#field-description').fill('updated second post description')
      await waitForAutoSaveToRunAndComplete(page)
      await page.goto(autosaveURL.list)
      const secondRowLink = page.locator('tbody tr:nth-child(2) .cell-title a')
      const docURL = await secondRowLink.getAttribute('href')
      await page.goto(`${serverURL}${docURL}`)
      await expect(page.locator('#field-title')).toHaveValue('first post title')
      await expect(page.locator('#field-description')).toHaveValue('first post description')
    })

    test('should save versions with custom IDs', async () => {
      await page.goto(customIDURL.create)
      await waitForFormReady(page)
      await page.locator('#field-id').fill('custom')
      await page.locator('#field-title').fill('title')
      await saveDocAndAssert(page)

      await page.goto(customIDURL.list)
      const customIDLink = page.locator('tbody tr .cell-id a')
      const docURL = await customIDLink.getAttribute('href')
      await page.goto(`${serverURL}${docURL}`)

      await expect(page.locator('div.id-label')).toHaveText(/custom/)
      await expect(page.locator('#field-title')).toHaveValue('title')
    })

    test('collections — should hide publish button when access control prevents create', async () => {
      await page.goto(disablePublishURL.create)
      await expect(page.locator('#action-save')).not.toBeAttached()
    })

    test('collections — should hide publish button when access control prevents update', async () => {
      const publishedDoc = await payload.create({
        collection: disablePublishSlug,
        data: {
          _status: 'published',
          title: 'title',
        },
        overrideAccess: true,
      })

      await page.goto(disablePublishURL.edit(String(publishedDoc.id)))
      await expect(page.locator('#action-save')).not.toBeAttached()
    })

    test('collections — should keep publish button hidden after saving draft when access control prevents update', async () => {
      const draftDoc = await payload.create({
        collection: disablePublishSlug,
        data: {
          _status: 'draft',
          title: 'draft title',
        },
        overrideAccess: true,
      })

      await page.goto(disablePublishURL.edit(String(draftDoc.id)))

      // Verify publish button is hidden on initial load
      await expect(page.locator('#action-save')).not.toBeAttached()

      await page.locator('#field-title').fill('updated title')
      await saveDocAndAssert(page, '#action-save-draft')

      // Verify publish button is still hidden after saving as draft
      await expect(page.locator('#action-save')).not.toBeAttached()
    })

    test('collections — should hide unpublish button when access control prevents update', async () => {
      const publishedDoc = await payload.create({
        collection: disablePublishSlug,
        data: {
          _status: 'published',
          title: 'title',
        },
        overrideAccess: true,
      })

      await page.goto(disablePublishURL.edit(String(publishedDoc.id)))

      // Verify unpublish button is hidden when user doesn't have publish permission
      await openDocControls(page)
      await expect(page.locator('#action-unpublish')).not.toBeAttached()
    })

    test('collections — should show custom error message when unpublishing fails', async () => {
      const publishedDoc = await payload.create({
        collection: errorOnUnpublishSlug,
        data: {
          _status: 'published',
          title: 'title',
        },
        overrideAccess: true,
      })
      await page.goto(errorOnUnpublishURL.edit(String(publishedDoc.id)))
      await openDocControls(page)
      await page.locator('#action-unpublish').click()
      await page.locator('[id^="confirm-un-publish-"] [data-dialog-action="confirm"]').click()
      await expect(
        page.locator('.payload-toast-item:has-text("Custom error on unpublish")'),
      ).toBeVisible()
    })

    test('collections — should render custom unpublish button', async () => {
      const publishedDoc = await payload.create({
        collection: draftWithCustomUnpublishSlug,
        data: {
          _status: 'published',
          title: 'Test Custom Unpublish',
        },
        overrideAccess: true,
      })

      const customUnpublishURL = new AdminUrlUtil(serverURL, draftWithCustomUnpublishSlug)
      await page.goto(customUnpublishURL.edit(String(publishedDoc.id)))

      await openDocControls(page)
      await expect(page.getByRole('menuitem', { name: 'Custom Unpublish' })).toBeVisible()

      await payload.delete({
        id: publishedDoc.id,
        collection: draftWithCustomUnpublishSlug,
        overrideAccess: true,
      })
    })

    test('collections — should not show unpublish button when drafts are not enabled', async () => {
      const doc = await payload.create({
        collection: versionCollectionSlug,
        data: {
          description: 'This collection has drafts disabled',
          title: 'No Drafts Doc',
        },
        overrideAccess: true,
      })

      await page.goto(versionURL.edit(String(doc.id)))
      await openDocControls(page)

      await expect(page.locator('#action-unpublish')).not.toBeAttached()

      await payload.delete({
        id: doc.id,
        collection: versionCollectionSlug,
        overrideAccess: true,
      })
    })

    test('collections — should not increment version count when unpublishing', async () => {
      const publishedDoc = await payload.create({
        collection: draftCollectionSlug,
        data: {
          _status: 'published',
          description: 'description',
          title: 'unpublish version count test',
        },
        overrideAccess: true,
      })

      await page.goto(url.edit(publishedDoc.id))

      const versionsCountSelector = `.doc-tabs__tabs .pill-version-count`
      await page.locator(versionsCountSelector).waitFor({ state: 'visible' })
      const countBefore = await page.locator(versionsCountSelector).textContent()

      await openDocControls(page)
      await page.locator('#action-unpublish').click()
      await page.locator('[id^="confirm-un-publish-"] [data-dialog-action="confirm"]').click()
      await expect(page.locator('.payload-toast-item')).toBeVisible()

      await expect.poll(() => page.locator(versionsCountSelector).textContent()).toBe(countBefore)

      await payload.delete({
        id: publishedDoc.id,
        collection: draftCollectionSlug,
        overrideAccess: true,
      })
    })

    test('should show documents title in relationship even if draft document', async () => {
      await payload.create({
        collection: autosaveCollectionSlug,
        data: {
          description: 'some description',
          title: 'some title',
        },
        draft: true,
        overrideAccess: true,
      })

      await page.goto(postURL.create)

      const field = page.locator('#field-relationToAutosaves')

      await expect(async () => {
        const optionCount = await page.locator('.rs__option').count()
        if (optionCount === 0) {
          await field.click()
        }
        await expect(page.locator('.rs__option')).toHaveCount(1)
      }).toPass({ timeout: 30000 })

      await expect(page.locator('.rs__option')).toHaveText('some title')
    })

    test('correctly increments version count', async () => {
      const createdDoc = await payload.create({
        collection: draftCollectionSlug,
        data: {
          description: 'some description',
          title: 'some title',
        },
        draft: true,
        overrideAccess: true,
      })

      await page.goto(url.edit(createdDoc.id))

      const versionsCountSelector = `.doc-tabs__tabs .pill-version-count`
      const initialCount = await page.locator(versionsCountSelector).textContent()

      const field = page.locator('#field-description')

      await field.fill('new description 1')
      await saveDocAndAssert(page, '#action-save-draft')

      let newCount1: null | string

      await expect(async () => {
        newCount1 = await page.locator(versionsCountSelector).textContent()
        expect(Number(newCount1)).toBeGreaterThan(Number(initialCount))
      }).toPass({ intervals: [100], timeout: 10000 })

      await field.fill('new description 2')
      await saveDocAndAssert(page, '#action-save-draft')

      let newCount2: null | string

      await expect(async () => {
        newCount2 = await page.locator(versionsCountSelector).textContent()
        expect(Number(newCount2)).toBeGreaterThan(Number(newCount1))
      }).toPass({ intervals: [100], timeout: 10000 })

      await field.fill('new description 3')
      await saveDocAndAssert(page, '#action-save-draft')

      await expect(async () => {
        const newCount3 = await page.locator(versionsCountSelector).textContent()
        expect(Number(newCount3)).toBeGreaterThan(Number(newCount2))
      }).toPass({ intervals: [100], timeout: 10000 })
    })

    test('collection — respects max number of versions', async () => {
      const maxOneCollection = await payload.create({
        collection: draftWithMaxCollectionSlug,
        data: {
          description: 'some description',
          title: 'initial title',
        },
        draft: true,
        overrideAccess: true,
      })

      const collection = new AdminUrlUtil(serverURL, draftWithMaxCollectionSlug)
      await page.goto(collection.edit(maxOneCollection.id))

      const titleFieldInitial = page.locator('#field-title')
      await titleFieldInitial.fill('updated title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(titleFieldInitial).toHaveValue('updated title')

      const versionsTab = page.locator('.doc-tab', {
        hasText: '1',
      })

      await versionsTab.waitFor({ state: 'visible' })

      expect(versionsTab).toBeTruthy()

      const titleFieldUpdated = page.locator('#field-title')
      await titleFieldUpdated.fill('latest title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(titleFieldUpdated).toHaveValue('latest title')

      const versionsTabUpdated = page.locator('.doc-tab', {
        hasText: '1',
      })

      await versionsTabUpdated.waitFor({ state: 'visible' })

      expect(versionsTabUpdated).toBeTruthy()
    })

    describe.skip('A11y', () => {
      test('Versions list view should have no accessibility violations', async ({}, testInfo) => {
        await page.goto(url.list)
        const firstRowLink = page.locator('tbody tr .cell-title a').first()
        const docHref = await firstRowLink.getAttribute('href')
        await page.goto(`${serverURL}${docHref}/versions`)
        await expect(() => {
          expect(page.url()).toMatch(/\/versions/)
        }).toPass({ intervals: [100], timeout: 10000 })

        const scanResults = await runAxeScan({
          include: ['.versions'],
          page,
          testInfo,
        })

        expect(scanResults.violations.length).toBe(0)
      })

      test('Versions list view elements have focus indicators', async ({}, testInfo) => {
        await page.goto(url.list)
        const firstRowLink = page.locator('tbody tr .cell-title a').first()
        const docHref = await firstRowLink.getAttribute('href')
        await page.goto(`${serverURL}${docHref}/versions`)
        await expect(() => {
          expect(page.url()).toMatch(/\/versions/)
        }).toPass({ intervals: [100], timeout: 10000 })

        const scanResults = await checkFocusIndicators({
          page,
          selector: '.versions',
          testInfo,
        })

        expect(scanResults.totalFocusableElements).toBeGreaterThan(0)
        expect(scanResults.elementsWithoutIndicators).toBe(0)
      })

      test.fixme('Version view should have no accessibility violations', async ({}, testInfo) => {
        await page.goto(url.list)
        const firstRowLink = page.locator('tbody tr .cell-title a').first()
        const docHref = await firstRowLink.getAttribute('href')
        await page.goto(`${serverURL}${docHref}/versions`)
        await expect(() => {
          expect(page.url()).toMatch(/\/versions/)
        }).toPass({ intervals: [100], timeout: 10000 })

        const versionLink = page.locator('.cell-updatedAt a').first()
        const versionHref = await versionLink.getAttribute('href')
        await page.goto(`${serverURL}${versionHref}`)

        await page.locator('.view-version').waitFor()

        const scanResults = await runAxeScan({
          include: ['.view-version'],
          page,
          testInfo,
        })

        expect(scanResults.violations.length).toBe(0)
      })

      test('Version view elements have focus indicators', async ({}, testInfo) => {
        await page.goto(url.list)
        const firstRowLink = page.locator('tbody tr .cell-title a').first()
        const docHref = await firstRowLink.getAttribute('href')
        await page.goto(`${serverURL}${docHref}/versions`)
        await expect(() => {
          expect(page.url()).toMatch(/\/versions/)
        }).toPass({ intervals: [100], timeout: 10000 })

        const scanResults = await checkFocusIndicators({
          page,
          selector: '.versions',
          testInfo,
        })

        expect(scanResults.totalFocusableElements).toBeGreaterThan(0)
        expect(scanResults.elementsWithoutIndicators).toBe(0)
      })
    })

    describe('without readVersions permission', () => {
      test('should show Draft status when creating and saving a new draft document', async () => {
        await page.goto(draftsNoReadVersionsURL.create)
        await page.locator('#field-title').fill('Test Draft Title')
        await page.locator('#field-description').fill('Test Draft Description')

        await saveDocAndAssert(page, '#action-save-draft')

        await expect(page.locator('.doc-controls__status .status__value')).toContainText('Draft')
        await openDocControls(page)
        await expect(page.locator('#action-unpublish')).toBeHidden()
      })

      test('should show Published status after publishing a draft document', async () => {
        await page.goto(draftsNoReadVersionsURL.create)
        await page.locator('#field-title').fill('Test Publish Title')
        await page.locator('#field-description').fill('Test Publish Description')

        await saveDocAndAssert(page, '#action-save-draft')

        await expect(page.locator('.doc-controls__status .status__value')).toContainText('Draft')

        await page.locator('#action-save').click()

        await expect(page.locator('.doc-controls__status .status__value')).toContainText(
          'Published',
        )
        await openDocControls(page)
        await expect(page.locator('#action-unpublish')).toBeVisible()
      })

      test('should maintain Draft status when saving draft multiple times', async () => {
        await page.goto(draftsNoReadVersionsURL.create)
        await page.locator('#field-title').fill('Test Multiple Saves')
        await page.locator('#field-description').fill('Initial Description')

        await saveDocAndAssert(page, '#action-save-draft')

        await expect(page.locator('.doc-controls__status .status__value')).toContainText('Draft')

        await page.locator('#field-description').fill('Updated Description')
        await saveDocAndAssert(page, '#action-save-draft')

        await expect(page.locator('.doc-controls__status .status__value')).toContainText('Draft')
        await openDocControls(page)
        await expect(page.locator('#action-unpublish')).toBeHidden()
      })
    })
  })

  describe('draft upload collections', () => {
    let uploadURL: AdminUrlUtil

    beforeAll(() => {
      uploadURL = new AdminUrlUtil(serverURL, draftWithUploadCollectionSlug)
    })

    test('should keep published status after reuploading a file and saving as draft', async () => {
      const publishedDoc = await payload.create({
        collection: draftWithUploadCollectionSlug,
        data: {
          _status: 'published',
          alt: 'Original image',
        },
        filePath: path.resolve(dirname, './image.jpg'),
        overrideAccess: true,
      })

      await page.goto(uploadURL.edit(publishedDoc.id))
      await waitForFormReady(page)

      await expect(page.locator('.doc-controls__status .status__value')).toContainText('Published')

      // The file input is only rendered once the existing file is removed.
      // Click the remove button on the current file to reveal the file input.
      await page.locator('.file-toolbar__filename-btn').click()
      await page.locator('.popup-button-list__button', { hasText: 'Replace file' }).click()
      await page.setInputFiles('input[type="file"]', path.resolve(dirname, './image.png'), {
        force: true,
      })

      await saveDocAndAssert(page, '#action-save-draft')

      await expect(page.locator('.doc-controls__status .status__value')).toContainText('Changed')

      await expect(async () => {
        const { docs } = await payload.find({
          collection: draftWithUploadCollectionSlug,
          overrideAccess: true,
          where: { id: { equals: publishedDoc.id } },
        })
        expect(docs[0]!._status).toStrictEqual('published')
        expect(docs[0]!.filename).toStrictEqual(publishedDoc.filename)
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    test('should show a cropped image after saving a draft', async () => {
      const publishedDoc = await payload.create({
        collection: draftWithUploadCollectionSlug,
        data: { _status: 'published', alt: 'Original image' },
        filePath: path.resolve(dirname, './image.jpg'),
        overrideAccess: true,
      })

      await page.goto(uploadURL.edit(publishedDoc.id))
      await waitForFormReady(page)
      await page.locator('button[aria-label="Edit Image"]').click()
      await page.locator('input[name="cropWidth"]').fill('800')
      await page.locator('input[name="cropHeight"]').fill('800')
      await page.locator('button:has-text("Apply Changes")').click()
      await saveDocAndAssert(page, '#action-save-draft')

      const { docs: drafts } = await payload.find({
        collection: draftWithUploadCollectionSlug,
        draft: true,
        overrideAccess: true,
        where: { id: { equals: publishedDoc.id } },
      })
      const draft = drafts[0]!

      expect(draft.filename).not.toBe(publishedDoc.filename)
      expect(draft.url).not.toBe(publishedDoc.original?.url)
      expect(draft.width).toBe(800)
      expect(draft.height).toBe(800)
      await expect(page.locator('.file-preview__info-meta')).toContainText('800 × 800')
      await expect(page.locator('.file-preview img')).toHaveJSProperty('naturalWidth', 800)

      const { docs: published } = await payload.find({
        collection: draftWithUploadCollectionSlug,
        overrideAccess: true,
        where: { id: { equals: publishedDoc.id } },
      })
      expect(published[0]!.filename).toBe(publishedDoc.filename)
    })

    test('should publish a cropped image', async () => {
      const publishedDoc = await payload.create({
        collection: draftWithUploadCollectionSlug,
        data: { _status: 'published', alt: 'Original image' },
        filePath: path.resolve(dirname, './image.jpg'),
        overrideAccess: true,
      })

      await page.goto(uploadURL.edit(publishedDoc.id))
      await waitForFormReady(page)
      await page.locator('button[aria-label="Edit Image"]').click()
      await page.locator('input[name="cropWidth"]').fill('800')
      await page.locator('input[name="cropHeight"]').fill('800')
      await page.locator('button:has-text("Apply Changes")').click()
      await saveDocAndAssert(page, '#action-save')

      const { docs: published } = await payload.find({
        collection: draftWithUploadCollectionSlug,
        overrideAccess: true,
        where: { id: { equals: publishedDoc.id } },
      })
      const cropped = published[0]!

      expect(cropped.filename).not.toBe(publishedDoc.filename)
      expect(cropped.url).not.toBe(publishedDoc.original?.url)
      expect(cropped.width).toBe(800)
      expect(cropped.height).toBe(800)
      await expect(page.locator('.file-preview__info-meta')).toContainText('800 × 800')
      await expect(page.locator('.file-preview img')).toHaveJSProperty('naturalWidth', 800)
    })

    test('should create a draft version with the new file without altering the published doc', async () => {
      const publishedDoc = await payload.create({
        collection: draftWithUploadCollectionSlug,
        data: {
          _status: 'published',
          alt: 'Original image',
        },
        filePath: path.resolve(dirname, './image.jpg'),
        overrideAccess: true,
      })

      await page.goto(uploadURL.edit(publishedDoc.id))
      await waitForFormReady(page)

      // The file input is only rendered once the existing file is removed.
      // Click the remove button on the current file to reveal the file input.
      await page.locator('.file-toolbar__filename-btn').click()
      await page.locator('.popup-button-list__button', { hasText: 'Replace file' }).click()
      await page.setInputFiles('input[type="file"]', path.resolve(dirname, './image.png'), {
        force: true,
      })

      await saveDocAndAssert(page, '#action-save-draft')

      await expect(async () => {
        const { docs: draftDocs } = await payload.find({
          collection: draftWithUploadCollectionSlug,
          draft: true,
          overrideAccess: true,
          where: { id: { equals: publishedDoc.id } },
        })
        expect(draftDocs[0]!._status).toStrictEqual('draft')
        expect(draftDocs[0]!.filename).not.toStrictEqual(publishedDoc.filename)

        const { docs: mainDocs } = await payload.find({
          collection: draftWithUploadCollectionSlug,
          overrideAccess: true,
          where: { id: { equals: publishedDoc.id } },
        })
        expect(mainDocs[0]!.filename).toStrictEqual(publishedDoc.filename)
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })

    describe('file comparison', () => {
      const fileComparison = '.version-file-comparison'

      async function createDocWithTwoVersions({ newFilePath }: { newFilePath?: string }) {
        const publishedDoc = await payload.create({
          collection: draftWithUploadCollectionSlug,
          data: { _status: 'published', alt: 'Original image' },
          filePath: path.resolve(dirname, './image.jpg'),
          overrideAccess: true,
        })

        await payload.update({
          id: publishedDoc.id,
          collection: draftWithUploadCollectionSlug,
          data: { alt: 'Updated image' },
          draft: true,
          filePath: newFilePath,
          overrideAccess: true,
        })

        const { docs: versions } = await payload.findVersions({
          collection: draftWithUploadCollectionSlug,
          depth: 0,
          limit: 2,
          overrideAccess: true,
          sort: '-updatedAt',
          where: { parent: { equals: publishedDoc.id } },
        })

        return {
          newVersion: versions[0]!,
          oldVersion: versions[1]!,
          publishedDoc,
        }
      }

      test('should show the previous and current file above the field diffs', async ({}, testInfo) => {
        const { newVersion, oldVersion, publishedDoc } = await createDocWithTwoVersions({
          newFilePath: path.resolve(dirname, './image.png'),
        })

        // File versioning stores each version's file under its own name, so read the names from
        // the versions rather than from the document.
        const oldFilename = oldVersion.version.filename!
        const newFilename = newVersion.version.filename!

        expect(oldFilename).not.toBe(newFilename)

        await _navigateToDiffVersionView({
          adminRoute,
          collectionSlug: draftWithUploadCollectionSlug,
          docID: publishedDoc.id,
          page,
          serverURL,
          versionID: newVersion.id,
        })

        const comparison = page.locator(fileComparison)
        const fileFrom = comparison.locator('.version-file-comparison__side--from')
        const fileTo = comparison.locator('.version-file-comparison__side--to')

        await expect(page.locator('.view-version__diff-wrap > :first-child')).toHaveClass(
          /version-file-comparison/,
        )
        await expect(fileFrom.locator('.file-meta__url a')).toHaveText(oldFilename)
        await expect(fileTo.locator('.file-meta__url a')).toHaveText(newFilename)
        await expect(fileFrom.locator('img')).toHaveAttribute(
          'src',
          new RegExp(`version=${oldVersion.id}`),
        )
        await expect(fileTo.locator('img')).toHaveAttribute(
          'src',
          new RegExp(`version=${newVersion.id}`),
        )
        await expect
          .poll(() => fileFrom.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBeGreaterThan(0)
        await expect
          .poll(() => fileTo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBeGreaterThan(0)

        const scanResults = await runAxeScan({ include: [fileComparison], page, testInfo })

        expect(scanResults.violations.length).toBe(0)
      })

      test('should hide the file comparison when the file did not change and only modified fields are shown', async () => {
        const { newVersion, publishedDoc } = await createDocWithTwoVersions({})

        await _navigateToDiffVersionView({
          adminRoute,
          collectionSlug: draftWithUploadCollectionSlug,
          docID: publishedDoc.id,
          page,
          serverURL,
          versionID: newVersion.id,
        })

        await expect(page.locator(fileComparison)).toHaveCount(0)

        await page.locator('#modifiedOnly').uncheck()

        await expect(page.locator(fileComparison)).toBeVisible()
      })
    })

    test('should create a draft when duplicating a published upload document', async () => {
      const publishedDoc = await payload.create({
        collection: draftWithUploadCollectionSlug,
        data: {
          _status: 'published',
          alt: 'Original image',
        },
        filePath: path.resolve(dirname, './image.jpg'),
        overrideAccess: true,
      })

      await page.goto(uploadURL.edit(publishedDoc.id))
      await waitForFormReady(page)

      await openDocControls(page)
      await page.locator('#action-duplicate').click()
      await expect(page.locator('.payload-toast-container')).toContainText('successfully')
      await expect
        .poll(() => page.url(), { timeout: POLL_TOPASS_TIMEOUT })
        .not.toContain(publishedDoc.id)

      await expect(page.locator('.doc-controls__status .status__value')).toContainText('Draft')
      await waitForFormReady(page)

      const duplicatedDocID = new URL(page.url()).pathname.split('/').pop()

      await expect(async () => {
        const { docs: draftDocs } = await payload.find({
          collection: draftWithUploadCollectionSlug,
          draft: true,
          overrideAccess: true,
          where: { id: { equals: duplicatedDocID } },
        })
        expect(draftDocs[0]!._status).toStrictEqual('draft')

        const { docs: mainDocs } = await payload.find({
          collection: draftWithUploadCollectionSlug,
          overrideAccess: true,
          where: { id: { equals: duplicatedDocID } },
        })
        expect(mainDocs[0]!._status).toStrictEqual('draft')
      }).toPass({ timeout: POLL_TOPASS_TIMEOUT })
    })
  })

  describe('draft globals', () => {
    test('should show global versions view level action in globals versions view', async () => {
      const global = new AdminUrlUtil(serverURL, draftGlobalSlug)
      await page.goto(`${global.global(draftGlobalSlug)}/versions`)
      await expect(page.locator('.app-header .global-versions-button')).toHaveCount(1)
    })

    test('global — has versions tab', async () => {
      const global = new AdminUrlUtil(serverURL, draftGlobalSlug)
      await page.goto(global.global(draftGlobalSlug))

      const docURL = page.url()
      const pathname = new URL(docURL).pathname

      const versionsTab = page.locator('.doc-tab:has-text("Versions")')
      await versionsTab.waitFor({ state: 'visible' })
      await expect(() => expect(versionsTab).toBeTruthy()).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      const href = await versionsTab.getAttribute('href')
      await expect(() => expect(href).toBe(`${pathname}/versions`)).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })
    })

    test('global — respects max number of versions', async () => {
      await payload.updateGlobal({
        slug: draftWithMaxGlobalSlug,
        data: {
          title: 'initial title',
        },
        overrideAccess: true,
      })

      const global = new AdminUrlUtil(serverURL, draftWithMaxGlobalSlug)
      await page.goto(global.global(draftWithMaxGlobalSlug))

      const titleFieldInitial = page.locator('#field-title')
      await titleFieldInitial.fill('updated title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(titleFieldInitial).toHaveValue('updated title')

      const versionsTab = page.locator('.doc-tab', {
        hasText: '1',
      })

      await versionsTab.waitFor({ state: 'visible' })

      expect(versionsTab).toBeTruthy()

      const titleFieldUpdated = page.locator('#field-title')
      await titleFieldUpdated.fill('latest title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(titleFieldUpdated).toHaveValue('latest title')

      const versionsTabUpdated = page.locator('.doc-tab', {
        hasText: '1',
      })

      await versionsTabUpdated.waitFor({ state: 'visible' })

      expect(versionsTabUpdated).toBeTruthy()
    })

    test('global — has versions route', async () => {
      const global = new AdminUrlUtil(serverURL, autoSaveGlobalSlug)
      const versionsURL = `${global.global(autoSaveGlobalSlug)}/versions`
      await page.goto(versionsURL)
      await expect(() => {
        expect(page.url()).toMatch(/\/versions/)
      }).toPass({ intervals: [100], timeout: 10000 })
    })

    test('global - should show "save as draft" button when showSaveDraftButton is true', async () => {
      const url = new AdminUrlUtil(serverURL, autosaveWithDraftButtonGlobal)
      await page.goto(url.global(autosaveWithDraftButtonGlobal))
      await expect(page.locator('#action-save-draft')).toBeVisible()
    })

    test('global - should not show "save as draft" button when showSaveDraftButton is false', async () => {
      const url = new AdminUrlUtil(serverURL, autoSaveGlobalSlug)
      await page.goto(url.global(autoSaveGlobalSlug))
      await expect(page.locator('#action-save-draft')).toBeHidden()
    })

    test('global - should autosave', async () => {
      const url = new AdminUrlUtil(serverURL, autoSaveGlobalSlug)
      await page.goto(url.global(autoSaveGlobalSlug))
      const titleField = page.locator('#field-title')
      await titleField.fill('global title')
      await waitForAutoSaveToRunAndComplete(page)
      await expect(titleField).toHaveValue('global title')
      await page.goto(url.global(autoSaveGlobalSlug))
      await expect(page.locator('#field-title')).toHaveValue('global title')
    })

    test('should show changed status and published actions after autosaving and reloading a global', async () => {
      await payload.updateGlobal({
        slug: autosaveWithoutLocalizationGlobalSlug,
        data: { _status: 'published', title: 'published global' },
      })

      const url = new AdminUrlUtil(serverURL, autosaveWithoutLocalizationGlobalSlug)

      await page.goto(url.global(autosaveWithoutLocalizationGlobalSlug))
      await waitForFormReady(page)
      await expect(page.locator('.doc-controls__status .status__value')).toHaveText('Published')

      const autosaved = page.waitForResponse((response) => {
        const responseURL = new URL(response.url())

        return (
          response.request().method() === 'POST' &&
          responseURL.pathname.endsWith(`/globals/${autosaveWithoutLocalizationGlobalSlug}`) &&
          responseURL.searchParams.get('autosave') === 'true' &&
          response.ok()
        )
      })

      await page.locator('#field-title').fill('autosaved draft')
      await autosaved
      await page.reload()

      await expect(page.locator('#field-title')).toHaveValue('autosaved draft')
      await expect(page.locator('.doc-controls__status .status__value')).toHaveText('Changed')
      await expect(
        page.getByRole('button', { name: 'Revert to published', exact: true }),
      ).toBeVisible()
      await openDocControls(page)
      await expect(page.getByRole('menuitem', { name: 'Unpublish', exact: true })).toBeVisible()
    })

    test('globals — should hide publish button when access control prevents update', async () => {
      const url = new AdminUrlUtil(serverURL, disablePublishGlobalSlug)
      await page.goto(url.global(disablePublishGlobalSlug))
      await expect(page.locator('#action-save')).not.toBeAttached()
    })

    test('globals — should keep publish button hidden after saving draft when access control prevents update', async () => {
      const url = new AdminUrlUtil(serverURL, disablePublishGlobalSlug)
      await page.goto(url.global(disablePublishGlobalSlug))

      // Verify publish button is hidden on initial load
      await expect(page.locator('#action-save')).not.toBeAttached()

      // Update the title and save as draft
      await page.locator('#field-title').fill('updated global title')
      await saveDocAndAssert(page, '#action-save-draft')

      // Verify publish button is still hidden after saving as draft
      // This is the key regression test - before the fix, the button would appear after save
      await expect(page.locator('#action-save')).not.toBeAttached()
    })

    test('globals — should show unpublish button after publishing', async () => {
      await payload.updateGlobal({
        slug: simpleDraftGlobalSlug,
        data: { _status: 'published', title: 'published global' },
        overrideAccess: true,
      })

      const globalURL = new AdminUrlUtil(serverURL, simpleDraftGlobalSlug)
      await page.goto(globalURL.global(simpleDraftGlobalSlug))

      await openDocControls(page)
      await expect(page.locator('#action-unpublish')).toBeVisible()
    })

    test('globals — dot menu should only contain unpublish and copy to locale options', async () => {
      await payload.updateGlobal({
        slug: simpleDraftGlobalSlug,
        data: { _status: 'published', title: 'published global' },
        overrideAccess: true,
      })

      const globalURL = new AdminUrlUtil(serverURL, simpleDraftGlobalSlug)
      await page.goto(globalURL.global(simpleDraftGlobalSlug))

      await openDocControls(page)

      await expect(page.locator('#action-unpublish')).toBeVisible()
      await expect(page.locator('#copy-locale-data__button')).toBeVisible()
      await expect(page.locator('#action-create')).not.toBeAttached()
      await expect(page.locator('#action-delete')).not.toBeAttached()
      await expect(page.locator('#action-duplicate')).not.toBeAttached()
    })

    test('globals — should not increment version count when unpublishing', async () => {
      await payload.updateGlobal({
        slug: simpleDraftGlobalSlug,
        data: { _status: 'published', title: 'unpublish version count test' },
        overrideAccess: true,
      })

      const globalURL = new AdminUrlUtil(serverURL, simpleDraftGlobalSlug)
      await page.goto(globalURL.global(simpleDraftGlobalSlug))

      const versionsCountPill = page.locator(`.doc-tabs__tabs .pill-version-count`)
      await versionsCountPill.waitFor({ state: 'visible' })
      const countBefore = await versionsCountPill.textContent()

      await openDocControls(page)
      await page.locator('#action-unpublish').click()
      await page.locator('[id^="confirm-un-publish-"] [data-dialog-action="confirm"]').click()
      await expect(page.locator('.payload-toast-item')).toBeVisible()

      await expect.poll(() => versionsCountPill.textContent()).toBe(countBefore)
    })

    test('globals — should hide unpublish button when access control prevents update', async () => {
      await payload.updateGlobal({
        slug: disablePublishGlobalSlug,
        data: {
          _status: 'published',
          title: 'published global',
        },
        overrideAccess: true,
      })

      const url = new AdminUrlUtil(serverURL, disablePublishGlobalSlug)
      await page.goto(url.global(disablePublishGlobalSlug))

      // Verify unpublish button is hidden when user doesn't have publish permission
      await expect(page.locator('#action-unpublish')).not.toBeAttached()
    })

    test('global — should show versions drawer when SelectComparison more option is clicked', async () => {
      await payload.updateGlobal({
        slug: draftGlobalSlug,
        data: {
          title: 'initial title',
        },
        overrideAccess: true,
      })
      await payload.updateGlobal({
        slug: draftGlobalSlug,
        data: {
          title: 'initial title 2',
        },
        overrideAccess: true,
      })

      const url = new AdminUrlUtil(serverURL, draftGlobalSlug)
      await page.goto(`${url.global(draftGlobalSlug)}/versions`)

      const versionsTable = page.locator('.table table')
      await expect(versionsTable).toBeVisible()

      const versionAnchor = versionsTable.locator('tbody tr.row-1 td.cell-updatedAt a')
      await expect(versionAnchor).toBeVisible()
      const versionHref = await versionAnchor.getAttribute('href')
      await page.goto(`${serverURL}${versionHref}`)

      const compareFromContainer = page.locator(
        '.view-version__version-from .field-type.compare-version',
      )
      await expect(compareFromContainer).toBeVisible()

      const fromSelect = compareFromContainer.locator('.react-select .rs__control')
      await expect(fromSelect).toBeVisible()
      await fromSelect.click()

      const versionSelectMenu = getSelectMenu({ page })
      const moreVersions = versionSelectMenu.locator('.rs__option:has-text("More versions...")')
      await expect(moreVersions).toBeVisible()
      await moreVersions.click()

      const versionDrawer = page.locator('dialog.version-drawer')
      await expect(versionDrawer).toBeVisible()

      const versionsDrawerTableBody = versionDrawer.locator('main.versions table tbody')
      await expect(versionsDrawerTableBody).toBeVisible()
      await expect(versionsDrawerTableBody.locator('tr')).toHaveCount(2)
    })
  })

  describe('Scheduled publish', () => {
    // Required so test.use applies to the fixture page used in 'correctly sets a UTC date' test
    test.use({
      timezoneId: londonTimezone,
    })

    beforeAll(() => {
      url = new AdminUrlUtil(serverURL, draftCollectionSlug)
      autosaveURL = new AdminUrlUtil(serverURL, autosaveCollectionSlug)
    })

    describe('scheduling time bounds in the selected timezone', () => {
      test.use({ timezoneId: 'UTC' })

      const createdIDs: Config['collections'][typeof draftCollectionSlug]['id'][] = []

      test.afterEach(async () => {
        for (const id of createdIDs) {
          await payload.delete({ id, collection: draftCollectionSlug })
        }
        createdIDs.length = 0
      })

      test('should reopen the calendar at the selected scheduling month', async ({
        page: clockPage,
      }) => {
        const post = await payload.create({
          collection: draftCollectionSlug,
          data: { description: 'selected scheduling month', title: 'selected scheduling month' },
        })

        createdIDs.push(post.id)
        await clockPage.goto(
          formatAdminURL({
            adminRoute,
            path: `/collections/${draftCollectionSlug}/${post.id}`,
            serverURL,
          }),
        )
        await waitForFormReady(clockPage)
        // Keep TZDate's native prototype by loading it before installing the clock.
        await clockPage.clock.setSystemTime(new Date('2030-01-15T12:02:00Z'))
        await clockPage.locator('#schedule-publish-button').click()
        await clockPage.locator('.timezone-picker .rs__control').click()
        await getSelectMenu({ page: clockPage })
          .locator('.rs__option', { hasText: 'Paris' })
          .click()

        const input = clockPage.locator('.date-time-picker input')
        const calendar = clockPage.locator('.react-datepicker-popper')

        await input.fill('Feb 20, 2030 2:00 PM')
        await clockPage.keyboard.press('Enter')
        await clockPage
          .getByRole('heading', {
            name: 'Schedule publish for selected scheduling month',
            exact: true,
          })
          .click()
        await expect(calendar).toBeHidden()
        await input.click()
        await expect(calendar.locator('.react-datepicker__month-select')).toHaveValue('1')
        await expect(calendar.locator('.react-datepicker__year-select')).toHaveValue('2030')
        await expect(
          calendar.locator('.react-datepicker__day--020.react-datepicker__day--selected'),
        ).toBeVisible()
      })

      for (const { day, futureTime, now, pastTime, timezone } of [
        {
          day: 15,
          futureTime: '07:05',
          now: '2030-01-15T12:02:00Z',
          pastTime: '07:00',
          timezone: 'Eastern Time',
        },
        {
          day: 15,
          futureTime: '13:05',
          now: '2030-01-15T12:02:00Z',
          pastTime: '13:00',
          timezone: 'Paris',
        },
        {
          day: 15,
          futureTime: '19:05',
          now: '2030-01-16T00:02:00Z',
          pastTime: '19:00',
          timezone: 'Eastern Time',
        },
        {
          day: 16,
          futureTime: '05:05',
          now: '2030-01-15T20:02:00Z',
          pastTime: '05:00',
          timezone: 'Tokyo',
        },
      ]) {
        test(`should use ${timezone} at ${now} for empty and selected-date time bounds`, async ({
          page: clockPage,
        }) => {
          const post = await payload.create({
            collection: draftCollectionSlug,
            data: { description: 'timezone time bounds', title: 'timezone time bounds' },
          })

          createdIDs.push(post.id)
          await clockPage.goto(
            formatAdminURL({
              adminRoute,
              path: `/collections/${draftCollectionSlug}/${post.id}`,
              serverURL,
            }),
          )
          await waitForFormReady(clockPage)
          // Load the date library before replacing Date so TZDate keeps its native prototype.
          await clockPage.clock.setSystemTime(new Date(now))
          await clockPage.locator('#schedule-publish-button').click()
          await clockPage.locator('.timezone-picker .rs__control').click()
          await getSelectMenu({ page: clockPage })
            .locator('.rs__option', { hasText: timezone })
            .click()

          const input = clockPage.locator('.date-time-picker input')
          const pastSlot = clockPage
            .locator('.react-datepicker__time-list-item')
            .filter({ hasText: new RegExp(`^${pastTime}$`) })
          const futureSlot = clockPage
            .locator('.react-datepicker__time-list-item')
            .filter({ hasText: new RegExp(`^${futureTime}$`) })

          await input.click()
          await expect(input).toHaveValue('')
          const selectedDay = clockPage.locator(
            `.react-datepicker__day--${String(day).padStart(3, '0')}:not(.react-datepicker__day--outside-month)`,
          )
          const previousDay = clockPage.locator(
            `.react-datepicker__day--${String(day - 1).padStart(3, '0')}:not(.react-datepicker__day--outside-month)`,
          )

          await expect(selectedDay).toHaveClass(/react-datepicker__day--keyboard-selected/)
          await expect(previousDay).toHaveClass(/react-datepicker__day--disabled/)
          await expect(pastSlot).toHaveClass(/react-datepicker__time-list-item--disabled/)
          await expect(futureSlot).not.toHaveClass(/react-datepicker__time-list-item--disabled/)
          await selectedDay.click()
          await expect(input).not.toHaveValue('')
          await input.click()
          await expect(pastSlot).toHaveClass(/react-datepicker__time-list-item--disabled/)
          await expect(futureSlot).not.toHaveClass(/react-datepicker__time-list-item--disabled/)
          await clockPage
            .locator(
              `.react-datepicker__day--${String(day + 1).padStart(3, '0')}:not(.react-datepicker__day--outside-month)`,
            )
            .click()
          await input.click()
          await expect(
            clockPage.locator('.react-datepicker__time-list-item').filter({ hasText: /^08:00$/ }),
          ).not.toHaveClass(/react-datepicker__time-list-item--disabled/)
        })
      }
    })

    test('should keep a duplicate scheduled event as an error without clearing the date', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('duplicate scheduled event')
      await page.locator('#field-description').fill('duplicate scheduled event description')
      await saveDocAndAssert(page)
      await page.locator('#schedule-publish-button').click()

      const input = page.locator('.date-time-picker input')
      const rows = page.locator('.schedule-publish__upcoming tbody tr')
      const saveButton = page.locator('#scheduled-publish-save')

      await input.fill('Feb 21, 2050 12:00 AM')
      await page.keyboard.press('Enter')
      await saveButton.click()
      await expect(rows).toHaveCount(1)
      await expect(input).toHaveValue('')
      await input.fill('Feb 21, 2050 12:00 AM')
      await page.keyboard.press('Enter')
      const selectedDate = await input.inputValue()

      await saveButton.click()
      await expect(
        page.getByText(
          'This event is already scheduled for this time. Choose a different time or delete the existing event.',
          { exact: true },
        ),
      ).toBeVisible()
      await expect(input).toHaveValue(selectedDate)
      await expect(saveButton).toBeEnabled()
      await expect(rows).toHaveCount(1)

      await page.locator('.cell-delete .btn').click()
      await expect(rows).toHaveCount(0)
    })

    test('should schedule publish', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('scheduled publish')
      await page.locator('#field-description').fill('scheduled publish description')

      // schedule publish should not be available before document has been saved
      await expect(page.locator('#schedule-publish-button')).toBeHidden()

      // save draft then try to schedule publish
      await saveDocAndAssert(page, '#action-save-draft')
      await page.reload()
      await page.locator('#schedule-publish-button').click()

      // drawer should open
      await expect(page.locator('.drawer__header')).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Published', exact: true })).toBeChecked()
      // nothing in scheduled
      await expect(page.locator('.drawer__content')).toContainText('No upcoming events scheduled.')

      await page.locator('.date-time-picker input').fill('Feb 21, 2050 12:00 AM')
      await page.keyboard.press('Enter')

      // save the scheduled publish
      await page.locator('#scheduled-publish-save').click()

      // delete the scheduled event after it was made
      await page.locator('.cell-delete').locator('.btn').click()

      // see toast deleted successfully
      await expect(
        page.locator('.payload-toast-item:has-text("Deleted successfully.")'),
      ).toBeVisible()
    })

    test('should default to publish when scheduling a published document', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('scheduled publish')
      await page.locator('#field-description').fill('scheduled publish description')
      await saveDocAndAssert(page)
      await page.reload()
      await page.locator('#schedule-publish-button').click()

      await expect(page.locator('.drawer__header')).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Published', exact: true })).toBeChecked()
    })

    test('schedule publish config is respected', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('scheduled publish')
      await page.locator('#field-description').fill('scheduled publish description')

      // schedule publish should not be available before document has been saved
      await expect(page.locator('#schedule-publish-button')).toBeHidden()

      // save draft then try to schedule publish
      await saveDocAndAssert(page)
      await page.locator('#schedule-publish-button').click()

      // drawer should open
      await expect(page.locator('.drawer__header')).toBeVisible()
      // nothing in scheduled
      await expect(page.locator('.drawer__content')).toContainText('No upcoming events scheduled.')

      // set date and time
      await page.locator('.date-time-picker input').click()

      const listItem = page
        .locator('.react-datepicker__time-list .react-datepicker__time-list-item')
        .first()

      // We customised it in config to not contain a 12 hour clock
      await expect(async () => {
        await expect(listItem).toHaveText('00:00')
      }).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })
    })

    test('should not clip the calendar popup inside the schedule publish drawer', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('scheduled publish positioning')
      await page.locator('#field-description').fill('scheduled publish positioning description')

      await saveDocAndAssert(page)
      await page.locator('#schedule-publish-button').click()

      await expect(page.locator('.drawer__header')).toBeVisible()

      await page.locator('.date-time-picker input').click()

      const drawer = page.locator('dialog[id^="schedule-publish-"]')
      const popper = drawer.locator('.react-datepicker-popper')
      await expect(popper).toBeVisible()

      const isInsideDrawerScroll = await popper.evaluate(
        (el) => el.closest('.drawer__content-children') !== null,
      )
      expect(isInsideDrawerScroll).toBe(false)

      await expect(popper).toBeInViewport()
    })

    test('can still schedule publish once autosave is triggered', async () => {
      await page.goto(autosaveURL.create)
      await page.locator('#field-title').fill('scheduled publish')
      await page.locator('#field-description').fill('scheduled publish description')

      await saveDocAndAssert(page)

      await page.locator('#field-title').fill('scheduled publish updated')

      await waitForAutoSaveToRunAndComplete(page)

      await expect(async () => {
        await expect(page.locator('#schedule-publish-button')).toBeVisible()
      }).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })
    })

    test('correctly sets a UTC date for the chosen timezone', async ({ page: localPage }) => {
      const post = await payload.create({
        collection: draftCollectionSlug,
        data: {
          description: 'new description',
          title: 'new post',
        },
        overrideAccess: true,
      })

      await localPage.goto(
        formatAdminURL({
          adminRoute,
          path: `/collections/${draftCollectionSlug}/${post.id}`,
          serverURL,
        }),
      )

      await waitForFormReady(localPage)
      await localPage.locator('#schedule-publish-button').click()

      const drawerContent = localPage.locator('.schedule-publish__scheduler')
      const dropdownControlSelector = drawerContent.locator(`.timezone-picker .rs__control`)
      await dropdownControlSelector.click()
      await getSelectMenu({ page: localPage }).locator('.rs__option', { hasText: 'Paris' }).click()

      const dateInput = drawerContent.locator('.date-time-picker__input-wrapper input')
      // Create a date for 2049-01-01 18:00:00 UTC, so it is timezone-invariant across CI environments
      const date = new Date(Date.UTC(2049, 0, 1, 18, 0))
      await dateInput.fill(date.toISOString())
      await localPage.keyboard.press('Enter')

      const saveButton = drawerContent.locator('.schedule-publish__actions button')
      await saveButton.click()

      const upcomingContent = localPage.locator('.schedule-publish__upcoming')
      const createdDate = await upcomingContent.locator('.row-1 .cell-waitUntil').textContent()

      await expect(() => {
        expect(createdDate).toContain('6:00:00 PM')
      }).toPass({ intervals: [100], timeout: 10000 })

      const {
        docs: [createdJob],
      } = await payload.find({
        collection: 'payload-jobs',
        overrideAccess: true,
        where: {
          'input.doc.value': {
            equals: String(post.id),
          },
        },
      })

      expect(createdJob).toBeTruthy()

      expect(createdJob?.waitUntil).toEqual('2049-01-01T17:00:00.000Z')
    })

    test('greys out past times in the date picker', async () => {
      await page.goto(url.create)
      await page.locator('#field-title').fill('test past times')
      await page.locator('#field-description').fill('test past times description')

      await saveDocAndAssert(page)
      await page.locator('#schedule-publish-button').click()
      await expect(page.locator('.drawer__header')).toBeVisible()

      await page.locator('.date-time-picker input').click()
      const popper = page.locator('.react-datepicker-popper')
      await expect(popper).toBeVisible()

      // With no date selected, times before now should be disabled (minTime = now)
      const firstTimeItem = popper.locator('.react-datepicker__time-list-item').first()
      await expect(firstTimeItem).toHaveClass(/react-datepicker__time-list-item--disabled/)

      // Select a far-future date — minTime becomes startOfDay, enabling all times
      await popper.locator('.react-datepicker__year-select').selectOption('2050')
      await popper.locator('.react-datepicker__month-select').selectOption('1') // February
      await popper
        .locator(
          `.react-datepicker__day--021:not(.react-datepicker__day--outside-month):not(.react-datepicker__day--disabled)`,
        )
        .first()
        .click()

      await expect(firstTimeItem).not.toHaveClass(/react-datepicker__time-list-item--disabled/)
    })
  })

  describe('Collections - publish specific locale', () => {
    beforeAll(() => {
      url = new AdminUrlUtil(serverURL, localizedCollectionSlug)
    })

    test('should show publish all locales dropdown', async () => {
      await page.goto(url.create)
      const publishOptions = page.locator('.doc-controls__controls .popup')

      await expect(publishOptions).toBeVisible()
    })

    test('should show option to publish current locale', async () => {
      await page.goto(url.create)
      const publishButton = page.locator('#action-save')

      await expect(publishButton).toContainText('English')
    })

    test('should publish specific locale', async () => {
      await page.goto(url.create)
      await changeLocale(page, 'es')
      const textField = page.locator('#field-text')
      const status = page.locator('.status__value')

      await textField.fill('spanish published')
      await saveDocAndAssert(page)
      await expect(status).toContainText('Published')

      await textField.fill('spanish draft')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(status).toContainText('Changed')

      await changeLocale(page, 'en')
      await textField.fill('english published')

      const publishButton = page.locator('#action-save')
      await expect(publishButton).toContainText('English')
      await publishButton.click()

      await wait(500)

      await expect(async () => {
        await expect(
          page.locator('.payload-toast-item:has-text("Updated successfully.")'),
        ).toBeVisible()
      }).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      const id = await page.locator('.id-label').getAttribute('title')

      const data = await payload.find({
        collection: localizedCollectionSlug,
        locale: '*',
        overrideAccess: true,
        where: {
          id: { equals: id },
        },
      })

      const publishedDoc = data.docs[0]

      expect(publishedDoc.text).toStrictEqual({
        en: 'english published',
        es: 'spanish published',
      })
    })

    test('should preserve block metadata when publishing specific locale after initial save without blocks', async () => {
      // This reproduces the bug where:
      // 1. A doc is saved without blocks (autosave fires before blocks are added)
      // 2. Blocks are added
      // 3. Publishing a specific locale drops blockType/id
      await page.goto(url.create)
      const textField = page.locator('#field-text')

      // Step 1: Create and save a document without blocks
      await textField.fill('english text')
      await saveDocAndAssert(page, '#action-save-draft')

      const id = await page.locator('.id-label').getAttribute('title')

      // Step 2: Add a block via API (simpler and more reliable than UI interaction)
      await payload.update({
        id,
        collection: localizedCollectionSlug,
        data: {
          blocks: [
            {
              blockText: 'Block content for English',
              blockType: 'localizedTextBlock',
            },
          ],
        },
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      // Step 3: Publish specific locale (English) via API
      const published = await payload.update({
        id,
        collection: localizedCollectionSlug,
        data: {
          _status: 'published',
          blocks: [
            {
              blockText: 'Block content for English',
              blockType: 'localizedTextBlock',
            },
          ],
          text: 'english text',
        },
        draft: false,
        locale: 'en',
        overrideAccess: true,
      })

      // Step 4: Verify blocks survived with metadata intact
      expect(published.blocks).toHaveLength(1)
      expect(published.blocks![0].blockType).toBe('localizedTextBlock')
      expect(published.blocks![0].id).toBeDefined()

      // Step 5: Verify via find (reload from DB)
      const data = await payload.find({
        collection: localizedCollectionSlug,
        overrideAccess: true,
        where: {
          id: { equals: id },
        },
      })

      const found = data.docs[0]
      expect(found.blocks).toHaveLength(1)
      expect(found.blocks![0].blockType).toBe('localizedTextBlock')
      expect(found.blocks![0].id).toBeDefined()
    })
  })

  describe('Collections with draft validation', () => {
    beforeAll(() => {
      autosaveWithDraftValidateURL = new AdminUrlUtil(serverURL, autosaveWithDraftValidateSlug)
      draftWithValidateURL = new AdminUrlUtil(serverURL, draftWithValidateCollectionSlug)
      draftWithChangeHookURL = new AdminUrlUtil(serverURL, draftWithChangeHookCollectionSlug)
    })

    test('- can save', async () => {
      await page.goto(draftWithValidateURL.create)

      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')
      await saveDocAndAssert(page, '#action-save-draft')

      await expect(titleField).toBeEnabled()
      await titleField.fill('New title')
      await saveDocAndAssert(page, '#action-save-draft')

      await page.reload()

      // Ensure its saved
      await expect(page.locator('#field-title')).toHaveValue('New title')
    })

    test.skip('- can save draft with error thrown in beforeChange hook and continue editing without being shown publishing validation', async () => {
      // TODO: This test is skipped, because it relied on invalid, flaky toast behavior and never actually succeeded. It asseted the following:
      // 1. save: success toast
      // 2. save: beforeChange error thrown, but no error toast
      // This passed because the second toast check checked the first toast - because back when this test was written, we were not closing outdated toasts.
      // In reality, this should have never passed, as the second toast thrown is an error
      await page.goto(draftWithChangeHookURL.create)

      const titleField = page.locator('#field-title')
      const descriptionField = page.locator('#field-description')

      await titleField.fill('Initial title')
      await descriptionField.fill('Initial description')
      await saveDocAndAssert(page, '#action-save-draft')

      // Provoke an error being thrown in the beforeChange hook
      await titleField.fill('Invalid title')
      await saveDocAndAssert(page, '#action-save-draft')

      // Verify that the form retains its client state and that no validation errors are shown
      await expect(page.locator('#field-title')).toHaveValue('Invalid title')
      await expect(page.locator('#field-description')).toHaveValue('Initial description')
      await expect(page.locator('.field-error')).toHaveCount(0)

      // Make another field invalid
      await descriptionField.fill('')

      // Verify that no validation errors are shown even after the debounced validation would have been triggered and processed.
      await wait(2000)
      await expect(page.locator('.field-error')).toHaveCount(0)

      // Make the form valid again (`beforeChange` hook not throwing, `required` validation passing)
      await titleField.fill('New valid title')
      await descriptionField.fill('New valid description')
      await saveDocAndAssert(page, '#action-save-draft')

      // Verify that valid draft submissions can be saved
      await expect(page.locator('#field-title')).toHaveValue('New valid title')
      await expect(page.locator('#field-description')).toHaveValue('New valid description')
      await expect(page.locator('.field-error')).toHaveCount(0)

      await page.reload()

      // Verify that valid draft submissions are persisted
      await expect(page.locator('#field-title')).toHaveValue('New valid title')
      await expect(page.locator('#field-description')).toHaveValue('New valid description')
      await expect(page.locator('.field-error')).toHaveCount(0)
    })

    test('- can safely trigger validation errors and then continue editing', async () => {
      await page.goto(draftWithValidateURL.create)

      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')
      await saveDocAndAssert(page, '#action-save-draft')
      await page.reload()

      await expect(titleField).toBeEnabled()
      await titleField.fill('')
      await saveDocAndAssert(page, '#action-save-draft', 'error')

      const parentFieldType = page.locator('.field-type:has(#field-title)')

      await expect(page.locator('.tooltip--show')).toBeVisible()
      await expect(parentFieldType).toHaveClass(/error/)

      await titleField.fill('New title')

      await saveDocAndAssert(page, '#action-save-draft')

      await page.reload()

      // Ensure its saved
      await expect(page.locator('#field-title')).toHaveValue('New title')
    })

    test('- shows a prevent leave alert when form is submitted but invalid', async () => {
      await page.goto(draftWithValidateURL.create)

      // Flag to check against if window alert has been displayed and dismissed since we can only check via events
      let alertDisplayed = false

      async function dismissAlert(dialog: Dialog) {
        alertDisplayed = true

        await dialog.dismiss()
      }

      async function acceptAlert(dialog: Dialog) {
        await dialog.accept()
      }

      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')
      await saveDocAndAssert(page, '#action-save-draft')

      // Remove required data, then let autosave trigger
      await expect(titleField).toBeEnabled()
      await titleField.fill('')
      await saveDocAndAssert(page, '#action-save-draft', 'error')

      // Expect the prevent leave and then dismiss it
      page.on('dialog', dismissAlert)
      await expect(async () => {
        await page.reload({ timeout: 500 }) // custom short timeout since we want this to fail
      }).not.toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      await expect(() => {
        expect(alertDisplayed).toEqual(true)
      }).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      // Remove event listener and reset our flag
      page.removeListener('dialog', dismissAlert)

      await expect(page.locator('#field-title')).toHaveValue('')

      // Now has updated data
      await titleField.fill('New title')
      await saveDocAndAssert(page, '#action-save-draft')
      await expect(page.locator('#field-title')).toHaveValue('New title')

      await page.reload()

      page.on('dialog', acceptAlert)

      // Ensure data is saved
      await expect(page.locator('#field-title')).toHaveValue('New title')

      // Fill with invalid data again, then reload and accept the warning, should contain previous data
      await titleField.fill('')

      await page.reload()

      await expect(titleField).toBeEnabled()

      // Contains previous data
      await expect(page.locator('#field-title')).toHaveValue('New title')

      // Remove listener
      page.removeListener('dialog', acceptAlert)
    })

    test('- with autosave - can save', async () => {
      await page.goto(autosaveWithDraftValidateURL.create)

      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')
      await saveDocAndAssert(page, '#action-save-draft')

      await expect(titleField).toBeEnabled()
      await titleField.fill('New title')
      await waitForAutoSaveToRunAndComplete(page)

      await page.reload()

      // Ensure its saved
      await expect(page.locator('#field-title')).toHaveValue('New title')
    })

    test('- with autosave - can safely trigger validation errors and then continue editing', async () => {
      // This test has to make sure we don't enter an infinite loop when draft.validate is on and we have autosave enabled
      await page.goto(autosaveWithDraftValidateURL.create)

      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')
      await saveDocAndAssert(page, '#action-save-draft')
      await page.reload()

      await expect(titleField).toBeEnabled()
      await titleField.fill('')
      await waitForAutoSaveToRunAndComplete(page, 'error')

      // The previous autosave's indicator can still be showing, so wait for the save itself.
      const autosaved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes('autosave=true') &&
          response.ok(),
      )
      await titleField.fill('New title')
      await autosaved

      await page.reload()

      // Ensure its saved
      await expect(page.locator('#field-title')).toHaveValue('New title')
    })

    test('- with autosave - shows a prevent leave alert when form is submitted but invalid', async () => {
      await page.goto(autosaveWithDraftValidateURL.create)

      // Flag to check against if window alert has been displayed and dismissed since we can only check via events
      let alertDisplayed = false

      async function dismissAlert(dialog: Dialog) {
        alertDisplayed = true

        await dialog.dismiss()
      }

      async function acceptAlert(dialog: Dialog) {
        await dialog.accept()
      }

      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')
      await saveDocAndAssert(page, '#action-save-draft')

      // Remove required data, then let autosave trigger
      await expect(titleField).toBeEnabled()
      await titleField.fill('')
      await waitForAutoSaveToRunAndComplete(page, 'error')

      // Expect the prevent leave and then dismiss it
      page.on('dialog', dismissAlert)
      await expect(async () => {
        await page.reload({ timeout: 500 }) // custom short timeout since we want this to fail
      }).not.toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      await expect(() => {
        expect(alertDisplayed).toEqual(true)
      }).toPass({
        timeout: POLL_TOPASS_TIMEOUT,
      })

      // Remove event listener and reset our flag
      page.removeListener('dialog', dismissAlert)

      await expect(page.locator('#field-title')).toHaveValue('')

      // Now has updated data
      // The previous autosave's indicator can still be showing, so wait for the save itself.
      const autosaved = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().includes('autosave=true') &&
          response.ok(),
      )
      await titleField.fill('New title')
      await autosaved
      await expect(page.locator('#field-title')).toHaveValue('New title')

      await page.reload()

      page.on('dialog', acceptAlert)

      // Ensure data is saved
      await expect(page.locator('#field-title')).toHaveValue('New title')

      // Fill with invalid data again, then reload and accept the warning, should contain previous data
      await titleField.fill('')

      await waitForAutoSaveToRunAndComplete(page, 'error')

      await page.reload()

      await expect(titleField).toBeEnabled()

      // Contains previous data
      await expect(page.locator('#field-title')).toHaveValue('New title')

      // Remove listener
      page.removeListener('dialog', acceptAlert)
    })

    test('- with autosave - applies field hooks to form state after autosave runs', async () => {
      const url = new AdminUrlUtil(serverURL, autosaveCollectionSlug)
      await page.goto(url.create)
      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')

      await waitForAutoSaveToRunAndComplete(page)

      const computedTitleField = page.locator('#field-computedTitle')
      await expect(computedTitleField).toHaveValue('Initial')
    })

    test('- with autosave - does not override local changes to form state after autosave runs', async () => {
      const url = new AdminUrlUtil(serverURL, autosaveCollectionSlug)
      await page.goto(url.create)
      await waitForFormReady(page)
      const titleField = page.locator('#field-title')

      // press slower than the autosave interval, but not faster than the response and processing
      await titleField.pressSequentially('Initial', {
        delay: 150,
      })

      await waitForAutoSaveToRunAndComplete(page)

      await expect(titleField).toHaveValue('Initial')
      const computedTitleField = page.locator('#field-computedTitle')
      await expect(computedTitleField).toHaveValue('Initial')
    })

    test('- with autosave - does not override local changes to form state after autosave runs within document drawer', async () => {
      await payload.create({
        collection: autosaveCollectionSlug,
        data: {
          description: 'some description',
          title: 'This is a test',
        },
        overrideAccess: true,
      })

      const url = new AdminUrlUtil(serverURL, postsCollectionSlug)
      await page.goto(url.create)

      await page.locator('#field-relationToAutosaves .rs__control').click()
      await page.locator('.rs__option:has-text("This is a test")').click()

      await openDocDrawer(
        page,
        '#field-relationToAutosaves .relationship--single-value__drawer-toggler',
      )

      const titleField = page.locator('[id^=doc-drawer_autosave-posts_1_] input[name="title"]')

      await titleField.fill('')

      // press slower than the autosave interval, but not faster than the response and processing
      await titleField.pressSequentially('Initial', {
        delay: 100,
      })

      const drawer = page.locator('[id^=doc-drawer_autosave-posts_1_]')

      await waitForAutoSaveToRunAndComplete(drawer)

      await expect(titleField).toHaveValue('Initial')
    })

    test('- with autosave - does not display success toast after autosave complete', async () => {
      const url = new AdminUrlUtil(serverURL, autosaveCollectionSlug)
      await page.goto(url.create)
      const titleField = page.locator('#field-title')
      await titleField.fill('Initial')

      let hasDisplayedToast = false

      const startTime = Date.now()
      const timeout = 5000
      const interval = 100

      while (Date.now() - startTime < timeout) {
        const isHidden = await page.locator('.payload-toast-item').isHidden()
        console.log(`Toast is hidden: ${isHidden}`)

        // eslint-disable-next-line playwright/no-conditional-in-test
        if (!isHidden) {
          hasDisplayedToast = true
          break
        }

        await wait(interval)
      }

      expect(hasDisplayedToast).toBe(false)
    })
  })

  describe('Globals - publish individual locale', () => {
    beforeAll(() => {
      url = new AdminUrlUtil(serverURL, localizedGlobalSlug)
    })

    test('should show publish all locales dropdown', async () => {
      await page.goto(url.global(localizedGlobalSlug))
      const publishOptions = page.locator('.doc-controls__controls .popup')

      await expect(publishOptions).toBeVisible()
    })

    test('should show option to publish current locale', async () => {
      await page.goto(url.global(localizedGlobalSlug))
      const publishButton = page.locator('#action-save')

      await expect(publishButton).toContainText('English')
    })
  })

  describe('Versions diff view', () => {
    let postID: string
    let versionID: string
    let oldVersionID: string
    let diffID: string
    let diffDoc: Diff
    let versionDiffID: string

    beforeAll(() => {
      url = new AdminUrlUtil(serverURL, draftCollectionSlug)
    })

    beforeEach(async () => {
      const newPost = await payload.create({
        collection: draftCollectionSlug,
        data: {
          description: 'new description',
          title: 'new post',
        },
        depth: 0,
        overrideAccess: true,
      })

      postID = newPost.id

      await payload.update({
        id: postID,
        collection: draftCollectionSlug,
        data: {
          blocksField: [
            {
              blockName: 'block1',
              blockType: 'block',
              text: 'block text',
            },
          ],
          description: 'draft description',
          title: 'current draft post title',
        },
        depth: 0,
        draft: true,
        overrideAccess: true,
      })

      const versions = await payload.findVersions({
        collection: draftCollectionSlug,
        depth: 0,
        limit: 2,
        overrideAccess: true,
        where: {
          parent: { equals: postID },
        },
      })

      versionID = versions.docs[0].id
      oldVersionID = versions.docs[1].id

      diffDoc = (
        await payload.find({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
        })
      ).docs[0] as Diff

      diffID = diffDoc.id

      const versionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
          where: {
            parent: { equals: diffID },
          },
        })
      ).docs[0] as Diff

      versionDiffID = versionDiff.id
    })

    async function navigateToDraftVersionView(versionID: string) {
      const versionURL = formatAdminURL({
        adminRoute,
        path: `/collections/${draftCollectionSlug}/${postID}/versions/${versionID}`,
        serverURL,
      })
      await page.goto(versionURL)
      await expect(page.locator('.render-field-diffs').first()).toBeVisible()
    }

    async function navigateToDiffVersionView(versionID?: string) {
      await _navigateToDiffVersionView({
        adminRoute,
        collectionSlug: diffCollectionSlug,
        docID: diffID,
        page,
        serverURL,
        versionID: versionID ?? versionDiffID,
      })
    }

    test('should render diff', async () => {
      await navigateToDraftVersionView(versionID)
      expect(true).toBe(true)
    })

    test('should show the current version title in step nav for all versions', async () => {
      await navigateToDraftVersionView(versionID)
      // Document title part of the step nav should be the current version title
      await expect(page.locator('.step-nav')).toContainText('current draft post title')

      await navigateToDraftVersionView(oldVersionID)
      // Document title part of the step nav should still be the current version title
      await expect(page.locator('.step-nav')).toContainText('current draft post title')
    })

    test('should render diff for nested fields', async () => {
      await navigateToDraftVersionView(versionID)

      const blocksDiffLabel = page.getByText('Blocks Field', { exact: true })
      await expect(blocksDiffLabel).toBeVisible()

      const blocksDiff = page.locator('.iterable-diff', { has: blocksDiffLabel })
      await expect(blocksDiff).toBeVisible()

      const blocksDiffRows = blocksDiff.locator('.iterable-diff__rows')
      await expect(blocksDiffRows).toBeVisible()

      const firstBlocksDiffRow = blocksDiffRows.locator('.iterable-diff__row').first()
      await expect(firstBlocksDiffRow).toBeVisible()

      const firstBlockDiffLabel = firstBlocksDiffRow.getByText('Block 01', { exact: true })
      await expect(firstBlockDiffLabel).toBeVisible()
    })

    test('should render diff collapser for nested fields', async () => {
      await navigateToDraftVersionView(versionID)

      const blocksDiffLabel = page.getByText('Blocks Field', { exact: true })
      await expect(blocksDiffLabel).toBeVisible()

      // Expect iterable rows diff to be visible
      const blocksDiff = page.locator('.iterable-diff', { has: blocksDiffLabel })
      await expect(blocksDiff).toBeVisible()

      // Collapse to show iterable fields change count
      await blocksDiff.locator('.diff-collapser__toggle-button').first().click()

      // Expect iterable change count to be visible
      const iterableChangeCount = blocksDiff.locator('.diff-collapser__field-change-count').first()
      await expect(iterableChangeCount).toHaveText('2 changed fields')

      await blocksDiff.locator('.diff-collapser__toggle-button').first().click()

      // Expect iterable rows to be visible
      const blocksDiffRows = blocksDiff.locator('.iterable-diff__rows')
      await expect(blocksDiffRows).toBeVisible()

      // Expect first iterable row to be visible
      const firstBlocksDiffRow = blocksDiffRows.locator('.iterable-diff__row').first()
      await expect(firstBlocksDiffRow).toBeVisible()

      await firstBlocksDiffRow.locator('.diff-collapser__toggle-button').first().click()
      // Expect first row change count to be visible
      const firstBlocksDiffRowChangeCount = firstBlocksDiffRow
        .locator('.diff-collapser__field-change-count')
        .first()
      await expect(firstBlocksDiffRowChangeCount).toHaveText('2 changed fields')
      await firstBlocksDiffRow.locator('.diff-collapser__toggle-button').first().click()

      // Expect collapser content to be visible
      const diffCollapserContent = blocksDiffRows.locator('.diff-collapser__content')
      await expect(diffCollapserContent).toBeVisible()

      // Expect toggle button to be visible
      const toggleButton = firstBlocksDiffRow.locator('.diff-collapser__toggle-button').first()
      await expect(toggleButton).toBeVisible()

      // Collapse content
      await toggleButton.click()

      // Expect collapser content to be hidden
      await expect(diffCollapserContent).toBeHidden()

      // Uncollapse content
      await toggleButton.click()

      // Expect collapser content to be visible
      await expect(diffCollapserContent).toBeVisible()
    })

    test('correctly renders diff for array fields', async () => {
      await navigateToDiffVersionView()

      const textInArray = page.locator('[data-field-path="array.0.textInArray"]')

      await expectDiffContent({
        locator: textInArray.locator('.html-diff__diff-old'),
        text: 'textInArray',
      })
      await expect(textInArray.locator('.html-diff__diff-new')).toHaveText('textInArray2')
    })

    test('correctly renders diff for localized array fields', async () => {
      await navigateToDiffVersionView()

      const textInArray = page
        .locator('[data-field-path="arrayLocalized"][data-locale="en"]')
        .locator('[data-field-path="arrayLocalized.0.textInArrayLocalized"]')

      await expectDiffContent({
        locator: textInArray.locator('.html-diff__diff-old'),
        text: 'textInArrayLocalized',
      })
      await expect(textInArray.locator('.html-diff__diff-new')).toHaveText('textInArrayLocalized2')
    })

    test('correctly renders modified-only diff for localized array fields', async () => {
      await navigateToDiffVersionView()

      const textInArrayES = page.locator('[data-field-path="arrayLocalized"][data-locale="es"]')

      await expect(textInArrayES).toBeHidden()

      await page.locator('#modifiedOnly').click()

      await expect(textInArrayES).toContainText('No Array Localizeds found')
    })

    test('correctly renders diff for block fields', async () => {
      await navigateToDiffVersionView()

      const textInBlock = page.locator('[data-field-path="blocks.0.textInBlock"]')

      await expectDiffContent({
        locator: textInBlock.locator('.html-diff__diff-old'),
        text: 'textInBlock',
      })
      await expect(textInBlock.locator('.html-diff__diff-new')).toHaveText('textInBlock2')
    })

    test('correctly renders diff for collapsibles within block fields', async () => {
      await navigateToDiffVersionView()

      const textInBlock = page.locator(
        '[data-field-path="blocks.1.textInCollapsibleInCollapsibleBlock"]',
      )

      await expectDiffContent({
        locator: textInBlock.locator('.html-diff__diff-old'),
        text: 'textInCollapsibleInCollapsibleBlock',
      })
      await expect(textInBlock.locator('.html-diff__diff-new')).toHaveText(
        'textInCollapsibleInCollapsibleBlock2',
      )
    })

    test('correctly renders diff for rows within block fields', async () => {
      await navigateToDiffVersionView()

      const textInBlock = page.locator('[data-field-path="blocks.1.textInRowInCollapsibleBlock"]')

      await expectDiffContent({
        locator: textInBlock.locator('.html-diff__diff-old'),
        text: 'textInRowInCollapsibleBlock',
      })
      await expect(textInBlock.locator('.html-diff__diff-new')).toHaveText(
        'textInRowInCollapsibleBlock2',
      )
    })

    test('should render a replaced block when both block schemas contain unnamed layouts', async () => {
      await payload.update({
        id: diffID,
        collection: diffCollectionSlug,
        data: {
          blocks: diffDoc.blocks?.map((block, i) => {
            if (i === 1) {
              return {
                blockType: 'TabsBlock',
                namedTab1InBlock: {
                  textInNamedTab1InBlock: 'replacement named tab',
                },
                textInRowInUnnamedTab2InBlock: 'replacement row',
                textInUnnamedTab2InBlock: 'replacement unnamed tab',
              }
            }

            return block
          }),
        },
        overrideAccess: true,
      })

      const latestVersionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          where: {
            parent: { equals: diffID },
          },
          overrideAccess: true,
        })
      ).docs[0] as Diff

      await navigateToDiffVersionView(latestVersionDiff.id)

      const sourceField = page.locator('[data-field-path="blocks.1.textInRowInCollapsibleBlock"]')
      await expectDiffContent({
        locator: sourceField.locator('.html-diff__diff-old'),
        text: 'textInRowInCollapsibleBlock2',
      })

      const replacementField = page.locator(
        '[data-field-path="blocks.1.textInRowInUnnamedTab2InBlock"]',
      )
      await expect(replacementField.locator('.html-diff__diff-new')).toHaveText('replacement row')

      const blocks = page.locator('[data-field-path="blocks"]')
      await blocks.locator('.diff-collapser__toggle-button').first().click()
      await expect(blocks.locator('.diff-collapser__field-change-count').first()).toHaveText(
        '5 changed fields',
      )

      await blocks.locator('.diff-collapser__toggle-button').first().click()
      const changedRow = blocks.locator('.iterable-diff__row', {
        has: page.getByText('Block 02', { exact: true }),
      })
      await changedRow.locator('.diff-collapser__toggle-button').first().click()
      await expect(changedRow.locator('.diff-collapser__field-change-count')).toHaveText(
        '5 changed fields',
      )
    })

    test('correctly renders diff for named tabs within block fields', async () => {
      await navigateToDiffVersionView()

      const textInBlock = page.locator(
        '[data-field-path="blocks.2.namedTab1InBlock.textInNamedTab1InBlock"]',
      )

      await expectDiffContent({
        locator: textInBlock.locator('.html-diff__diff-old'),
        text: 'textInNamedTab1InBlock',
      })
      await expect(textInBlock.locator('.html-diff__diff-new')).toHaveText(
        'textInNamedTab1InBlock2',
      )
    })

    test('correctly renders diff for unnamed tabs within block fields', async () => {
      await navigateToDiffVersionView()

      const textInBlock = page.locator('[data-field-path="blocks.2.textInUnnamedTab2InBlock"]')

      await expectDiffContent({
        locator: textInBlock.locator('.html-diff__diff-old'),
        text: 'textInUnnamedTab2InBlock',
      })
      await expect(textInBlock.locator('.html-diff__diff-new')).toHaveText(
        'textInUnnamedTab2InBlock2',
      )
    })

    test('correctly renders diff for text within rows within unnamed tabs within block fields', async () => {
      await navigateToDiffVersionView()

      const textInBlock = page.locator('[data-field-path="blocks.2.textInRowInUnnamedTab2InBlock"]')

      await expectDiffContent({
        locator: textInBlock.locator('.html-diff__diff-old'),
        text: 'textInRowInUnnamedTab2InBlock',
      })
      await expect(textInBlock.locator('.html-diff__diff-new')).toHaveText(
        'textInRowInUnnamedTab2InBlock2',
      )
    })

    test('correctly renders diff for checkbox fields', async () => {
      await navigateToDiffVersionView()

      const checkbox = page.locator('[data-field-path="checkbox"]')

      await expect(checkbox.locator('.checkbox-diff__label--delete')).toHaveText('Checked')
      await expect(checkbox.locator('.checkbox-diff__label--create')).toHaveText('Unchecked')
    })

    test('correctly renders diff for code fields', async () => {
      await navigateToDiffVersionView()

      const code = page.locator('[data-field-path="code"]')

      await expectDiffContent({ locator: code.locator('.html-diff__diff-old'), text: 'code' })
      await expect(code.locator('.html-diff__diff-new')).toHaveText('code2')
    })

    test('correctly renders diff for collapsible fields', async () => {
      await navigateToDiffVersionView()

      const collapsible = page.locator('[data-field-path="textInCollapsible"]')

      await expectDiffContent({
        locator: collapsible.locator('.html-diff__diff-old'),
        text: 'textInCollapsible',
      })
      await expect(collapsible.locator('.html-diff__diff-new')).toHaveText('textInCollapsible2')
    })

    test('correctly renders diff for date fields', async () => {
      await navigateToDiffVersionView()

      const date = page.locator('[data-field-path="date"]')

      await expectDiffContent({
        locator: date.locator('.html-diff__diff-old'),
        shouldContain: true,
        text: ' 2021, ',
      })
      await expect(date.locator('.html-diff__diff-new')).toContainText(' 2023, ')
      // Do not check for exact date, as it may vary based on
      // timezone of the test runner which could cause flakiness
    })

    test('correctly renders diff for email fields', async () => {
      await navigateToDiffVersionView()

      const email = page.locator('[data-field-path="email"]')

      await expectDiffContent({
        locator: email.locator('.html-diff__diff-old'),
        text: 'email@email.com',
      })
      await expect(email.locator('.html-diff__diff-new')).toHaveText('email2@email.com')
    })

    test('correctly renders diff for named group fields', async () => {
      await navigateToDiffVersionView()

      await expect(
        page.locator('[data-field-path="group"] .diff-collapser__label').first(),
      ).toHaveText('Group')

      const group = page.locator('[data-field-path="group.textInGroup"]')

      await expectDiffContent({
        locator: group.locator('.html-diff__diff-old'),
        text: 'textInGroup',
      })
      await expect(group.locator('.html-diff__diff-new')).toHaveText('textInGroup2')
    })

    test('correctly renders diff for unnamed, unlabeled group fields', async () => {
      await navigateToDiffVersionView()

      await expect(
        page.locator('[data-field-path="_index-9"] .diff-collapser__label').first(),
      ).toHaveText('<Unnamed Group>')

      const group = page.locator('[data-field-path="textInUnnamedGroup"]')

      await expectDiffContent({
        locator: group.locator('.html-diff__diff-old'),
        text: 'textInUnnamedGroup',
      })
      await expect(group.locator('.html-diff__diff-new')).toHaveText('textInUnnamedGroup2')
    })

    test('correctly renders diff for unnamed, labeled group fields', async () => {
      await navigateToDiffVersionView()

      await expect(
        page.locator('[data-field-path="_index-10"] .diff-collapser__label').first(),
      ).toHaveText('Unnamed Labeled Group')

      const group = page.locator('[data-field-path="textInUnnamedLabeledGroup"]')

      await expectDiffContent({
        locator: group.locator('.html-diff__diff-old'),
        text: 'textInUnnamedLabeledGroup',
      })
      await expect(group.locator('.html-diff__diff-new')).toHaveText('textInUnnamedLabeledGroup2')
    })

    test('correctly renders diff for number fields', async () => {
      await navigateToDiffVersionView()

      const number = page.locator('[data-field-path="number"]')

      await expectDiffContent({ locator: number.locator('.html-diff__diff-old'), text: '1' })
      await expect(number.locator('.html-diff__diff-new')).toHaveText('2')
    })

    test('correctly renders diff for point fields', async () => {
      await navigateToDiffVersionView()

      const point = page.locator('[data-field-path="point"]')

      await expectDiffContent({
        locator: point.locator('.html-diff__diff-old'),
        text: '[\n 1,\n 2\n]',
      })
      await expect(point.locator('.html-diff__diff-new')).toHaveText('[\n 1,\n 3\n]')
    })

    test('correctly renders diff for radio fields', async () => {
      await navigateToDiffVersionView()

      const radio = page.locator('[data-field-path="radio"]')

      await expectDiffContent({ locator: radio.locator('.html-diff__diff-old'), text: 'Option 1' })
      await expect(radio.locator('.html-diff__diff-new')).toHaveText('Option 2')
    })

    test('correctly renders diff for relationship fields', async () => {
      await navigateToDiffVersionView()

      const relationship = page.locator('[data-field-path="relationship"]')

      const draftDocs = await payload.find({
        collection: 'draft-posts',
        depth: 0,
        limit: 3,
        overrideAccess: true,
        sort: 'createdAt',
      })

      await expectDiffContent({
        locator: relationship.locator('.html-diff__diff-old .relationship-diff__info'),
        text: String(draftDocs?.docs?.[1]?.title),
      })
      await expect(
        relationship.locator('.html-diff__diff-new .relationship-diff__info'),
      ).toHaveText(String(draftDocs?.docs?.[2]?.title))
    })

    test('correctly renders diff for relationship fields with maxDepth: 0', async () => {
      await navigateToDiffVersionView()

      const zeroDepthRelationship = page.locator('[data-field-path="zeroDepthRelationship"]')

      await expect(zeroDepthRelationship.locator('.diff-no-value')).toHaveText('No value')
      await expect(
        zeroDepthRelationship.locator('.html-diff__diff-new .relationship-diff__info'),
      ).toHaveText('dev@payloadcms.com')
    })

    test('should respect read access for relationship labels', async () => {
      await navigateToDiffVersionView()

      const {
        docs: [otherUserDoc],
      } = await payload.find({
        collection: 'text',
        depth: 0,
        overrideAccess: true,
        where: { text: { equals: 'Document 3' } },
      })

      const constrainedRelationship = page.locator('[data-field-path="constrainedRelationship"]')

      await expectDiffContent({
        locator: constrainedRelationship.locator('.html-diff__diff-old .relationship-diff__info'),
        text: `Untitled - ID: ${otherUserDoc?.id}`,
      })
      await expect(
        constrainedRelationship.locator('.html-diff__diff-new .relationship-diff__info'),
      ).toHaveText('Document 2')
    })

    test('correctly renders diff for richtext fields', async () => {
      await navigateToDiffVersionView()

      const richtext = page.locator('[data-field-path="richtext"]')

      const oldDiff = richtext.locator('.html-diff__diff-old')
      const newDiff = richtext.locator('.html-diff__diff-new')

      const oldHTML =
        `Fugiat <span data-match-type="delete"><span class="sr-only"> Deleted text: </span>essein<span class="sr-only">. End deleted text. </span></span> dolor aleiqua <span data-match-type="delete"><span class="sr-only"> Deleted text: </span>cillum<span class="sr-only">. End deleted text. </span></span> proident ad cillum excepteur mollit reprehenderit mollit commodo. Pariatur incididunt non exercitation est mollit nisi <span data-match-type="delete"><span class="sr-only"> Deleted text: </span>laboredeleteofficia<span class="sr-only">. End deleted text. </span></span> cupidatat amet commodo commodo proident occaecat.
      `.trim()
      const newHTML =
        `Fugiat <span data-match-type="create">esse new in</span> dolor aleiqua <span data-match-type="create">gillum</span> proident ad cillum excepteur mollit reprehenderit mollit commodo. Pariatur incididunt non exercitation est mollit nisi <span data-match-type="create">labore officia</span> cupidatat amet commodo commodo proident occaecat.`.trim()

      expect(await oldDiff.locator('p').first().innerHTML()).toEqual(oldHTML)
      expect(await newDiff.locator('p').first().innerHTML()).toEqual(newHTML)
    })

    test('should respect relationship read access in rich text diffs', async () => {
      await navigateToDiffVersionView()

      const richtext = page.locator('[data-field-path="richtextWithConstrainedRelationship"]')
      const oldRelationshipInfo = richtext.locator(
        '.html-diff__diff-old .lexical-relationship-diff__info',
      )
      const newRelationshipInfo = richtext.locator(
        '.html-diff__diff-new .lexical-relationship-diff__info',
      )

      await expect(oldRelationshipInfo).not.toHaveText('Document 3')
      await expect(newRelationshipInfo).toHaveText('Document 2')
    })

    test('correctly renders diff for richtext fields with custom Diff component', async () => {
      await navigateToDiffVersionView()

      const richtextWithCustomDiff = page.locator('[data-field-path="richtextWithCustomDiff"]')

      await expect(richtextWithCustomDiff.locator('p')).toHaveText('Test')
    })

    test('correctly renders internal links in richtext fields', async () => {
      await navigateToDiffVersionView()

      const richtext = page.locator('[data-field-path="richtext"]')

      const oldDiff = richtext.locator('.html-diff__diff-old')
      const newDiff = richtext.locator('.html-diff__diff-new')

      const oldInternalLink = oldDiff.locator('a:has-text("an internal link")')
      const newInternalLink = newDiff.locator('a:has-text("an updated internal link")')

      await expect(oldInternalLink).toHaveCount(1)
      await expect(newInternalLink).toHaveCount(1)

      await expect(oldInternalLink).not.toHaveAttribute('href', '#')
      await expect(newInternalLink).not.toHaveAttribute('href', '#')

      await expect(oldInternalLink).toHaveAttribute('href', /\/admin\/collections\/text\/\d+/)
      await expect(newInternalLink).toHaveAttribute('href', /\/admin\/collections\/text\/\d+/)
    })

    test('correctly renders diff for row fields', async () => {
      await navigateToDiffVersionView()

      const textInRow = page.locator('[data-field-path="textInRow"]')

      await expectDiffContent({
        locator: textInRow.locator('.html-diff__diff-old'),
        text: 'textInRow',
      })
      await expect(textInRow.locator('.html-diff__diff-new')).toHaveText('textInRow2')
    })

    test('correctly renders diff for select fields', async () => {
      await navigateToDiffVersionView()

      const select = page.locator('[data-field-path="select"]')

      await expectDiffContent({ locator: select.locator('.html-diff__diff-old'), text: 'Option 1' })
      await expect(select.locator('.html-diff__diff-new')).toHaveText('Option 2')
    })

    test('correctly renders diff for named tabs', async () => {
      await navigateToDiffVersionView()

      const textInNamedTab1 = page.locator('[data-field-path="namedTab1.textInNamedTab1"]')

      await expectDiffContent({
        locator: textInNamedTab1.locator('.html-diff__diff-old'),
        text: 'textInNamedTab1',
      })
      await expect(textInNamedTab1.locator('.html-diff__diff-new')).toHaveText('textInNamedTab12')
    })

    test('correctly renders diff for unnamed tabs', async () => {
      await navigateToDiffVersionView()

      const textInUnamedTab2 = page.locator('[data-field-path="textInUnnamedTab2"]')

      await expectDiffContent({
        locator: textInUnamedTab2.locator('.html-diff__diff-old'),
        text: 'textInUnnamedTab2',
      })
      await expect(textInUnamedTab2.locator('.html-diff__diff-new')).toHaveText(
        'textInUnnamedTab22',
      )
    })

    test('correctly renders diff for text fields', async () => {
      await navigateToDiffVersionView()

      const text = page.locator('[data-field-path="text"]')

      await expectDiffContent({ locator: text.locator('.html-diff__diff-old'), text: 'text' })
      await expect(text.locator('.html-diff__diff-new')).toHaveText('text2')
    })

    test('correctly renders diff for textArea fields', async () => {
      await navigateToDiffVersionView()

      const textArea = page.locator('[data-field-path="textArea"]')

      await expectDiffContent({
        locator: textArea.locator('.html-diff__diff-old'),
        text: 'textArea',
      })
      await expect(textArea.locator('.html-diff__diff-new')).toHaveText('textArea2')
    })

    test('correctly renders diff for upload fields', async () => {
      await navigateToDiffVersionView()

      const upload = page.locator('[data-field-path="upload"]')

      const uploadDocs = await payload.find({
        collection: 'media',
        depth: 0,
        limit: 2,
        overrideAccess: true,
        sort: 'createdAt',
      })

      await expectDiffContent({
        locator: upload.locator('.html-diff__diff-old .upload-diff__info'),
        text: String(uploadDocs?.docs?.[0]?.filename),
      })
      await expect(upload.locator('.html-diff__diff-new .upload-diff__info')).toHaveText(
        String(uploadDocs?.docs?.[1]?.filename),
      )
    })

    test('does not render diff for fields with read access control false', async () => {
      await navigateToDiffVersionView()

      const hiddenField1 = page.locator(
        '[data-field-path="blocks.2.textInUnnamedTab2InBlockAccessFalse"]',
      )
      await expect(hiddenField1).toBeHidden()

      const hiddenField2 = page.locator('[data-field-path="textCannotRead"]')
      await expect(hiddenField2).toBeHidden()

      const hiddenField3 = page.locator('[data-field-path="namedTab1.textInNamedTab1ReadFalse"]')
      await expect(hiddenField3).toBeHidden()

      const visibleFieldWithUpdateFalse1 = page.locator(
        '[data-field-path="namedTab1.textInNamedTab1UpdateFalse"]',
      )
      await expect(visibleFieldWithUpdateFalse1).toBeVisible()

      const visibleField2 = page.locator('[data-field-path="textInRowInUnnamedTab"]')
      await expect(visibleField2).toBeVisible()

      const visibleFieldWithUpdateFalse3 = page.locator(
        '[data-field-path="textInRowInUnnamedTabUpdateFalse"]',
      )
      await expect(visibleFieldWithUpdateFalse3).toBeVisible()
    })

    test('correctly renders diff for relationship fields with deleted relation', async () => {
      await payload.delete({
        collection: 'draft-posts',
        overrideAccess: true,
        where: { id: { exists: true } },
      })

      await navigateToDiffVersionView()

      const diffsToCheck = [
        'relationship',
        'relationshipHasMany',
        'relationshipHasManyPolymorphic',
        'relationshipHasManyPolymorphic2',
      ]
      const checkPromises = diffsToCheck.map(async (dataFieldPath) => {
        const relation = page.locator(`[data-field-path="${dataFieldPath}"]`)
        return expect(relation).toBeVisible()
      })
      await Promise.all(checkPromises)
    })

    test('correctly renders diff for upload fields with deleted upload', async () => {
      await payload.delete({
        collection: 'media',
        overrideAccess: true,
        where: { id: { exists: true } },
      })

      await navigateToDiffVersionView()

      const diffsToCheck = ['upload', 'uploadHasMany']
      const checkPromises = diffsToCheck.map(async (dataFieldPath) => {
        const relation = page.locator(`[data-field-path="${dataFieldPath}"]`)
        return expect(relation).toBeVisible()
      })
      await Promise.all(checkPromises)
    })

    test('diff is displayed correctly when editing 2nd block in a blocks field with 3 blocks', async () => {
      await payload.update({
        id: diffID,
        collection: 'diff',
        data: {
          blocks: [
            ...diffDoc!.blocks!.map((block, i) => {
              if (i === 1) {
                return {
                  ...block,
                  textInRowInCollapsibleBlock: 'textInRowInCollapsibleBlock3',
                }
              }
              return block
            }),
          ],
        },
        overrideAccess: true,
      })

      const latestVersionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
          where: {
            parent: { equals: diffID },
          },
        })
      ).docs[0] as Diff

      await navigateToDiffVersionView(latestVersionDiff.id)

      const blocks = page.locator('[data-field-path="blocks"]')

      await expect(blocks.locator('.iterable-diff__label')).toHaveCount(1)

      await expect(blocks.locator('.iterable-diff__label')).toHaveText('Block 02')

      const blockDiff = page.locator('[data-field-path="blocks.1.textInRowInCollapsibleBlock"]')

      await expectDiffContent({
        locator: blockDiff.locator('.html-diff__diff-old'),
        text: 'textInRowInCollapsibleBlock2',
      })
      await expect(blockDiff.locator('.html-diff__diff-new')).toHaveText(
        'textInRowInCollapsibleBlock3',
      )
    })

    test('diff is displayed correctly when editing 2nd array in a arrays field with 3 arrays', async () => {
      const newArray = [
        {
          id: new mongoose.Types.ObjectId().toHexString(),
          textInArray: 'textInArray1',
        },
        {
          id: new mongoose.Types.ObjectId().toHexString(),
          textInArray: 'textInArray2',
        },
        {
          id: new mongoose.Types.ObjectId().toHexString(),
          textInArray: 'textInArray3',
        },
      ]
      await payload.update({
        id: diffID,
        collection: 'diff',
        data: {
          array: newArray,
        },
        overrideAccess: true,
      })

      await payload.update({
        id: diffID,
        collection: 'diff',
        data: {
          array: newArray.map((arrayItem, i) => {
            if (i === 1) {
              return {
                ...arrayItem,
                textInArray: 'textInArray2Modified',
              }
            }
            return arrayItem
          }),
        },
        overrideAccess: true,
      })

      const latestVersionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
          where: {
            parent: { equals: diffID },
          },
        })
      ).docs[0] as Diff

      await navigateToDiffVersionView(latestVersionDiff.id)

      const blocks = page.locator('[data-field-path="array"]')

      await expect(blocks.locator('.iterable-diff__label')).toHaveCount(1)

      await expect(blocks.locator('.iterable-diff__label')).toHaveText('item 02')

      const blockDiff = page.locator('[data-field-path="array.1.textInArray"]')

      await expectDiffContent({
        locator: blockDiff.locator('.html-diff__diff-old'),
        text: 'textInArray2',
      })
      await expect(blockDiff.locator('.html-diff__diff-new')).toHaveText('textInArray2Modified')
    })

    test('should handle swapping blocks with polymorphic relationships (single vs hasMany)', async () => {
      const textDoc = await payload.create({
        collection: textCollectionSlug,
        data: {
          text: 'Test text document',
        },
        overrideAccess: true,
      })

      await payload.update({
        id: diffID,
        collection: diffCollectionSlug,
        data: {
          blocks: [
            {
              blockType: 'SingleRelationshipBlock',
              relatedItem: {
                relationTo: textCollectionSlug,
                value: textDoc.id,
              },
              title: 'Single Block',
            },
            {
              blockType: 'ManyRelationshipBlock',
              relatedItem: [
                {
                  relationTo: textCollectionSlug,
                  value: textDoc.id,
                },
              ],
              title: 'Many Block',
            },
          ],
        },
        overrideAccess: true,
      })

      // Swap the order of the blocks
      await payload.update({
        id: diffID,
        collection: diffCollectionSlug,
        data: {
          blocks: [
            {
              blockType: 'ManyRelationshipBlock',
              relatedItem: [
                {
                  relationTo: textCollectionSlug,
                  value: textDoc.id,
                },
              ],
              title: 'Many Block',
            },
            {
              blockType: 'SingleRelationshipBlock',
              relatedItem: {
                relationTo: textCollectionSlug,
                value: textDoc.id,
              },
              title: 'Single Block',
            },
          ],
        },
        overrideAccess: true,
      })

      const latestVersionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
          where: {
            parent: { equals: diffID },
          },
        })
      ).docs[0] as Diff

      // This should not throw "Cannot read properties of undefined (reading 'config')"
      await navigateToDiffVersionView(latestVersionDiff.id)

      const blocks = page.locator('[data-field-path="blocks"]')
      await expect(blocks).toBeVisible()
    })

    test('correctly renders text fields containing HTML special characters', async () => {
      // Create a document with HTML special characters in a text field
      const doc = await payload.create({
        collection: diffCollectionSlug,
        data: {
          _status: 'published',
          text: '<b>bold</b> & "quotes"',
        },
        overrideAccess: true,
      })

      // Update to create a version
      await payload.update({
        id: doc.id,
        collection: diffCollectionSlug,
        data: {
          _status: 'published',
          text: '<script>alert(1)</script>',
        },
        overrideAccess: true,
      })

      const versionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
          where: {
            parent: { equals: doc.id },
          },
        })
      ).docs[0] as unknown as TypeWithID

      await _navigateToDiffVersionView({
        adminRoute,
        collectionSlug: diffCollectionSlug,
        docID: doc.id,
        page,
        serverURL,
        versionID: versionDiff.id,
      })

      const text = page.locator('[data-field-path="text"]')

      // Verify that HTML characters are rendered as literal text, not interpreted as HTML
      await expectDiffContent({
        locator: text.locator('.html-diff__diff-old'),
        text: '<b>bold</b> & "quotes"',
      })
      await expect(text.locator('.html-diff__diff-new')).toHaveText('<script>alert(1)</script>')

      // Cleanup
      await payload.delete({ id: doc.id, collection: diffCollectionSlug, overrideAccess: true })
    })

    test('correctly renders JSON fields containing HTML special characters', async () => {
      // Create a document with HTML special characters in a JSON field
      const doc = await payload.create({
        collection: diffCollectionSlug,
        data: {
          _status: 'published',
          json: { html: '<div class="test">&amp;</div>' },
        },
        overrideAccess: true,
      })

      // Update to create a version
      await payload.update({
        id: doc.id,
        collection: diffCollectionSlug,
        data: {
          _status: 'published',
          json: { html: '<span onclick="alert(1)">click</span>' },
        },
        overrideAccess: true,
      })

      const versionDiff = (
        await payload.findVersions({
          collection: diffCollectionSlug,
          depth: 0,
          limit: 1,
          overrideAccess: true,
          where: {
            parent: { equals: doc.id },
          },
        })
      ).docs[0] as unknown as TypeWithID

      await _navigateToDiffVersionView({
        adminRoute,
        collectionSlug: diffCollectionSlug,
        docID: doc.id,
        page,
        serverURL,
        versionID: versionDiff.id,
      })

      const json = page.locator('[data-field-path="json"]')

      // Verify that JSON with HTML characters renders the literal text
      await expectDiffContent({
        locator: json.locator('.html-diff__diff-old'),
        text: '"<div class=\\"test\\">',
        shouldContain: true,
      })
      await expect(json.locator('.html-diff__diff-new')).toContainText(
        '"<span onclick=\\"alert(1)\\">',
      )

      // Cleanup
      await payload.delete({ id: doc.id, collection: diffCollectionSlug, overrideAccess: true })
    })
  })
})

async function updateLocalizedContent({
  apiURL,
  data,
  draft = false,
  entity,
  locale,
  page,
}: {
  apiURL: string
  data: Record<string, unknown>
  draft?: boolean
  entity: 'collection' | 'global'
  locale: string
  page: Page
}): Promise<void> {
  const response = await page.request.fetch(apiURL, {
    data,
    method: entity === 'collection' ? 'PATCH' : 'POST',
    params: { draft, locale },
  })

  await expect(response).toBeOK()
}

/** Compare source content separately from the removal cues verified by the accessibility regressions. */
async function expectDiffContent({
  locator,
  shouldContain = false,
  text,
}: {
  locator: Locator
  shouldContain?: boolean
  text: string
}) {
  await expect(locator).toBeVisible()
  const expected = text.replace(/\s+/g, ' ').trim()

  const readContent = () =>
    locator.evaluate((element) => {
      const copy = element.cloneNode(true) as HTMLElement

      copy.querySelectorAll('.sr-only').forEach((cue) => cue.remove())
      return (copy.textContent || '').replace(/\s+/g, ' ').trim()
    })

  if (shouldContain) {
    await expect.poll(readContent).toContain(expected)
  } else {
    await expect.poll(readContent).toBe(expected)
  }
}
