import type { Payload, User } from 'payload'

import { assert, expect, onTestFinished } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

import { test } from '../__helpers/int/vitest.js'
import {
  branchChangesSlug,
  branchesSlug,
  categoriesSlug,
  excludedSlug,
  headerGlobalSlug,
  localizedSlug,
  pagesSlug,
  postsSlug,
  publicSlug,
} from './shared.js'

let payload: Payload
let user: User

let restClient: RESTClient

test.suite('Branching: reads', { config: './config.ts', resetBetweenTests: false }, () => {
  test.beforeAll(async ({ payloadInstance, restClientInstance }) => {
    payload = payloadInstance
    restClient = restClientInstance

    const login = await restClient.login({ slug: 'users' })
    assert(login.user?.id && login.token, 'Expected a signed-in user and token.')
    user = login.user
  })

  test('should respect locale fallback for an inherited English-only document', async ({
    payload,
    restClient,
  }) => {
    const { user } = await restClient.login({ slug: 'users' })
    assert(user?.id, 'Expected the editor to be signed in.')
    const englishTitle = 'Published in English only'
    const { id } = await payload.create({
      branch: 'main',
      collection: localizedSlug,
      data: { _branch: 'main', _status: 'published', title: englishTitle },
      locale: 'en',
      user,
    })
    onTestFinished(async () => {
      await payload.delete({ id, branch: 'main', collection: localizedSlug, user })
    })

    const newBranch = await payload.create({
      collection: branchesSlug,
      data: { name: 'untranslated document' },
      user,
    })
    onTestFinished(async () => {
      await payload.delete({ id: newBranch.id, collection: branchesSlug, user })
    })

    for (const branch of ['main', newBranch.name]) {
      for (const draft of [false, true]) {
        const read = { id, branch, collection: localizedSlug, draft, user } as const
        const translations = await payload.findByID({
          ...read,
          fallbackLocale: false,
          locale: 'all',
        })
        expect(translations.title).toMatchObject({ en: englishTitle })
        expect(translations.title).not.toHaveProperty('es', expect.any(String))

        const spanish = await payload.findByID({ ...read, fallbackLocale: false, locale: 'es' })
        expect.soft(spanish.title ?? null, `Spanish title on ${branch}, draft=${draft}`).toBeNull()

        const fallback = await payload.findByID({ ...read, fallbackLocale: 'en', locale: 'es' })
        expect(fallback.title).toBe(englishTitle)

        const response = await restClient.GET(`/${localizedSlug}/${id}`, {
          query: { branch, draft, 'fallback-locale': 'none', locale: 'es' },
        })
        expect(response.status).toBe(200)
        const document = await response.json()
        expect(document.id).toBe(id)
        expect.soft(document.title ?? null, `REST title on ${branch}, draft=${draft}`).toBeNull()
      }
    }
  })

  test.describe('Read path — documents created on a branch', () => {
    const mainIDs: (number | string)[] = []
    const branchIDs: (number | string)[] = []

    test.beforeAll(async () => {
      await payload.create({
        collection: branchesSlug,
        data: { name: 'halloween' },
        user,
      })
      await payload.create({
        collection: branchesSlug,
        data: { name: 'q4' },
        user,
      })

      for (let i = 0; i < 25; i++) {
        const doc = await payload.create({
          collection: postsSlug,
          data: { order: i, title: `main post ${i}` },
          user,
        })
        mainIDs.push(doc.id)
      }

      for (let i = 0; i < 5; i++) {
        const doc = await payload.create({
          branch: 'halloween',
          collection: postsSlug,
          data: { order: 100 + i, title: `halloween post ${i}` },
          user,
        })
        branchIDs.push(doc.id)
      }
    })

    test.afterAll(async () => {
      for (const id of [...mainIDs, ...branchIDs]) {
        await payload.delete({ id, branch: false, collection: postsSlug, user })
      }
      mainIDs.length = 0
      branchIDs.length = 0
    })

    test('should hide a document created on a branch from main', async () => {
      const result = await payload.find({ collection: postsSlug, pagination: false, user })
      const ids = result.docs.map((doc) => doc.id)

      expect(ids).toHaveLength(25)
      for (const branchID of branchIDs) {
        expect(ids).not.toContain(branchID)
      }
    })

    test('should return a document created on a branch when reading that branch', async () => {
      const result = await payload.find({
        branch: 'halloween',
        collection: postsSlug,
        pagination: false,
        user,
      })
      const ids = result.docs.map((doc) => doc.id)

      expect(ids).toHaveLength(30)
      for (const branchID of branchIDs) {
        expect(ids).toContain(branchID)
      }
    })

    test('should isolate two concurrent branches from each other', async () => {
      const result = await payload.find({
        branch: 'q4',
        collection: postsSlug,
        pagination: false,
        user,
      })
      const ids = result.docs.map((doc) => doc.id)

      expect(ids).toHaveLength(25)
      for (const branchID of branchIDs) {
        expect(ids).not.toContain(branchID)
      }
    })

    /**
     * The load-bearing test for the whole design. If the branch predicate were
     * applied after the query rather than inside it, totalDocs and page
     * boundaries would both be wrong and no post-processing could fix them.
     */
    test('should keep pagination and totalDocs correct on main', async () => {
      const page1 = await payload.find({ collection: postsSlug, limit: 10, page: 1, user })

      expect(page1.totalDocs).toBe(25)
      expect(page1.totalPages).toBe(3)
      expect(page1.docs).toHaveLength(10)
    })

    test('should keep pagination and totalDocs correct on a branch', async () => {
      const page1 = await payload.find({
        branch: 'halloween',
        collection: postsSlug,
        limit: 10,
        page: 1,
        user,
      })

      expect(page1.totalDocs).toBe(30)
      expect(page1.totalPages).toBe(3)
      expect(page1.docs).toHaveLength(10)
    })

    test('should not return the same document on two pages of a branch read', async () => {
      const seen = new Set<number | string>()

      for (const page of [1, 2, 3]) {
        const result = await payload.find({
          branch: 'halloween',
          collection: postsSlug,
          limit: 10,
          page,
          sort: 'order',
          user,
        })

        for (const doc of result.docs) {
          expect(seen.has(doc.id)).toBe(false)
          seen.add(doc.id)
        }
      }

      expect(seen.size).toBe(30)
    })

    test('should agree between count and find on a branch', async () => {
      const counted = await payload.count({ branch: 'halloween', collection: postsSlug, user })
      const found = await payload.find({
        branch: 'halloween',
        collection: postsSlug,
        pagination: false,
        user,
      })

      expect(counted.totalDocs).toBe(found.docs.length)
      expect(counted.totalDocs).toBe(30)
    })

    test('should record branch-created documents in the changeset registry', async () => {
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: 'halloween' } },
      })

      expect(changes.docs).toHaveLength(5)
      expect(changes.docs[0]).toMatchObject({
        collectionSlug: postsSlug,
        documentID: String(changes.docs[0]!.doc?.value),
        entityType: 'collection',
        operation: 'create',
      })
    })

    test('should leave a branching-disabled collection unaffected by branch context', async () => {
      const doc = await payload.create({
        branch: 'halloween',
        collection: excludedSlug,
        data: { title: 'excluded' },
        user,
      })

      const fromMain = await payload.find({ collection: excludedSlug, pagination: false, user })

      expect(fromMain.docs.map((each) => each.id)).toContain(doc.id)

      await payload.delete({ id: doc.id, collection: excludedSlug, user })
    })

    test.todo('should leave query shapes unchanged when branching is disabled')
  })

  test.describe('Branch resolution', () => {
    test.todo(
      'should resolve the branch identically via Local API arg, query param and stored preference',
    )
    test.todo('should always resolve req.user from main, even on a branch')
  })

  /**
   * The gaps a coverage audit turned up: behaviours that are implemented and load-bearing
   * but were never asserted, so a regression in any of them would have been silent.
   */
  test.describe('Audit gaps', () => {
    const branch = 'auditwork'

    test.beforeAll(async () => {
      const existing = await payload.find({
        collection: branchesSlug,
        pagination: false,
        user,
        where: { name: { equals: branch } },
      })

      if (!existing.docs.length) {
        await payload.create({
          collection: branchesSlug,
          data: { name: branch },
          user,
        })
      }
    })

    test.afterEach(async () => {
      for (const collection of [postsSlug, pagesSlug, categoriesSlug] as const) {
        const rows = await payload.find({ branch: false, collection, pagination: false, user })

        for (const row of rows.docs) {
          await payload.delete({ id: row.id, branch: false, collection, user }).catch(() => {})
        }
      }

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      for (const change of changes.docs) {
        await payload
          .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
          .catch(() => {})
      }
    })

    // `withBranchVersionSelect` is the version-side twin of the collection guard: an
    // include-mode `select` narrows a row to exactly the fields named, which would drop
    // the injected columns the branch predicate and the canonical-ID projection depend
    // on. The three existing select tests all run against a collection with versions
    // off, so this guard was never exercised — and its failure mode is shadow-row
    // primary keys surfacing as document IDs in the admin drafts list.
    test('should keep canonical IDs when selecting fields on a branch drafts read', async () => {
      const doc = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'main title' },
        user,
      })

      await payload.update({
        id: doc.id,
        branch,
        collection: pagesSlug,
        data: { title: 'branch title' },
        draft: true,
        user,
      })

      const drafts = await payload.find({
        branch,
        collection: pagesSlug,
        draft: true,
        pagination: false,
        select: { title: true },
        user,
        where: { id: { equals: doc.id } },
      })

      expect(drafts.docs).toHaveLength(1)
      expect(String(drafts.docs[0]!.id)).toBe(String(doc.id))
      expect(drafts.docs[0]!.title).toBe('branch title')
    })

    test('should keep canonical IDs when selecting fields on a branch version read', async () => {
      const doc = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'main title' },
        user,
      })

      await payload.update({
        id: doc.id,
        branch,
        collection: pagesSlug,
        data: { _status: 'published', title: 'branch title' },
        user,
      })

      const versions = await payload.findVersions({
        branch,
        collection: pagesSlug,
        pagination: false,
        select: { parent: true, version: true },
        user,
        where: { parent: { equals: doc.id } },
      })

      // Every row reports the canonical parent, not the shadow row it hangs off.
      expect(versions.docs.length).toBeGreaterThan(0)

      for (const version of versions.docs) {
        expect(String(version.parent)).toBe(String(doc.id))
      }
    })

    // The bulk paths are what the admin list view's "edit many" and "delete many" use.
    test('should fork every matching document on a bulk update', async () => {
      const first = await payload.create({ collection: postsSlug, data: { title: 'first' }, user })
      const second = await payload.create({
        collection: postsSlug,
        data: { title: 'second' },
        user,
      })

      await payload.update({
        branch,
        collection: postsSlug,
        data: { title: 'bulk edited' },
        user,
        where: { id: { in: [first.id, second.id] } },
      })

      const onBranch = await payload.find({
        branch,
        collection: postsSlug,
        pagination: false,
        user,
      })
      const onMain = await payload.find({ collection: postsSlug, pagination: false, user })

      expect(onBranch.docs.map((doc) => doc.title).sort()).toEqual(['bulk edited', 'bulk edited'])
      expect(onMain.docs.map((doc) => doc.title).sort()).toEqual(['first', 'second'])
    })

    test('should tombstone every matching document on a bulk delete', async () => {
      const first = await payload.create({ collection: postsSlug, data: { title: 'first' }, user })
      const second = await payload.create({
        collection: postsSlug,
        data: { title: 'second' },
        user,
      })

      await payload.delete({
        branch,
        collection: postsSlug,
        user,
        where: { id: { in: [first.id, second.id] } },
      })

      const onBranch = await payload.find({
        branch,
        collection: postsSlug,
        pagination: false,
        user,
      })
      const onMain = await payload.find({ collection: postsSlug, pagination: false, user })

      expect(onBranch.docs).toHaveLength(0)
      expect(onMain.docs.map((doc) => doc.title).sort()).toEqual(['first', 'second'])
    })

    // Plan §15's precedence contract. The general form of the bug this audit started
    // from: the Local API argument and the query param must resolve to the same branch,
    // or one entry point quietly reads production while the other reads the branch.
    test('should resolve the same branch from a Local API argument and a query param', async () => {
      const doc = await payload.create({
        collection: postsSlug,
        data: { title: 'on main' },
        user,
      })

      await payload.update({
        id: doc.id,
        branch,
        collection: postsSlug,
        data: { title: 'on branch' },
        user,
      })

      const viaArgument = await payload.findByID({
        id: doc.id,
        branch,
        collection: postsSlug,
        user,
      })

      const viaQueryParam = await restClient.GET(`/${postsSlug}/${doc.id}?branch=${branch}&depth=0`)

      expect(viaArgument.title).toBe('on branch')
      expect((await viaQueryParam.json()).title).toBe(viaArgument.title)
    })
  })

  // `findDistinct` had no branch predicate in either adapter, so a branch's shadow rows
  // fed main's distinct values and the branch's own edits were missing from its own.
  test.describe('Distinct values on a branch', () => {
    const branch = 'distinctwork'
    const created: (number | string)[] = []

    test.beforeAll(async () => {
      const existing = await payload.find({
        collection: branchesSlug,
        pagination: false,
        user,
        where: { name: { equals: branch } },
      })

      if (!existing.docs.length) {
        await payload.create({
          collection: branchesSlug,
          data: { name: branch },
          user,
        })
      }
    })

    test.afterEach(async () => {
      const rows = await payload.find({
        branch: false,
        collection: postsSlug,
        pagination: false,
        user,
      })

      for (const row of rows.docs) {
        await payload
          .delete({ id: row.id, branch: false, collection: postsSlug, user })
          .catch(() => {})
      }

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch } },
      })

      for (const change of changes.docs) {
        await payload
          .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
          .catch(() => {})
      }

      created.length = 0
    })

    test('should reflect a branch edit and hide it from main', async () => {
      const doc = await payload.create({
        collection: postsSlug,
        data: { title: 'on main' },
        user,
      })

      created.push(doc.id)

      await payload.update({
        id: doc.id,
        branch,
        collection: postsSlug,
        data: { title: 'on branch' },
        user,
      })

      const onBranch = await payload.findDistinct({
        branch,
        collection: postsSlug,
        field: 'title',
        user,
      })
      const onMain = await payload.findDistinct({ collection: postsSlug, field: 'title', user })

      const values = (result: { values: { title?: unknown }[] }) =>
        result.values.map((value) => value.title)

      // One value each, and not the same one: the branch sees its edit, main sees its own
      // document, and neither sees the other's row.
      expect(values(onBranch as never)).toEqual(['on branch'])
      expect(values(onMain as never)).toEqual(['on main'])
    })
  })

  /**
   * §12.5. The gate answers the one question a document's own access control cannot:
   * may this reader be looking at a proposal rather than production. Every case here
   * uses a collection whose read access is the canonical public-site rule, because a
   * branch's copy of a published document satisfies that rule too.
   */
  test.describe('Branch visibility', () => {
    let publicDocID: number | string
    let restrictedUser: User
    const privateBranch = 'private-visibility'

    test.beforeAll(async () => {
      const reader = await payload.create({
        collection: 'users',
        data: { email: 'restricted@example.com', password: 'test' },
        user,
      })
      restrictedUser = { ...reader, collection: 'users' }

      for (const branch of ['visibility', privateBranch]) {
        const existing = await payload.find({
          collection: branchesSlug,
          pagination: false,
          user,
          where: { name: { equals: branch } },
        })

        if (!existing.docs.length) {
          await payload.create({
            collection: branchesSlug,
            data: { name: branch },
            user,
          })
        }
      }
    })

    test.beforeEach(async () => {
      const doc = await payload.create({
        collection: publicSlug,
        data: { _status: 'published', title: 'live on main' },
        user,
      })

      publicDocID = doc.id

      await payload.update({
        id: doc.id,
        branch: 'visibility',
        collection: publicSlug,
        data: { _status: 'published', title: 'unreleased on branch' },
        user,
      })

      await payload.update({
        id: doc.id,
        branch: privateBranch,
        collection: publicSlug,
        data: { _status: 'published', title: 'private unreleased content' },
        user,
      })

      await payload.updateGlobal({
        slug: headerGlobalSlug,
        data: { navLabel: 'main navigation' },
        user,
      })
    })

    test.afterEach(async () => {
      const rows = await payload.find({
        branch: false,
        collection: publicSlug,
        pagination: false,
        user,
      })

      for (const row of rows.docs) {
        await payload
          .delete({ id: row.id, branch: false, collection: publicSlug, user })
          .catch(() => {})
      }

      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { in: ['visibility', privateBranch] } },
      })

      for (const change of changes.docs) {
        await payload
          .delete({ id: change.id, collection: branchChangesSlug, overrideAccess: true })
          .catch(() => {})
      }
    })

    test('should refuse an anonymous read that names a branch', async () => {
      const res = await restClient.GET(`/${publicSlug}/${publicDocID}?branch=visibility`, {
        auth: false,
      })

      expect(res.status).toBe(403)
      await expect(
        payload.findByID({ id: publicDocID, branch: 'visibility', collection: publicSlug }),
      ).rejects.toMatchObject({ status: 403 })
    })

    test('should still serve main to an anonymous reader', async () => {
      // The gate must not cost anything to a request that never mentions a branch —
      // the public site is this request.
      const res = await restClient.GET(`/${publicSlug}/${publicDocID}`, { auth: false })
      const onMain = await payload.findByID({ id: publicDocID, collection: publicSlug })

      expect(res.status).toBe(200)
      expect((await res.json()).title).toBe('live on main')
      expect(onMain.title).toBe('live on main')
    })

    test('should refuse an anonymous list read that names a branch', async () => {
      const res = await restClient.GET(`/${publicSlug}?branch=visibility`, { auth: false })

      expect(res.status).toBe(403)
    })

    test('should refuse collection document access checks on an unreadable branch', async () => {
      const res = await restClient.POST(
        `/${publicSlug}/access/${publicDocID}?branch=${privateBranch}`,
        { auth: false, body: JSON.stringify({}) },
      )

      expect(res.status).toBe(403)
    })

    test('should refuse global document access checks on an unreadable branch', async () => {
      const res = await restClient.POST(
        `/globals/${headerGlobalSlug}/access?branch=${privateBranch}`,
        {
          auth: false,
          body: JSON.stringify({}),
        },
      )

      expect(res.status).toBe(403)
    })

    test('should serve the branch copy to a reader who can see the branch', async () => {
      const res = await restClient.GET(`/${publicSlug}/${publicDocID}?branch=visibility`)

      expect(res.status).toBe(200)
      expect((await res.json()).title).toBe('unreleased on branch')
    })

    test('should refuse a branch that does not exist', async () => {
      // Same answer as an unreadable branch, deliberately: distinguishing them would
      // tell an anonymous caller which branch names exist.
      const res = await restClient.GET(`/${publicSlug}/${publicDocID}?branch=no-such-branch`)

      expect(res.status).toBe(403)
    })

    test('should let a trusted Local API caller override branch access', async () => {
      const onBranch = await payload.findByID({
        id: publicDocID,
        branch: privateBranch,
        collection: publicSlug,
        overrideAccess: true,
      })

      expect(onBranch.title).toBe('private unreleased content')
    })

    test('should enforce branch access for the Local API by default', async () => {
      await expect(
        payload.findByID({
          id: publicDocID,
          branch: privateBranch,
          collection: publicSlug,
          user: restrictedUser,
        }),
      ).rejects.toThrow()
    })

    test('should enforce branch access for Local API global reads', async () => {
      await expect(
        payload.findGlobal({
          slug: headerGlobalSlug,
          branch: privateBranch,
          user: restrictedUser,
        }),
      ).rejects.toThrow()
    })
  })
})
