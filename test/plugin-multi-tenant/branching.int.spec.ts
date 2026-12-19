/* eslint-disable payload/no-relative-monorepo-imports -- Exercise the Admin's internal schedule handlers. */
import type { Payload } from 'payload'

import { createPayloadRequest, getAccessResults } from 'payload'
import { expect } from 'vitest'

import { getGlobalViewRedirect } from '../../packages/plugin-multi-tenant/src/utilities/getGlobalViewRedirect.js'
import {
  getUpcomingBranchMergesHandler,
  scheduleMergeHandler,
} from '../../packages/ui/src/utilities/scheduleMergeHandler.js'
import { test } from '../__helpers/int/vitest.js'
import { credentials } from './credentials.js'
import {
  autosaveGlobalSlug,
  menuSlug,
  multiTenantPostsSlug,
  notTenantedSlug,
  relationshipsSlug,
  tenantsSlug,
  usersSlug,
} from './shared.js'

const branch = 'New menu'
const branches = 'payload-branches'

async function setup({ payload }: { payload: Payload }) {
  const { docs: tenants } = await payload.find({ collection: tenantsSlug, overrideAccess: true })
  const blue = tenants.find(({ name }) => name === 'Blue Dog')!.id
  const steel = tenants.find(({ name }) => name === 'Steel Cat')!.id
  const { docs: users } = await payload.find({
    collection: usersSlug,
    depth: 0,
    overrideAccess: true,
  })
  const editor = ({ email }: { email: string }) => ({
    overrideAccess: false,
    user: { ...users.find((u) => u.email === email)!, collection: usersSlug } as const,
  })
  const owner = editor(credentials.blueDog)
  const other = editor(credentials.steelCat)
  const admin = editor(credentials.admin)
  const dual = editor(credentials.memberUser)
  const release = await payload.create({
    ...owner,
    collection: branches,
    data: { name: branch, tenant: blue },
    depth: 0,
  })
  return { admin, blue, dual, other, owner, release, steel }
}

test.suite('Tenant-owned branches', { config: './config.ts' }, () => {
  test('protects pending changes even when discarding the entire branch', async ({ payload }) => {
    const { blue, other, owner, release } = await setup({ payload })
    const post = await payload.create({
      ...owner,
      branch,
      collection: relationshipsSlug,
      data: { title: 'Special', tenant: blue },
    })
    await expect(payload.branches.discard({ ...other, branch })).rejects.toThrow()
    expect((await payload.count({ ...other, collection: branches })).totalDocs).toBe(0)
    await expect(
      payload.delete({ ...other, collection: branches, id: release.id }),
    ).rejects.toThrow()
    await expect(payload.branches.merge({ ...other, branch, dryRun: true })).rejects.toThrow()
    await expect(
      payload.find({ ...other, branch, collection: relationshipsSlug }),
    ).rejects.toThrow()
    expect(
      await payload.findByID({ ...owner, branch, collection: relationshipsSlug, id: post.id }),
    ).toMatchObject({ title: 'Special' })
    expect((await payload.branches.discard({ ...owner, branch })).discarded).toHaveLength(1)
  })

  test('requires a valid immutable owner and treats the cookie as a default only', async ({
    payload,
    restClientInstance: restClient,
  }) => {
    const { blue, other, owner, release, steel } = await setup({ payload })
    const req = { headers: new Headers({ cookie: `payload-tenant=${blue}` }) }
    await expect(
      payload.create({
        ...other,
        collection: branches,
        data: { name: 'Forged', tenant: blue },
        req,
      }),
    ).rejects.toThrow()
    const { token } = await payload.login({ collection: usersSlug, data: credentials.blueDog })
    const response = await restClient.POST('/payload-branches', {
      auth: false,
      body: JSON.stringify({ name: 'Default' }),
      headers: { Authorization: `JWT ${token}`, cookie: `payload-tenant=${blue}` },
    })
    expect(response.status).toBe(201)
    const created = await response.json()
    expect(
      (await payload.findByID({ ...owner, collection: branches, depth: 0, id: created.doc.id }))
        .tenant,
    ).toBe(blue)
    const missing = await restClient.POST('/payload-branches', {
      auth: false,
      body: JSON.stringify({ name: 'Missing' }),
      headers: { Authorization: `JWT ${token}` },
    })
    expect([400, 403]).toContain(missing.status)
    await expect(
      payload.update({
        collection: branches,
        id: release.id,
        data: { tenant: steel },
        overrideAccess: true,
      }),
    ).rejects.toThrow()
    await expect(
      payload.delete({ collection: tenantsSlug, id: blue, overrideAccess: true }),
    ).rejects.toThrow()
  })

  test('scopes inherited rows and writes even for multi-tenant editors and administrators', async ({
    payload,
  }) => {
    const { admin, blue, dual, steel } = await setup({ payload })
    const foreign = await payload.create({
      ...admin,
      collection: relationshipsSlug,
      data: { tenant: steel, title: 'Other' },
    })
    for (const actor of [dual, admin]) {
      const menus = await payload.find({ ...actor, branch, collection: menuSlug, depth: 0 })
      expect(menus.docs.map((menu) => menu.tenant)).toEqual([blue])
      await expect(
        payload.update({
          ...actor,
          branch,
          collection: relationshipsSlug,
          id: foreign.id,
          data: { title: 'Wrong' },
        }),
      ).rejects.toThrow()
      await expect(
        payload.delete({ ...actor, branch, collection: relationshipsSlug, id: foreign.id }),
      ).rejects.toThrow()
      await expect(
        payload.create({
          ...actor,
          branch,
          collection: relationshipsSlug,
          data: { tenant: steel, title: 'Wrong' },
        }),
      ).rejects.toThrow()
    }
    expect(
      (await payload.count({ collection: 'payload-branch-changes', overrideAccess: true }))
        .totalDocs,
    ).toBe(0)
  })

  test('refuses reassignment and foreign references on a tenant branch', async ({ payload }) => {
    const { admin, blue, steel } = await setup({ payload })
    const collection = relationshipsSlug
    const foreign = await payload.create({
      ...admin,
      collection,
      data: { tenant: steel, title: 'Other' },
    })
    const doc = await payload.create({
      ...admin,
      collection,
      branch,
      data: { tenant: blue, title: 'Own' },
    })
    const options = { ...admin, branch, collection, id: doc.id } as const
    await expect(payload.update({ ...options, data: { tenant: steel } })).rejects.toThrow()
    await expect(
      payload.update({ ...options, data: { relationship: foreign.id } }),
    ).rejects.toThrow()
    expect((await payload.findByID({ ...options, depth: 0 })).tenant).toBe(blue)
  })

  test('reads shared content from main without allowing writes through a branch', async ({
    payload,
  }) => {
    const { admin, blue, owner, steel } = await setup({ payload })
    await expect(
      payload.update({
        ...admin,
        branch,
        collection: usersSlug,
        id: owner.user.id,
        data: { tenants: [] },
      }),
    ).rejects.toThrow()
    const global = { ...admin, slug: 'site-header' } as const
    await payload.updateGlobal({ ...global, data: { title: 'Shared header' } })
    expect((await payload.findGlobal({ ...global, branch })).title).toBe('Shared header')
    await expect(
      payload.updateGlobal({ ...global, branch, data: { title: 'Changed' } }),
    ).rejects.toThrow()
    expect((await payload.findGlobal(global)).title).toBe('Shared header')

    await payload.updateGlobal({ ...global, data: { title: 'Edited on main' } })
    expect((await payload.findGlobal({ ...global, branch })).title).toBe('Edited on main')

    const shared = await payload.create({
      ...admin,
      collection: multiTenantPostsSlug,
      data: { title: 'Shared post', tenant: [blue, steel] },
    })
    const post = { ...admin, branch, collection: multiTenantPostsSlug, id: shared.id } as const
    expect((await payload.findByID(post)).title).toBe('Shared post')
    await expect(payload.update({ ...post, data: { title: 'Changed' } })).rejects.toThrow()

    const doc = await payload.create({
      ...owner,
      collection: notTenantedSlug,
      data: { name: 'Shared' },
    })
    expect(
      await payload.findByID({ ...owner, branch, collection: notTenantedSlug, id: doc.id }),
    ).toMatchObject({ name: 'Shared' })
    await expect(
      payload.update({
        ...owner,
        branch,
        collection: notTenantedSlug,
        id: doc.id,
        data: { name: 'Changed' },
      }),
    ).rejects.toThrow()
    await expect(
      payload.delete({ overrideAccess: true, branch, collection: notTenantedSlug, id: doc.id }),
    ).rejects.toThrow()
    expect(
      (await payload.findByID({ ...owner, collection: notTenantedSlug, id: doc.id })).name,
    ).toBe('Shared')
  })

  test('refuses to merge a document transferred to another tenant on main', async ({ payload }) => {
    const { admin, blue, steel } = await setup({ payload })
    const doc = await payload.create({
      ...admin,
      collection: relationshipsSlug,
      data: { tenant: blue, title: 'Before' },
    })
    await payload.update({
      ...admin,
      collection: relationshipsSlug,
      branch,
      id: doc.id,
      data: { title: 'Changed' },
    })
    await payload.update({
      ...admin,
      collection: relationshipsSlug,
      id: doc.id,
      data: { tenant: steel },
    })
    await expect(payload.branches.merge({ ...admin, branch, dryRun: true })).rejects.toThrow()
    await expect(payload.branches.merge({ ...admin, branch })).rejects.toThrow()
    expect(
      await payload.findByID({ ...admin, collection: relationshipsSlug, depth: 0, id: doc.id }),
    ).toMatchObject({ tenant: steel, title: 'Before' })
    expect((await payload.branches.discard({ ...admin, branch })).discarded).toHaveLength(1)
  })

  test('limits drafts and version history to the branch owner', async ({ payload }) => {
    const { admin, blue, steel } = await setup({ payload })
    for (const tenant of [blue, steel]) {
      await payload.create({
        ...admin,
        collection: autosaveGlobalSlug,
        data: { tenant, title: 'Draft' },
        draft: true,
      })
    }
    const options = { ...admin, collection: autosaveGlobalSlug, branch, depth: 0 } as const
    expect((await payload.find({ ...options, draft: true })).docs.map((doc) => doc.tenant)).toEqual(
      [blue],
    )
    expect((await payload.findVersions(options)).docs.map((doc) => doc.version.tenant)).toEqual([
      blue,
    ])
  })

  test('opens a tenant global and creates its autosave draft on the active branch', async ({
    payload,
  }) => {
    const { admin, blue } = await setup({ payload })
    const headers = new Headers({ cookie: `payload-tenant=${blue}` })
    const req = await createPayloadRequest({ branch, payload, req: { headers }, user: admin.user })
    const route = await getGlobalViewRedirect({
      slug: autosaveGlobalSlug,
      headers,
      payload,
      req,
      server: {
        unauthorized: () => {
          throw new Error('Unauthorized')
        },
      },
      tenantFieldName: 'tenant',
      tenantsArrayFieldName: 'tenants',
      tenantsArrayTenantFieldName: 'tenant',
      tenantsCollectionSlug: tenantsSlug,
      useAsTitle: 'name',
      user: admin.user,
      userHasAccessToAllTenants: () => true,
      view: 'list',
    })
    const query = { ...admin, collection: autosaveGlobalSlug, depth: 0, draft: true } as const
    const drafts = await payload.find({ ...query, branch })
    expect(drafts.docs.map(({ tenant }) => tenant)).toEqual([blue])
    expect((await payload.find(query)).totalDocs).toBe(0)
    expect(route).toContain(String(drafts.docs[0]!.id))
    expect(new URL(String(route), req.url).searchParams.get('branch')).toBe(branch)
  })

  test('keeps a draft on its tenant branch until merge', async ({ payload }) => {
    const { admin, blue } = await setup({ payload })
    const collection = autosaveGlobalSlug
    const menu = await payload.create({
      ...admin,
      collection,
      data: { tenant: blue, title: 'Published', _status: 'published' },
    })
    const options = { ...admin, collection, id: menu.id } as const
    await payload.update({
      ...options,
      branch,
      draft: true,
      data: { title: 'Work in progress', _status: 'draft' },
    })
    expect((await payload.findByID({ ...options, branch, draft: true })).title).toBe(
      'Work in progress',
    )
    expect((await payload.findByID({ ...options, draft: true })).title).toBe('Published')
    expect((await payload.branches.merge({ ...admin, branch })).merged).toHaveLength(1)
    expect((await payload.findByID({ ...options, draft: true })).title).toBe('Work in progress')
    expect((await payload.findByID(options)).title).toBe('Published')
  })

  test('only shows and cancels schedules for the current branch and tenant', async ({
    payload,
  }) => {
    const { other, owner, release } = await setup({ payload })
    const req = await createPayloadRequest({ payload, user: owner.user })
    const otherReq = await createPayloadRequest({ payload, user: other.user })
    const context = {
      cookies: new Map<string, string>(),
      importMap: payload.importMap,
      permissions: await getAccessResults({ req }),
      req,
      user: req.user,
    }
    const otherContext = {
      ...context,
      permissions: await getAccessResults({ req: otherReq }),
      req: otherReq,
      user: otherReq.user,
    }
    const date = new Date(Date.now() + 60000)
    const branchID = release.id
    const stale = await payload.jobs.queue({
      input: { branch, branchID: 'retired', user: { relationTo: usersSlug, value: owner.user.id } },
      overrideAccess: true,
      task: 'scheduleMerge',
      waitUntil: date,
    })
    expect(await scheduleMergeHandler({ ...context, branchID, date })).toHaveProperty('message')
    const upcoming = await getUpcomingBranchMergesHandler({ ...context, branchID })
    expect(upcoming).toHaveLength(1)
    const deleteID = upcoming[0]!.id
    expect(deleteID).not.toBe(stale.id)
    expect(await scheduleMergeHandler({ ...otherContext, deleteID })).toHaveProperty('error')
    expect(await scheduleMergeHandler({ ...context, deleteID })).toHaveProperty('message')
    expect(await getUpcomingBranchMergesHandler({ ...context, branchID })).toHaveLength(0)
  })

  test('rechecks the branch identity and current membership for scheduled merges', async ({
    payload,
  }) => {
    const { admin, blue, owner, release, steel } = await setup({ payload })
    const post = await payload.create({
      ...owner,
      branch,
      collection: relationshipsSlug,
      data: { title: 'Scheduled' },
      depth: 0,
    })
    expect(post.tenant).toBe(blue)
    const run = async ({ branchID }: { branchID: string }) => {
      const job = await payload.jobs.queue({
        input: { branch, branchID, user: { relationTo: usersSlug, value: owner.user.id } },
        overrideAccess: true,
        task: 'scheduleMerge',
        waitUntil: new Date(Date.now() - 60000),
      })
      await payload.jobs.runByID({
        id: job.id,
        overrideAccess: true,
        req: await createPayloadRequest({
          payload,
          req: { headers: new Headers({ cookie: `payload-tenant=${steel}` }) },
          user: admin.user,
        }),
        silent: true,
      })
    }
    const mainCount = async () =>
      (
        await payload.count({
          ...admin,
          collection: relationshipsSlug,
          where: { id: { equals: post.id } },
        })
      ).totalDocs
    await run({ branchID: 'obsolete' })
    expect(await mainCount()).toBe(0)
    await payload.update({
      ...admin,
      collection: usersSlug,
      id: owner.user.id,
      data: { tenants: [] },
    })
    await run({ branchID: String(release.id) })
    expect(await mainCount()).toBe(0)
    await payload.update({
      ...admin,
      collection: usersSlug,
      id: owner.user.id,
      data: { tenants: [{ tenant: blue }] },
    })
    await run({ branchID: String(release.id) })
    expect(await mainCount()).toBe(1)
    const history = { ...owner, collection: 'payload-branch-merges' } as const
    expect((await payload.count(history)).totalDocs).toBe(1)
    expect(
      (
        await payload.count({
          ...history,
          user: { ...owner.user, tenants: [] },
          disableErrors: true,
        })
      ).totalDocs,
    ).toBe(0)
  })

  test('merges a tenant global without updating another tenant', async ({ payload }) => {
    const { blue, owner } = await setup({ payload })
    const {
      docs: [menu],
    } = await payload.find({ ...owner, branch, collection: menuSlug })
    await payload.update({
      ...owner,
      branch,
      collection: menuSlug,
      id: menu!.id,
      data: { title: 'Summer' },
    })
    expect((await payload.branches.merge({ ...owner, branch })).merged).toHaveLength(1)
    const result = await payload.find({ collection: menuSlug, depth: 0, overrideAccess: true })
    expect(result.docs.filter(({ title }) => title === 'Summer').map((doc) => doc.tenant)).toEqual([
      blue,
    ])
  })
})
