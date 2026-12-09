import type { User } from 'payload'

import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  branchChangesSlug,
  branchesSlug,
  branchMergesSlug,
  categoriesSlug,
  postsSlug,
} from './shared.js'

test.suite('Branching internal collections', { config: './config.ts' }, () => {
  let admin: User

  test.beforeEach(async ({ payload }) => {
    const login = await payload.login({ collection: 'users', data: devUser })
    assert(login.user?.id, 'Expected the seeded user to sign in.')

    admin = { ...login.user, collection: 'users' }
  })

  test('should reject duplicate branch names instead of generating another identifier', async ({
    payload,
  }) => {
    await payload.create({
      collection: branchesSlug,
      data: { name: 'Campaign / 日本語' },
      user: admin,
    })

    await expect(
      payload.create({
        collection: branchesSlug,
        data: { name: 'Campaign / 日本語' },
        user: admin,
      }),
    ).rejects.toMatchObject({ data: { errors: [expect.objectContaining({ path: 'name' })] } })
  })

  test('should reject the reserved main branch name', async ({ payload }) => {
    await expect(
      payload.create({ collection: branchesSlug, data: { name: 'main' }, user: admin }),
    ).rejects.toMatchObject({ data: { errors: [expect.objectContaining({ path: 'name' })] } })
  })

  test('should require a branch name', async ({ payload }) => {
    await expect(
      payload.create({ collection: branchesSlug, data: { name: '' }, user: admin }),
    ).rejects.toMatchObject({ data: { errors: [expect.objectContaining({ path: 'name' })] } })
  })

  test('should preserve a branch name when updating its description', async ({ payload }) => {
    const branch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Campaign / 日本語' },
      user: admin,
    })

    const updated = await payload.update({
      id: branch.id,
      collection: branchesSlug,
      data: { name: 'Renamed', description: 'Updated description' },
      user: admin,
    })

    expect(updated).toMatchObject({ name: branch.name, description: 'Updated description' })
    expect(updated).not.toHaveProperty('slug')
  })

  test('should restrict branch updates to branches the user can read', async ({ payload }) => {
    const user = await payload.create({
      collection: 'users',
      data: { email: 'branch-reader@example.com', password: 'test' },
      user: admin,
    })
    const privateBranch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Private Visibility' },
      user: admin,
    })

    await expect(
      payload.update({
        id: privateBranch.id,
        collection: branchesSlug,
        data: { description: 'unauthorised change' },
        overrideAccess: false,
        user: { ...user, collection: 'users' },
      }),
    ).rejects.toThrow()
  })

  test('should keep branch status fields under server control', async ({ payload }) => {
    const user = await payload.create({
      collection: 'users',
      data: { email: 'branch-editor@example.com', password: 'test' },
      user: admin,
    })
    const branch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Editable Branch' },
      user: admin,
    })

    const updated = await payload.update({
      id: branch.id,
      collection: branchesSlug,
      data: {
        mergedAt: new Date().toISOString(),
        mergeProgress: '999/999',
        status: 'closed',
      },
      overrideAccess: false,
      user: { ...user, collection: 'users' },
    })

    expect(updated.mergeProgress).toBeFalsy()
    expect(updated.mergedAt).toBeFalsy()
    expect(updated.status).toBe('open')
  })

  test('should prevent callers from reading the branch change registry', async ({ payload }) => {
    const user = await payload.create({
      collection: 'users',
      data: { email: 'change-reader@example.com', password: 'test' },
      user: admin,
    })

    await payload.create({
      collection: branchesSlug,
      data: { name: 'Visible Branch' },
      user: admin,
    })
    await payload.create({
      collection: branchesSlug,
      data: { name: 'Private Visibility' },
      user: admin,
    })
    await payload.create({
      collection: branchChangesSlug,
      data: {
        branch: 'visible-branch',
        entityType: 'global',
        globalSlug: 'header',
        operation: 'update',
      },
      overrideAccess: true,
    })
    await payload.create({
      collection: branchChangesSlug,
      data: {
        branch: 'private-visibility',
        entityType: 'global',
        globalSlug: 'header',
        operation: 'update',
      },
      overrideAccess: true,
    })

    await expect(
      payload.find({
        collection: branchChangesSlug,
        overrideAccess: false,
        pagination: false,
        user: { ...user, collection: 'users' },
      }),
    ).rejects.toThrow()
  })

  test('should prevent callers from writing the branch change registry', async ({ payload }) => {
    const user = await payload.create({
      collection: 'users',
      data: { email: 'change-writer@example.com', password: 'test' },
      user: admin,
    })
    const branch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Protected Registry' },
      user: admin,
    })
    const existing = await payload.create({
      collection: branchChangesSlug,
      data: {
        branch: branch.name,
        entityType: 'global',
        globalSlug: 'header',
        operation: 'update',
      },
      overrideAccess: true,
    })
    const actingUser = { ...user, collection: 'users' } as const

    await expect(
      payload.create({
        collection: branchChangesSlug,
        data: {
          branch: branch.name,
          entityType: 'global',
          globalSlug: 'homepage',
          operation: 'update',
        },
        overrideAccess: false,
        user: actingUser,
      }),
    ).rejects.toThrow()

    await expect(
      payload.update({
        id: existing.id,
        collection: branchChangesSlug,
        data: { operation: 'delete' },
        overrideAccess: false,
        user: actingUser,
      }),
    ).rejects.toThrow()

    await expect(
      payload.delete({
        id: existing.id,
        collection: branchChangesSlug,
        overrideAccess: false,
        user: actingUser,
      }),
    ).rejects.toThrow()
  })

  test('should remove branch state before deleting a branch record', async ({ payload }) => {
    const branch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Disposable Branch' },
      user: admin,
    })
    const post = await payload.create({
      collection: postsSlug,
      data: { title: 'main title' },
      user: admin,
    })

    await payload.update({
      id: post.id,
      branch: branch.name,
      collection: postsSlug,
      data: { title: 'discarded branch title' },
      user: admin,
    })
    await payload.create({
      collection: branchMergesSlug,
      data: { branch: branch.name, changes: [], mergedAt: new Date().toISOString() },
      overrideAccess: true,
    })
    await payload.create({
      collection: 'payload-jobs',
      data: {
        input: { branch: branch.name },
        taskSlug: 'scheduleMerge',
        waitUntil: new Date(Date.now() + 60_000).toISOString(),
      },
      overrideAccess: true,
    })

    await payload.delete({
      id: branch.id,
      collection: branchesSlug,
      user: admin,
    })
    await payload.create({
      collection: branchesSlug,
      data: { name: 'Disposable Branch' },
      user: admin,
    })

    const postOnRecreatedBranch = await payload.findByID({
      id: post.id,
      branch: branch.name,
      collection: postsSlug,
      user: admin,
    })
    const remainingChanges = await payload.find({
      collection: branchChangesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })
    const remainingMerges = await payload.find({
      collection: branchMergesSlug,
      overrideAccess: true,
      pagination: false,
      where: { branch: { equals: branch.name } },
    })
    const remainingJobs = await payload.find({
      collection: 'payload-jobs',
      overrideAccess: true,
      pagination: false,
      where: {
        and: [
          { taskSlug: { equals: 'scheduleMerge' } },
          { 'input.branch': { equals: branch.name } },
        ],
      },
    })

    expect(postOnRecreatedBranch.title).toBe('main title')
    expect(remainingChanges.docs).toHaveLength(0)
    expect(remainingMerges.docs).toHaveLength(0)
    expect(remainingJobs.docs).toHaveLength(0)
  })

  test('should not delete a branch while its scheduled merge is running', async ({ payload }) => {
    const branch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Running Merge Branch' },
      user: admin,
    })

    await payload.create({
      collection: 'payload-jobs',
      data: {
        input: { branch: branch.name },
        processingUntil: new Date(Date.now() + 60_000).toISOString(),
        taskSlug: 'scheduleMerge',
        waitUntil: new Date(Date.now() - 60_000).toISOString(),
      },
      overrideAccess: true,
    })

    await expect(
      payload.delete({
        id: branch.id,
        collection: branchesSlug,
        user: admin,
      }),
    ).rejects.toThrow()

    const preservedBranch = await payload.findByID({
      id: branch.id,
      collection: branchesSlug,
      user: admin,
    })

    expect(preservedBranch.name).toBe(branch.name)
  })

  test('should refuse branch deletion when main references a branch-created document', async ({
    payload,
  }) => {
    const branch = await payload.create({
      collection: branchesSlug,
      data: { name: 'Referenced Branch Target' },
      user: admin,
    })
    const branchCategory = await payload.create({
      branch: branch.name,
      collection: categoriesSlug,
      data: { name: 'branch category' },
      user: admin,
    })
    const mainPost = await payload.create({
      collection: postsSlug,
      data: { category: branchCategory.id, title: 'main post' },
      user: admin,
    })

    await expect(
      payload.delete({
        id: branch.id,
        collection: branchesSlug,
        user: admin,
      }),
    ).rejects.toThrow()

    const preservedMainPost = await payload.findByID({
      id: mainPost.id,
      collection: postsSlug,
      depth: 0,
      user: admin,
    })
    const preservedBranch = await payload.findByID({
      id: branch.id,
      collection: branchesSlug,
      user: admin,
    })

    expect(preservedMainPost.category).toBe(branchCategory.id)
    expect(preservedBranch.name).toBe(branch.name)
  })
})
