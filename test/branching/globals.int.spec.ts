import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  branchChangesSlug,
  branchesSlug,
  headerGlobalSlug,
  homepageGlobalSlug,
  uninitializedGlobalSlug,
} from './shared.js'

let payload: Payload
let user: User

test.suite('Branching: globals', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance }) => {
    payload = payloadInstance

    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user?.id, 'Expected the seeded user to sign in.')

    user = { ...login.user, collection: 'users' }
  })

  test.describe('Globals', () => {
    test.beforeAll(async () => {
      for (const name of ['globalwork', 'halloween', 'q4']) {
        await payload.create({ collection: branchesSlug, data: { name }, user })
      }

      await payload.updateGlobal({
        slug: headerGlobalSlug,
        data: { navLabel: 'main nav' },
        user,
      })
    })

    test.options(
      'should uniquely store two globals on main and the same branch in MongoDB',
      { db: 'mongo' },
      async () => {
        const branch = 'mongo-global-index'
        const adapter = payload.db as MongooseAdapter
        const branchDoc = await payload.create({
          collection: branchesSlug,
          data: { name: branch },
          user,
        })

        try {
          await payload.updateGlobal({
            slug: headerGlobalSlug,
            data: { navLabel: 'main nav' },
            user,
          })
          await payload.updateGlobal({
            slug: uninitializedGlobalSlug,
            data: { branchValue: 'secondary on main' },
            user,
          })
          await payload.updateGlobal({
            slug: headerGlobalSlug,
            branch,
            data: { navLabel: 'header on branch' },
            user,
          })
          await payload.updateGlobal({
            slug: uninitializedGlobalSlug,
            branch,
            data: { branchValue: 'secondary on branch' },
            user,
          })

          const rows = await adapter.globals
            .find({
              _branch: { $in: [branch, 'main'] },
              globalType: { $in: [headerGlobalSlug, uninitializedGlobalSlug] },
            })
            .lean()
          const indexes = await adapter.globals.collection.indexes()
          const configuredBranchField = payload.globals.config
            .find(({ slug }) => slug === headerGlobalSlug)
            ?.flattenedFields.find(({ name }) => name === '_branch')
          const globalBranchIndex = indexes.find(
            ({ key }: { key: Record<string, number> }) =>
              key.globalType === 1 && key._branch === 1 && Object.keys(key).length === 2,
          )
          const branchOnlyIndex = indexes.find(
            ({ key }: { key: Record<string, number> }) =>
              key._branch === 1 && Object.keys(key).length === 1,
          )

          expect(rows).toHaveLength(4)
          expect(configuredBranchField).toMatchObject({ index: true, unique: true })
          expect(globalBranchIndex).toMatchObject({ unique: true })
          expect(branchOnlyIndex).toBeUndefined()
          await expect(
            adapter.globals.collection.insertOne({
              _branch: branch,
              globalType: headerGlobalSlug,
              navLabel: 'duplicate branch row',
            }),
          ).rejects.toMatchObject({ code: 11000 })
        } finally {
          await adapter.globals.deleteMany({ globalType: uninitializedGlobalSlug })
          await adapter.globals.deleteOne({
            _branch: branch,
            globalType: headerGlobalSlug,
          })

          const changes = await payload.find({
            collection: branchChangesSlug,
            overrideAccess: true,
            pagination: false,
            where: { branch: { equals: branch } },
          })

          for (const change of changes.docs) {
            await payload.delete({
              id: change.id,
              collection: branchChangesSlug,
              overrideAccess: true,
            })
          }

          await payload.delete({ id: branchDoc.id, collection: branchesSlug, user })
        }
      },
    )

    test('should leave main untouched when editing a global on a branch', async () => {
      await payload.updateGlobal({
        slug: headerGlobalSlug,
        branch: 'globalwork',
        data: { navLabel: 'branch nav' },
        user,
      })

      const onMain = await payload.findGlobal({ slug: headerGlobalSlug, user })

      expect(onMain.navLabel).toBe('main nav')
    })

    test('should return the branch version when reading the global on that branch', async () => {
      await payload.updateGlobal({
        slug: headerGlobalSlug,
        branch: 'globalwork',
        data: { navLabel: 'branch nav' },
        user,
      })

      const onBranch = await payload.findGlobal({
        slug: headerGlobalSlug,
        branch: 'globalwork',
        user,
      })

      expect(onBranch.navLabel).toBe('branch nav')
    })

    test('should read through to main for a global never edited on the branch', async () => {
      const onOtherBranch = await payload.findGlobal({
        slug: headerGlobalSlug,
        branch: 'halloween',
        user,
      })

      expect(onOtherBranch.navLabel).toBe('main nav')
    })

    test('should keep two branches independent for the same global', async () => {
      await payload.updateGlobal({
        slug: headerGlobalSlug,
        branch: 'globalwork',
        data: { navLabel: 'globalwork nav' },
        user,
      })
      await payload.updateGlobal({
        slug: headerGlobalSlug,
        branch: 'q4',
        data: { navLabel: 'q4 nav' },
        user,
      })

      const a = await payload.findGlobal({ slug: headerGlobalSlug, branch: 'globalwork', user })
      const b = await payload.findGlobal({ slug: headerGlobalSlug, branch: 'q4', user })
      const main = await payload.findGlobal({ slug: headerGlobalSlug, user })

      expect(a.navLabel).toBe('globalwork nav')
      expect(b.navLabel).toBe('q4 nav')
      expect(main.navLabel).toBe('main nav')
    })

    /**
     * The corruption case. Global versions have no `parent` to scope `latest`
     * by, and the clearing statement in `createGlobalVersion` is unscoped — so
     * without a branch-scoped fix, saving a draft of a global on a branch
     * silently clears main's latest flag and main loses its draft.
     */
    test('should not clear main latest version flag when saving a global draft on a branch', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { _status: 'published', heroTitle: 'published on main' },
        user,
      })
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        data: { heroTitle: 'main draft' },
        draft: true,
        user,
      })

      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch: 'globalwork',
        data: { heroTitle: 'branch draft' },
        draft: true,
        user,
      })

      const mainLatest = await payload.findGlobalVersions({
        slug: homepageGlobalSlug,
        overrideAccess: true,
        pagination: false,
        where: { and: [{ latest: { equals: true } }, { _branch: { equals: 'main' } }] },
      })

      expect(mainLatest.docs).toHaveLength(1)
      expect(mainLatest.docs[0]!.version.heroTitle).toBe('main draft')
    })

    test('should hide a global draft saved on a branch from main', async () => {
      await payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch: 'globalwork',
        data: { heroTitle: 'branch draft only' },
        draft: true,
        user,
      })

      const mainDraft = await payload.findGlobal({
        slug: homepageGlobalSlug,
        draft: true,
        user,
      })

      expect(mainDraft.heroTitle).not.toBe('branch draft only')
    })
  })
})
