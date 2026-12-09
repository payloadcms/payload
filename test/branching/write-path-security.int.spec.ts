/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options"] }] -- Tests use the shared fixture wrapper. */

import type { Payload, User } from 'payload'

import {
  commitTransaction,
  createDataloaderCacheKey,
  createPayloadRequest,
  initTransaction,
  killTransaction,
} from 'payload'
import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { hookSpy } from './hookSpy.js'
import {
  branchChangesSlug,
  branchesSlug,
  headerGlobalSlug,
  homepageGlobalSlug,
  pagesSlug,
  postsSlug,
  restrictedSlug,
  uninitializedGlobalSlug,
} from './shared.js'

const createBranch = async ({
  name,
  payload,
  user,
}: {
  name: string
  payload: Payload
  user: User
}) =>
  payload.create({
    collection: branchesSlug,
    data: { name },
    user,
  })

const closeBranch = async ({ id, payload }: { id: number | string; payload: Payload }) =>
  payload.update({
    id,
    collection: branchesSlug,
    data: { status: 'closed' },
    overrideAccess: true,
  })

test.suite('Branching write-path security', { config: './config.ts' }, () => {
  let user: User

  test.beforeEach(async ({ payload }) => {
    const login = await payload.login({ collection: 'users', data: devUser })

    assert(login.user, 'Expected the seeded user to sign in.')
    user = { ...login.user, collection: 'users' }
  })

  test('should not fork a document before a denied single update', async ({ payload }) => {
    const branch = await createBranch({ name: 'Denied Update', payload, user })
    const editor = await payload.create({
      collection: 'users',
      data: { email: 'editor@example.com', password: 'test' },
      user,
    })
    const mainDocument = await payload.create({
      collection: restrictedSlug,
      data: { title: 'main title' },
      user,
    })

    await expect(
      payload.update({
        id: mainDocument.id,
        branch: branch.name,
        collection: restrictedSlug,
        data: { title: 'edited on branch' },
        disableTransaction: true,
        overrideAccess: false,
        user: { ...editor, collection: 'users' },
      }),
    ).rejects.toMatchObject({ status: 403 })

    const shadowRows = await payload.find({
      branch: false,
      collection: restrictedSlug,
      overrideAccess: true,
      pagination: false,
      showHiddenFields: true,
      where: {
        and: [{ _branch: { equals: branch.name } }, { _branchDocID: { equals: mainDocument.id } }],
      },
    })
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })

    expect(shadowRows.docs).toHaveLength(0)
    expect(changes.docs).toHaveLength(0)
  })

  test('should reject a bulk collection update on a closed branch', async ({ payload }) => {
    const branch = await createBranch({ name: 'Closed Bulk Update', payload, user })
    const first = await payload.create({
      collection: postsSlug,
      data: { title: 'first main title' },
      user,
    })
    const second = await payload.create({
      collection: postsSlug,
      data: { title: 'second main title' },
      user,
    })

    await closeBranch({ id: branch.id, payload })

    await expect(
      payload.update({
        branch: branch.name,
        collection: postsSlug,
        data: { title: 'closed branch title' },
        disableTransaction: true,
        overrideAccess: true,
        where: { id: { in: [first.id, second.id] } },
      }),
    ).rejects.toMatchObject({ status: 403 })

    const mainDocuments = await payload.find({
      collection: postsSlug,
      user,
      pagination: false,
      sort: 'title',
    })
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })

    expect(mainDocuments.docs.map(({ title }) => title)).toEqual([
      'first main title',
      'second main title',
    ])
    expect(changes.docs).toHaveLength(0)
  })

  test('should reject a closed collection write before project hooks run', async ({ payload }) => {
    const branch = await createBranch({ name: 'Closed Collection Hook', payload, user })
    const mainDocument = await payload.create({
      collection: postsSlug,
      data: { title: 'main title' },
      user,
    })

    await closeBranch({ id: branch.id, payload })

    let beforeOperationCalls = 0
    hookSpy.postBeforeOperation = () => {
      beforeOperationCalls += 1
    }

    try {
      await expect(
        payload.update({
          id: mainDocument.id,
          branch: branch.name,
          collection: postsSlug,
          data: { title: 'closed branch title' },
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ status: 403 })
    } finally {
      hookSpy.postBeforeOperation = undefined
    }

    expect(beforeOperationCalls).toBe(0)
  })

  test('should reject a global update on a closed branch', async ({ payload }) => {
    const branch = await createBranch({ name: 'Closed Global Update', payload, user })

    await payload.updateGlobal({
      slug: headerGlobalSlug,
      data: { navLabel: 'main navigation' },
      user,
    })
    await closeBranch({ id: branch.id, payload })

    await expect(
      payload.updateGlobal({
        slug: headerGlobalSlug,
        branch: branch.name,
        data: { navLabel: 'closed branch navigation' },
        disableTransaction: true,
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({ status: 403 })

    const main = await payload.findGlobal({
      slug: headerGlobalSlug,
      user,
    })
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })

    expect(main.navLabel).toBe('main navigation')
    expect(changes.docs).toHaveLength(0)
  })

  test('should reject a closed global write before project hooks run', async ({ payload }) => {
    const branch = await createBranch({ name: 'Closed Global Hook', payload, user })

    await payload.updateGlobal({
      slug: headerGlobalSlug,
      data: { navLabel: 'main navigation' },
      user,
    })
    await closeBranch({ id: branch.id, payload })

    let beforeOperationCalls = 0
    hookSpy.headerBeforeOperation = () => {
      beforeOperationCalls += 1
    }

    try {
      await expect(
        payload.updateGlobal({
          slug: headerGlobalSlug,
          branch: branch.name,
          data: { navLabel: 'closed branch navigation' },
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ status: 403 })
    } finally {
      hookSpy.headerBeforeOperation = undefined
    }

    expect(beforeOperationCalls).toBe(0)
  })

  test('should keep the first global write isolated to its branch', async ({ payload }) => {
    const branch = await createBranch({ name: 'First Global Write', payload, user })

    await payload.updateGlobal({
      slug: uninitializedGlobalSlug,
      branch: branch.name,
      data: { branchValue: 'branch-only value' },
      user,
    })

    const onMain = await payload.findGlobal({
      slug: uninitializedGlobalSlug,
      user,
    })
    const onBranch = await payload.findGlobal({
      slug: uninitializedGlobalSlug,
      branch: branch.name,
      user,
    })
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })

    expect(onMain.branchValue).not.toBe('branch-only value')
    expect(onBranch.branchValue).toBe('branch-only value')
    expect(changes.docs).toHaveLength(1)
    expect(changes.docs[0]).toMatchObject({
      entityType: 'global',
      globalSlug: uninitializedGlobalSlug,
      operation: 'update',
    })
  })

  test('should reject a global version restore on a closed branch', async ({ payload }) => {
    const branch = await createBranch({ name: 'Closed Global Restore', payload, user })

    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { _status: 'published', heroTitle: 'historical branch title' },
      user,
    })
    await payload.updateGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      data: { _status: 'published', heroTitle: 'current branch title' },
      user,
    })

    const versions = await payload.findGlobalVersions({
      slug: homepageGlobalSlug,
      branch: branch.name,
      user,
      pagination: false,
    })
    const historicalVersion = versions.docs.find(
      ({ version }) => version.heroTitle === 'historical branch title',
    )

    expect(historicalVersion).toBeDefined()

    await closeBranch({ id: branch.id, payload })

    await expect(
      payload.restoreGlobalVersion({
        id: historicalVersion!.id,
        slug: homepageGlobalSlug,
        branch: branch.name,
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({ status: 403 })

    const onBranch = await payload.findGlobal({
      slug: homepageGlobalSlug,
      branch: branch.name,
      user,
    })

    expect(onBranch.heroTitle).toBe('current branch title')
  })

  test('should remove a rejected create from a closed branch without a transaction', async ({
    payload,
  }) => {
    const branch = await createBranch({ name: 'Closed Create', payload, user })

    await closeBranch({ id: branch.id, payload })

    await expect(
      payload.create({
        branch: branch.name,
        collection: postsSlug,
        data: { title: 'created after closing' },
        disableTransaction: true,
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({ status: 403 })

    const branchRows = await payload.find({
      branch: false,
      collection: postsSlug,
      overrideAccess: true,
      pagination: false,
      showHiddenFields: true,
      where: { _branch: { equals: branch.name } },
    })

    expect(branchRows.docs).toHaveLength(0)
  })

  test('should fork before restoring a collection version on an untouched branch', async ({
    payload,
  }) => {
    const mainDocument = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', title: 'historical main title' },
      user,
    })

    await payload.update({
      id: mainDocument.id,
      collection: pagesSlug,
      data: { _status: 'published', title: 'current main title' },
      user,
    })

    const versions = await payload.findVersions({
      collection: pagesSlug,
      user,
      pagination: false,
      where: { parent: { equals: mainDocument.id } },
    })
    const historicalVersion = versions.docs.find(
      ({ version }) => version.title === 'historical main title',
    )

    expect(historicalVersion).toBeDefined()

    const branch = await createBranch({ name: 'Restore Untouched', payload, user })

    await payload.restoreVersion({
      id: historicalVersion!.id,
      branch: branch.name,
      collection: pagesSlug,
      user,
    })

    const onMain = await payload.findByID({
      id: mainDocument.id,
      collection: pagesSlug,
      user,
    })
    const onBranch = await payload.findByID({
      id: mainDocument.id,
      branch: branch.name,
      collection: pagesSlug,
      user,
    })
    const changes = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })

    expect(onMain.title).toBe('current main title')
    expect(onBranch.title).toBe('historical main title')
    expect(changes.docs).toHaveLength(1)
    expect(changes.docs[0]).toMatchObject({
      collectionSlug: pagesSlug,
      operation: 'update',
    })
  })

  test('should refresh the caller request after restoring a collection version', async ({
    payload,
  }) => {
    const mainDocument = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', title: 'historical main title' },
      user,
    })

    await payload.update({
      id: mainDocument.id,
      collection: pagesSlug,
      data: { _status: 'published', title: 'current main title' },
      user,
    })

    const versions = await payload.findVersions({
      collection: pagesSlug,
      user,
      pagination: false,
      where: { parent: { equals: mainDocument.id } },
    })
    const historicalVersion = versions.docs.find(
      ({ version }) => version.title === 'historical main title',
    )

    expect(historicalVersion).toBeDefined()

    const branch = await createBranch({ name: 'Restore Same Request', payload, user })
    const req = await createPayloadRequest({ branch: branch.name, payload, user })
    const cacheKey = createDataloaderCacheKey({
      branch: branch.name,
      collectionSlug: pagesSlug,
      currentDepth: 0,
      depth: 1,
      docID: mainDocument.id,
      draft: false,
      fallbackLocale: req.fallbackLocale!,
      locale: req.locale!,
      overrideAccess: false,
      showHiddenFields: false,
      transactionID: req.transactionID!,
    })
    const beforeRestore = await req.payloadDataLoader.load(cacheKey)

    await payload.restoreVersion({
      id: historicalVersion!.id,
      collection: pagesSlug,
      req,
    })

    const afterRestore = await req.payloadDataLoader.load(cacheKey)

    expect(beforeRestore.title).toBe('current main title')
    expect(afterRestore.title).toBe('historical main title')
  })

  test.options(
    'should roll back beforeOperation writes when a branch version restore fails',
    {
      db: (databaseAdapter) => databaseAdapter === 'mongodb' || databaseAdapter === 'mongodb-atlas',
    },
    async ({ payload }) => {
      const mainDocument = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'historical main title' },
        user,
      })

      await payload.update({
        id: mainDocument.id,
        collection: pagesSlug,
        data: { _status: 'published', title: 'current main title' },
        user,
      })

      const versions = await payload.findVersions({
        collection: pagesSlug,
        user,
        pagination: false,
        where: { parent: { equals: mainDocument.id } },
      })
      const historicalVersion = versions.docs.find(
        ({ version }) => version.title === 'historical main title',
      )

      expect(historicalVersion).toBeDefined()

      const branch = await createBranch({ name: 'Restore Hook Rollback', payload, user })
      const req = await createPayloadRequest({ payload, user })
      const sentinelEmail = 'restore-hook-sentinel@example.com'
      let beforeOperationCalls = 0
      const operationOrder: string[] = []

      hookSpy.pageBeforeOperation = async ({ req }) => {
        expect(req.user?.id).toBe(user.id)
        beforeOperationCalls += 1

        await req.payload.create({
          collection: 'users',
          data: { email: sentinelEmail, password: 'test' },
          req,
        })
        operationOrder.push('beforeOperation')
      }
      hookSpy.pageBeforeChange = () => {
        operationOrder.push('beforeChange')
        throw new Error('Rejected after the restore beforeOperation hook')
      }
      hookSpy.pageUpdateAccess = () => {
        operationOrder.push('access')
      }

      try {
        await expect(
          payload.restoreVersion({
            id: historicalVersion!.id,
            branch: branch.name,
            collection: pagesSlug,
            req,
          }),
        ).rejects.toThrow('Rejected after the restore beforeOperation hook')
      } finally {
        hookSpy.pageBeforeChange = undefined
        hookSpy.pageBeforeOperation = undefined
        hookSpy.pageUpdateAccess = undefined
      }

      const sentinelUsers = await payload.find({
        collection: 'users',
        user,
        pagination: false,
        where: { email: { equals: sentinelEmail } },
      })
      const shadowRows = await payload.find({
        branch: false,
        collection: pagesSlug,
        overrideAccess: true,
        pagination: false,
        showHiddenFields: true,
        where: {
          and: [
            { _branch: { equals: branch.name } },
            { _branchDocID: { equals: mainDocument.id } },
          ],
        },
      })
      const changes = await payload.find({
        collection: branchChangesSlug,
        overrideAccess: true,
        pagination: false,
        where: { branch: { equals: branch.name } },
      })
      const sameRequestRead = await payload.findByID({
        id: mainDocument.id,
        branch: branch.name,
        collection: pagesSlug,
        req,
      })

      expect(beforeOperationCalls).toBe(1)
      expect(operationOrder).toEqual(['beforeOperation', 'access', 'beforeChange'])
      expect(sentinelUsers.docs).toHaveLength(0)
      expect(shadowRows.docs).toHaveLength(0)
      expect(changes.docs).toHaveLength(0)
      expect(sameRequestRead.title).toBe('current main title')
    },
  )

  test.options(
    'should reject an untouched branch restore inside a caller transaction without side effects',
    {
      db: (databaseAdapter) => databaseAdapter === 'mongodb' || databaseAdapter === 'mongodb-atlas',
    },
    async ({ payload }) => {
      const mainDocument = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'historical main title' },
        user,
      })

      await payload.update({
        id: mainDocument.id,
        collection: pagesSlug,
        data: { _status: 'published', title: 'current main title' },
        user,
      })

      const versions = await payload.findVersions({
        collection: pagesSlug,
        user,
        pagination: false,
        where: { parent: { equals: mainDocument.id } },
      })
      const historicalVersion = versions.docs.find(
        ({ version }) => version.title === 'historical main title',
      )

      expect(historicalVersion).toBeDefined()

      const branch = await createBranch({ name: 'Caller Restore Untouched', payload, user })
      const req = await createPayloadRequest({ payload, user })
      const didStartTransaction = await initTransaction(req)
      const callerTransactionID = await req.transactionID

      expect(didStartTransaction).toBe(true)

      const earlierDocument = await payload.create({
        collection: postsSlug,
        data: { title: 'created before rejected branch restore' },
        req,
      })

      try {
        await expect(
          payload.restoreVersion({
            id: historicalVersion!.id,
            branch: branch.name,
            collection: pagesSlug,
            req,
          }),
        ).rejects.toMatchObject({
          message: 'Cannot restore an untouched branch document within an existing transaction.',
          status: 409,
        })

        expect(req.transactionID).toBe(callerTransactionID)

        const shadowRows = await payload.find({
          branch: false,
          collection: pagesSlug,
          overrideAccess: true,
          pagination: false,
          showHiddenFields: true,
          where: {
            and: [
              { _branch: { equals: branch.name } },
              { _branchDocID: { equals: mainDocument.id } },
            ],
          },
        })
        const changes = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: branch.name } },
        })

        expect(shadowRows.docs).toHaveLength(0)
        expect(changes.docs).toHaveLength(0)

        await commitTransaction(req)

        const persistedDocument = await payload.findByID({
          id: earlierDocument.id,
          collection: postsSlug,
          user,
        })
        const shadowRowsAfterCommit = await payload.find({
          branch: false,
          collection: pagesSlug,
          overrideAccess: true,
          pagination: false,
          showHiddenFields: true,
          where: {
            and: [
              { _branch: { equals: branch.name } },
              { _branchDocID: { equals: mainDocument.id } },
            ],
          },
        })
        const changesAfterCommit = await payload.find({
          collection: branchChangesSlug,
          overrideAccess: true,
          pagination: false,
          where: { branch: { equals: branch.name } },
        })

        expect(persistedDocument.title).toBe('created before rejected branch restore')
        expect(shadowRowsAfterCommit.docs).toHaveLength(0)
        expect(changesAfterCommit.docs).toHaveLength(0)
      } finally {
        if (req.transactionID) {
          await killTransaction(req)
        }
      }
    },
  )

  test.options(
    'should preserve caller work when a collection version restore fails',
    {
      db: (databaseAdapter) => databaseAdapter === 'mongodb' || databaseAdapter === 'mongodb-atlas',
    },
    async ({ payload }) => {
      const req = await createPayloadRequest({ payload, user })
      const didStartTransaction = await initTransaction(req)
      const callerTransactionID = await req.transactionID

      expect(didStartTransaction).toBe(true)

      const earlierDocument = await payload.create({
        collection: postsSlug,
        data: { title: 'created before failed collection restore' },
        req,
      })

      try {
        await expect(
          payload.restoreVersion({
            id: '',
            collection: pagesSlug,
            req,
          }),
        ).rejects.toThrow('Missing ID of version to restore.')

        expect(req.transactionID).toBe(callerTransactionID)

        await commitTransaction(req)

        const persistedDocument = await payload.findByID({
          id: earlierDocument.id,
          collection: postsSlug,
          user,
        })

        expect(persistedDocument.title).toBe('created before failed collection restore')
      } finally {
        if (req.transactionID) {
          await killTransaction(req)
        }
      }
    },
  )

  test.options(
    'should preserve caller work when a global version restore fails',
    {
      db: (databaseAdapter) => databaseAdapter === 'mongodb' || databaseAdapter === 'mongodb-atlas',
    },
    async ({ payload }) => {
      const req = await createPayloadRequest({ payload, user })
      const didStartTransaction = await initTransaction(req)
      const callerTransactionID = await req.transactionID

      expect(didStartTransaction).toBe(true)

      const earlierDocument = await payload.create({
        collection: postsSlug,
        data: { title: 'created before failed global restore' },
        req,
      })

      try {
        await expect(
          payload.restoreGlobalVersion({
            id: '',
            slug: homepageGlobalSlug,
            req,
          }),
        ).rejects.toThrow()

        expect(req.transactionID).toBe(callerTransactionID)

        await commitTransaction(req)

        const persistedDocument = await payload.findByID({
          id: earlierDocument.id,
          collection: postsSlug,
          user,
        })

        expect(persistedDocument.title).toBe('created before failed global restore')
      } finally {
        if (req.transactionID) {
          await killTransaction(req)
        }
      }
    },
  )
})
