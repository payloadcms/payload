/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */

import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import {
  branchChangesSlug,
  branchesSlug,
  categoriesSlug,
  homepageGlobalSlug,
  localizedSlug,
} from './shared.js'

const createBranch = ({ name, payload, user }: { name: string; payload: Payload; user: User }) =>
  payload.create({
    collection: branchesSlug,
    data: { name },
    user,
  })

const findCollectionChange = async ({
  branch,
  docID,
  payload,
}: {
  branch: string
  docID: number | string
  payload: Payload
}) => {
  const changes = await payload.find({
    collection: branchChangesSlug,
    overrideAccess: true,
    pagination: false,
    where: {
      and: [
        { branch: { equals: branch } },
        { collectionSlug: { equals: localizedSlug } },
        { 'doc.value': { equals: docID } },
      ],
    },
  })

  return changes.docs[0]!
}

const findGlobalChange = async ({ branch, payload }: { branch: string; payload: Payload }) => {
  const changes = await payload.find({
    collection: branchChangesSlug,
    overrideAccess: true,
    pagination: false,
    where: {
      and: [{ branch: { equals: branch } }, { globalSlug: { equals: homepageGlobalSlug } }],
    },
  })

  return changes.docs[0]!
}

test.suite('Branch merge version write guard', { config: './config.ts' }, () => {
  let user: User

  test.beforeEach(async ({ payload }) => {
    const login = await payload.login({ collection: 'users', data: devUser })

    assert(login.user, 'Expected the seeded user to sign in.')
    user = { ...login.user, collection: 'users' }
  })

  test.afterEach(() => {
    hookSpy.homepageGlobalAccessWrites = undefined
    hookSpy.mainMergeGlobalOriginalHeroTitles = undefined
    hookSpy.mainMergeLocalizedCollectionDependencyTargetID = undefined
    hookSpy.mainMergeLocalizedGlobalDependencyTargetID = undefined
  })

  test('should use the main global version as the original document during a merge', async ({
    payload,
  }) => {
    const branch = await createBranch({ name: 'Global original document', payload, user })

    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      data: { _status: 'published', heroTitle: 'main current' },
      user,
    })
    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { _status: 'published', heroTitle: 'branch current' },
      user,
    })

    const branchVersions = await payload.db.findGlobalVersions({
      branch: false,
      global: homepageGlobalSlug,
      pagination: false,
      where: { _branch: { equals: branch.name } },
    })
    const branchVersion = branchVersions.docs.find(
      ({ version }) => version.heroTitle === 'branch current',
    )
    const globalChange = await findGlobalChange({ branch: branch.name, payload })

    expect(branchVersion).toBeDefined()

    const legacyBranchVersion = await payload.db.updateGlobalVersion({
      id: branchVersion!.id,
      global: homepageGlobalSlug,
      versionData: {
        createdAt: branchVersion!.createdAt,
        latest: branchVersion!.latest,
        parent: branchVersion!.parent,
        publishedLocale: branchVersion!.publishedLocale,
        updatedAt: branchVersion!.updatedAt,
        version: { ...branchVersion!.version, _branch: 'main' },
      },
    })

    expect((legacyBranchVersion.version as Record<string, unknown>)._branch).toBe('main')

    hookSpy.mainMergeGlobalOriginalHeroTitles = []

    await payload.branches.merge({
      branch: branch.name,
      changes: [globalChange.id],
      user,
    })

    expect(hookSpy.mainMergeGlobalOriginalHeroTitles[0]).toBe('main current')
  })

  test('should block a draft merge when the latest main draft does not match access', async ({
    payload,
  }) => {
    const branch = await createBranch({ name: 'Global draft access', payload, user })

    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      data: { _status: 'published', heroTitle: 'unlocked global' },
      user,
    })
    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      data: { heroTitle: 'locked main draft' },
      draft: true,
      user,
    })
    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { heroTitle: 'requires unlocked global' },
      draft: true,
      overrideAccess: true,
    })

    const globalChange = await findGlobalChange({ branch: branch.name, payload })
    const result = await payload.branches.merge({
      branch: branch.name,
      changes: [globalChange.id],
      dryRun: true,
      user,
    })

    expect(result.blocked).toContainEqual(
      expect.objectContaining({
        globalSlug: homepageGlobalSlug,
        operation: 'update',
        reason: 'access',
      }),
    )
  })

  test('should reject a draft-only branch global update when the effective draft does not match access', async ({
    payload,
  }) => {
    const branch = await createBranch({ name: 'Draft-only global access', payload, user })

    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { heroTitle: 'locked branch draft' },
      draft: true,
      user,
    })

    hookSpy.homepageGlobalAccessWrites = []

    await expect(
      payload.updateGlobal({
        slug: homepageGlobalSlug,
        branch: branch.name,
        data: { heroTitle: 'requires unlocked global' },
        draft: true,
        user,
      }),
    ).rejects.toMatchObject({ status: 403 })

    expect(hookSpy.homepageGlobalAccessWrites).toContainEqual(
      expect.objectContaining({ heroTitle: 'requires unlocked global' }),
    )

    const current = await payload.findGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      draft: true,
      user,
    })

    expect(current.heroTitle).toBe('locked branch draft')
  })

  test('should apply branch metadata access to the effective branch global version', async ({
    payload,
  }) => {
    const branch = await createBranch({ name: 'Branch version metadata access', payload, user })

    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { heroTitle: 'branch draft', localizedTitle: 'branch Spanish' },
      draft: true,
      locale: 'es',
      user,
    })

    const updated = await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { heroTitle: 'draft allowed only off main' },
      draft: true,
      locale: 'es',
      user,
    })

    expect(updated.heroTitle).toBe('draft allowed only off main')
  })

  test('should reject a dependency added to another collection locale before saving a version', async ({
    payload,
  }) => {
    const branch = await createBranch({
      name: 'Collection version payload dependency',
      payload,
      user,
    })
    const owner = await payload.create({
      collection: localizedSlug,
      data: { _status: 'published', title: 'main English' },
      locale: 'en',
      user,
    })

    await payload.update({
      id: owner.id,
      collection: localizedSlug,
      data: { _status: 'published', title: 'main Spanish' },
      locale: 'es',
      user,
    })

    await payload.update({
      id: owner.id,
      branch: branch.name,
      collection: localizedSlug,
      data: { _status: 'published', title: 'branch English' },
      locale: 'en',
      user,
    })

    const target = await payload.create({
      branch: branch.name,
      collection: categoriesSlug,
      data: { name: 'unselected collection dependency' },
      user,
    })
    const ownerChange = await findCollectionChange({
      branch: branch.name,
      docID: owner.id,
      payload,
    })
    const originalBeginTransaction = payload.db.beginTransaction

    hookSpy.mainMergeLocalizedCollectionDependencyTargetID = target.id
    payload.db.beginTransaction = () => Promise.resolve(null)

    try {
      await expect(
        payload.branches.merge({
          branch: branch.name,
          changes: [ownerChange.id],
          user,
        }),
      ).rejects.toMatchObject({ status: 409 })
    } finally {
      payload.db.beginTransaction = originalBeginTransaction
    }

    const mainEnglish = await payload.findByID({
      id: owner.id,
      branch: false,
      collection: localizedSlug,
      depth: 0,
      locale: 'en',
      user,
    })
    const mainSpanish = await payload.findByID({
      id: owner.id,
      branch: false,
      collection: localizedSlug,
      depth: 0,
      locale: 'es',
      user,
    })

    expect(mainEnglish.title).toBe('main English')
    expect(mainSpanish.mergeGuardCategory == null).toBe(true)
  })

  test('should reject a dependency added to another global locale before saving a version', async ({
    payload,
  }) => {
    const branch = await createBranch({ name: 'Global version payload dependency', payload, user })

    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      data: { _status: 'published', heroTitle: 'main global', localizedTitle: 'main English' },
      locale: 'en',
      user,
    })
    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      data: { _status: 'published', localizedTitle: 'main Spanish' },
      locale: 'es',
      user,
    })
    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { _status: 'published', localizedTitle: 'branch English' },
      locale: 'en',
      user,
    })

    const target = await payload.create({
      branch: branch.name,
      collection: categoriesSlug,
      data: { name: 'unselected global dependency' },
      user,
    })
    const globalChange = await findGlobalChange({ branch: branch.name, payload })
    const originalBeginTransaction = payload.db.beginTransaction

    hookSpy.mainMergeLocalizedGlobalDependencyTargetID = target.id
    payload.db.beginTransaction = () => Promise.resolve(null)

    try {
      await expect(
        payload.branches.merge({
          branch: branch.name,
          changes: [globalChange.id],
          user,
        }),
      ).rejects.toMatchObject({ status: 409 })
    } finally {
      payload.db.beginTransaction = originalBeginTransaction
    }

    const mainEnglish = await payload.findGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      depth: 0,
      locale: 'en',
      user,
    })
    const mainSpanish = await payload.findGlobal({
      slug: homepageGlobalSlug,
      branch: false,
      depth: 0,
      locale: 'es',
      user,
    })

    expect(mainEnglish.localizedTitle).toBe('main English')
    expect(mainSpanish.mergeGuardCategory == null).toBe(true)
  })
})
