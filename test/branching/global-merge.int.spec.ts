import type { Payload, User } from 'payload'

import { createPayloadRequest } from 'payload'
import { assert, expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import {
  branchChangesSlug,
  branchesSlug,
  branchMergesSlug,
  headerGlobalSlug,
  homepageGlobalSlug,
} from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: global-merge', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user?.id, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
  })

  /**
   * A global edited on a branch was recorded in the change registry and then ignored by
   * both merge and discard, which filtered the registry to collections — so the edit was
   * permanently stuck on the branch, visible in the changeset and impossible to act on.
   */
  test.describe('Globals through merge and discard', () => {
    const branch = 'globalwork'
    let branchID: number | string

    test.beforeEach(async () => {
      const branchDoc = await payload.create({
        collection: branchesSlug,
        data: { name: branch },
        user,
      })

      branchID = branchDoc.id

      await payload.updateGlobal({
        slug: headerGlobalSlug,
        data: { navLabel: 'main label' },
        user,
      })

      await payload.updateGlobal({
        slug: headerGlobalSlug,
        branch,
        data: { navLabel: 'branch label' },
        user,
      })
    })

    test.afterEach(async () => {
      hookSpy.postBeforeRead = undefined
      hookSpy.restrictLedgerSnapshotGlobalRead = undefined

      for (const collection of [branchChangesSlug, branchMergesSlug]) {
        const rows = await payload.find({
          collection,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: branch } },
        })

        for (const row of rows.docs) {
          await payload.delete({ id: row.id, collection, overrideAccess: true }).catch(() => {})
        }
      }

      await payload.delete({ id: branchID, collection: branchesSlug, user }).catch(() => {})

      const ledgerReaders = await payload.find({
        collection: 'users',
        pagination: false,
        user,
        where: { email: { equals: 'ledger-reader@example.com' } },
      })

      for (const ledgerReader of ledgerReaders.docs) {
        await payload.delete({ id: ledgerReader.id, collection: 'users', user })
      }
    })

    test('should record the global edit as a pending change', async () => {
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      expect(changes.docs).toHaveLength(1)
      expect(changes.docs[0]!.entityType).toBe('global')
      expect(changes.docs[0]!.globalSlug).toBe(headerGlobalSlug)
    })

    test('should apply a global edit to main on merge', async () => {
      const result = await payload.branches.merge({ branch, user })

      expect(result.merged).toHaveLength(1)
      expect(result.merged[0]!.globalSlug).toBe(headerGlobalSlug)

      const onMain = await payload.findGlobal({ slug: headerGlobalSlug, user })

      expect(onMain.navLabel).toBe('branch label')
    })

    test('should read through to main again after merging a global', async () => {
      await payload.branches.merge({ branch, user })

      // The branch's copy is gone, so a later edit on main is visible on the branch —
      // which is the whole reason the copy has to be deleted rather than reset.
      await payload.updateGlobal({
        slug: headerGlobalSlug,
        data: { navLabel: 'edited on main afterwards' },
        user,
      })

      const onBranch = await payload.findGlobal({ slug: headerGlobalSlug, branch, user })

      expect(onBranch.navLabel).toBe('edited on main afterwards')
    })

    test('should close the branch when the only change was a global', async () => {
      await payload.branches.merge({ branch, closeBranch: true, user })

      const branchDoc = await payload.findByID({ id: branchID, collection: branchesSlug, user })

      expect(branchDoc.status).toBe('closed')
    })

    test('should record the merged global in the ledger', async () => {
      await payload.branches.merge({ branch, user })

      const merges = await payload.find({
        collection: branchMergesSlug,
        pagination: false,
        user,
        where: { branch: { equals: branch } },
      })

      expect(merges.docs).toHaveLength(1)

      const changes = merges.docs[0]!.changes as { globalSlug?: string }[]

      expect(changes).toHaveLength(1)
      expect(changes[0]!.globalSlug).toBe(headerGlobalSlug)
    })

    test('should not run global read hooks or store snapshots for a merge event', async () => {
      const mergingUser = await payload.create({
        collection: 'users',
        data: { email: 'ledger-reader@example.com', password: 'test' },
        user,
      })

      const ledgerReader = { ...mergingUser, collection: 'users' } as const

      hookSpy.postBeforeRead = () => {
        throw new Error('snapshot global read hook must not run')
      }
      const result = await payload.branches.merge({
        branch,
        user: ledgerReader,
      })

      const event = (
        await payload.find({
          collection: branchMergesSlug,
          pagination: false,
          user: ledgerReader,
          where: { branch: { equals: branch } },
        })
      ).docs[0]! as unknown as {
        changes: { after?: null | Record<string, unknown>; before?: Record<string, unknown> }[]
      }

      expect(result.merged).toHaveLength(1)
      expect(event.changes[0]?.before == null).toBe(true)
      expect(event.changes[0]?.after == null).toBe(true)
    })

    test('should return the global to main state on discard', async () => {
      const result = await payload.branches.discard({ branch, user })

      expect(result.discarded).toHaveLength(1)

      const onBranch = await payload.findGlobal({ slug: headerGlobalSlug, branch, user })
      const onMain = await payload.findGlobal({ slug: headerGlobalSlug, user })

      expect(onBranch.navLabel).toBe('main label')
      expect(onMain.navLabel).toBe('main label')

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      expect(changes.docs).toHaveLength(0)
    })
  })

  test.describe('Versioned globals through merge and discard', () => {
    const branch = 'versioned-global-work'

    const cleanBranchState = async () => {
      const req = await createPayloadRequest({ branch: false, payload, user })

      await payload.db.deleteVersions({
        globalSlug: homepageGlobalSlug,
        req,
        where: { _branch: { equals: branch } },
      })
      await payload.db.deleteBranchGlobal?.({ branch, globalSlug: homepageGlobalSlug, req })

      for (const collection of [branchChangesSlug, branchMergesSlug]) {
        const rows = await payload.find({
          collection,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: branch } },
        })

        for (const row of rows.docs) {
          await payload.delete({ id: row.id, collection, overrideAccess: true })
        }
      }

      const branches = await payload.find({
        collection: branchesSlug,
        pagination: false,
        user,
        where: { name: { equals: branch } },
      })

      for (const branchDoc of branches.docs) {
        await payload.delete({
          id: branchDoc.id,
          collection: branchesSlug,
          user,
        })
      }
    }

    test.beforeEach(async () => {
      await cleanBranchState()
      await payload.create({
        collection: branchesSlug,
        data: { name: branch },
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', heroTitle: 'main published' },
        user,
      })
    })

    test.afterEach(async () => {
      hookSpy.branchValidation = undefined
      hookSpy.homepageGlobalAccessWrites = undefined
      hookSpy.mainMergeGlobalOriginalHeroTitles = undefined
      await cleanBranchState()
    })

    test('should use the latest main draft as the original document when validating a global publish', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { heroTitle: 'newer main draft' },
        draft: true,
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'branch publish' },
        user,
      })

      for (const overrideAccess of [false, true]) {
        hookSpy.mainMergeGlobalOriginalHeroTitles = []

        const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess, user })

        expect(preview.canMerge).toBe(true)
        expect(hookSpy.mainMergeGlobalOriginalHeroTitles).toEqual([
          'newer main draft',
          'newer main draft',
        ])
      }
    })

    test('should check the latest main version against update access before running custom validation', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', heroTitle: 'unlocked global' },
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { heroTitle: 'unlocked global', localizedTitle: 'main draft' },
        draft: true,
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'requires unlocked global' },
        user,
      })

      const latest = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        limit: 1,
        user,
        where: { latest: { equals: true } },
      })
      const findGlobalVersions = vi.spyOn(payload.db, 'findGlobalVersions')
      const versionAccessChecks: unknown[] = []

      hookSpy.branchValidation = ({ candidates }) => {
        if (candidates.length) {
          versionAccessChecks.push(...findGlobalVersions.mock.calls.map(([args]) => args.where))
        }
        return { errors: [], valid: true }
      }

      try {
        const preview = await payload.branches.merge({
          branch,
          dryRun: true,
          overrideAccess: false,
          user,
        })

        expect(preview.canMerge).toBe(true)
        expect(versionAccessChecks).toContainEqual({
          and: [
            {
              and: [
                { 'version.heroTitle': { equals: 'unlocked global' } },
                { id: { equals: latest.docs[0]!.id } },
              ],
            },
            { _branch: { equals: 'main' } },
          ],
        })
      } finally {
        findGlobalVersions.mockRestore()
      }
    })

    test('should record and discard a draft-only global change', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'branch draft' },
        draft: true,
        user,
      })

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      expect(changes.docs).toHaveLength(1)
      expect(changes.docs[0]!.globalSlug).toBe(homepageGlobalSlug)

      await payload.branches.discard({ branch, user })

      const branchVersions = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        branch: false,
        overrideAccess: true,
        pagination: false,
        where: { _branch: { equals: branch } },
      })

      expect(branchVersions.docs).toHaveLength(0)
    })

    test('should record a restored global version as a branch change', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'branch historical' },
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'branch current' },
        user,
      })

      const versions = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        branch,
        pagination: false,
        user,
      })
      const historicalVersion = versions.docs.find(
        ({ version }) => version.heroTitle === 'branch historical',
      )
      const existingChanges = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      expect(historicalVersion).toBeDefined()

      for (const change of existingChanges.docs) {
        await payload.delete({
          id: change.id,
          collection: branchChangesSlug,
          overrideAccess: true,
        })
      }

      await payload.restoreGlobalVersion({
        id: historicalVersion!.id,
        slug: homepageGlobalSlug,
        branch,
        user,
      })

      const restoredChanges = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })
      const restoredOnBranch = await payload.findGlobal({
        slug: homepageGlobalSlug,
        branch,
        draft: true,
        user,
      })

      expect(restoredChanges.docs).toHaveLength(1)
      expect(restoredChanges.docs[0]!.globalSlug).toBe(homepageGlobalSlug)
      expect(restoredOnBranch.heroTitle).toBe('branch historical')
    })

    test('should merge a draft-only global without changing its published value', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'branch draft' },
        draft: true,
        user,
      })

      const result = await payload.branches.merge({ branch, user })
      const publishedOnMain = await payload.findGlobal({ slug: homepageGlobalSlug, user })
      const draftOnMain = await payload.findGlobal({ slug: homepageGlobalSlug, draft: true, user })

      expect(result.merged).toHaveLength(1)
      expect(publishedOnMain.heroTitle).toBe('main published')
      expect(draftOnMain.heroTitle).toBe('branch draft')
    })

    test('should record the exact target versions for a versioned global merge', async () => {
      const req = await createPayloadRequest({ branch: false, payload, user })
      const beforeVersions = await payload.db.findGlobalVersions({
        branch: false,
        global: homepageGlobalSlug,
        limit: 1,
        pagination: false,
        req,
        sort: '-updatedAt',
        where: { _branch: { equals: 'main' } },
      })

      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'global version reference after' },
        draft: true,
        user,
      })
      await payload.branches.merge({ branch, user })

      const afterVersions = await payload.db.findGlobalVersions({
        branch: false,
        global: homepageGlobalSlug,
        limit: 1,
        pagination: false,
        req,
        sort: '-updatedAt',
        where: { _branch: { equals: 'main' } },
      })
      const mergeEvent = (
        await payload.find({
          collection: branchMergesSlug,
          pagination: false,
          user,
          where: { branch: { equals: branch } },
        })
      ).docs[0] as unknown as {
        changes: { afterVersionID?: string; beforeVersionID?: string }[]
      }

      expect(mergeEvent.changes[0]?.beforeVersionID).toBe(String(beforeVersions.docs[0]?.id))
      expect(mergeEvent.changes[0]?.afterVersionID).toBe(String(afterVersions.docs[0]?.id))
      expect(mergeEvent.changes[0]?.afterVersionID).not.toBe(mergeEvent.changes[0]?.beforeVersionID)
    })

    test('should merge only the latest global draft after an earlier branch publish', async () => {
      const mainVersionsBefore = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        pagination: false,
        user,
      })

      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'branch published' },
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'branch draft' },
        draft: true,
        user,
      })

      await payload.branches.merge({ branch, user })

      const publishedOnMain = await payload.findGlobal({ slug: homepageGlobalSlug, user })
      const draftOnMain = await payload.findGlobal({ slug: homepageGlobalSlug, draft: true, user })
      const mainVersionsAfter = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        pagination: false,
        user,
      })

      expect(publishedOnMain.heroTitle).toBe('main published')
      expect(draftOnMain.heroTitle).toBe('branch draft')
      expect(mainVersionsAfter.docs).toHaveLength(mainVersionsBefore.docs.length + 1)
    })

    test('should merge every localized value of a versioned global', async () => {
      const mainVersionsBefore = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        pagination: false,
        user,
      })

      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', localizedTitle: 'main English' },
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', localizedTitle: 'main Spanish' },
        locale: 'es',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', localizedTitle: 'branch English' },
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', localizedTitle: 'branch Spanish' },
        locale: 'es',
        user,
      })

      await payload.branches.merge({ branch, user })

      const mainEN = await payload.findGlobal({ slug: homepageGlobalSlug, locale: 'en', user })
      const mainES = await payload.findGlobal({ slug: homepageGlobalSlug, locale: 'es', user })
      const mainVersionsAfter = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        locale: 'all',
        pagination: false,
        user,
      })

      expect(mainEN.localizedTitle).toBe('branch English')
      expect(mainES.localizedTitle).toBe('branch Spanish')
      expect(mainVersionsAfter.docs).toHaveLength(mainVersionsBefore.docs.length + 3)
      expect(mainVersionsAfter.docs[0]?.version.localizedTitle).toEqual({
        en: 'branch English',
        es: 'branch Spanish',
      })
    })

    test('should preserve each locale status from the latest global version', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', localizedTitle: 'main English' },
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', localizedTitle: 'main Spanish' },
        locale: 'es',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', localizedTitle: 'branch English' },
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { localizedTitle: 'branch Spanish draft' },
        draft: true,
        locale: 'es',
        user,
      })

      await payload.branches.merge({ branch, user })

      const publishedEN = await payload.findGlobal({ slug: homepageGlobalSlug, locale: 'en', user })
      const publishedES = await payload.findGlobal({ slug: homepageGlobalSlug, locale: 'es', user })
      const draftES = await payload.findGlobal({
        slug: homepageGlobalSlug,
        draft: true,
        locale: 'es',
        user,
      })

      expect(publishedEN.localizedTitle).toBe('branch English')
      expect(publishedEN._status).toBe('published')
      expect(publishedES.localizedTitle).toBe('main Spanish')
      expect(publishedES._status).toBe('published')
      expect(draftES.localizedTitle).toBe('branch Spanish draft')
      expect(draftES._status).toBe('draft')
    })

    test('should check access against every exact global write and locale', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: {
          _status: 'published',
          heroTitle: 'branch published',
          localizedTitle: 'published English',
        },
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: {
          _status: 'published',
          heroTitle: 'branch published',
          localizedTitle: 'published Spanish',
        },
        locale: 'es',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'branch draft', localizedTitle: 'draft English' },
        draft: true,
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'branch draft', localizedTitle: 'draft Spanish' },
        draft: true,
        locale: 'es',
        user,
      })

      hookSpy.homepageGlobalAccessWrites = []

      await payload.branches.merge({
        branch,
        dryRun: true,
        overrideAccess: false,
        user,
      })

      expect(hookSpy.homepageGlobalAccessWrites).toEqual([
        { heroTitle: 'branch draft', locale: 'en', localizedTitle: 'draft English' },
        { heroTitle: 'branch draft', locale: 'es', localizedTitle: 'draft Spanish' },
      ])
    })

    test('should block a global draft allowed only by branch metadata', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', heroTitle: 'published before draft' },
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { heroTitle: 'draft allowed only off main' },
        draft: true,
        user,
      })

      const result = await payload.branches.merge({
        branch,
        dryRun: true,
        overrideAccess: false,
        user,
      })

      expect(result.blocked).toContainEqual(
        expect.objectContaining({ globalSlug: homepageGlobalSlug, operation: 'update' }),
      )
    })

    test('should block a global when one exact draft locale is denied', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', localizedTitle: 'published English' },
        locale: 'en',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { _status: 'published', localizedTitle: 'published Spanish' },
        locale: 'es',
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { localizedTitle: 'draft English' },
        draft: true,
        locale: 'en',
        user,
      })
      // Seed a draft that access control must reject when the branch is merged.
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch,
        data: { localizedTitle: 'blocked Spanish draft' },
        draft: true,
        locale: 'es',
        overrideAccess: true,
      })

      const result = await payload.branches.merge({
        branch,
        dryRun: true,
        overrideAccess: false,
        user,
      })

      expect(result.blocked).toContainEqual(
        expect.objectContaining({ globalSlug: homepageGlobalSlug, operation: 'update' }),
      )
    })
  })
})
