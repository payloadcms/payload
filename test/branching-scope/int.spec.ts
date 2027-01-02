import { branchesCollectionSlug } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'

test.suite('Branch scopes supplied by a plugin', { config: './config.ts' }, () => {
  test('limits inherited content, versions, changes and merges to one site', async ({
    payload,
  }) => {
    const a = await payload.create({
      overrideAccess: true,
      collection: 'sites',
      data: { name: 'A' },
    })
    const b = await payload.create({
      overrideAccess: true,
      collection: 'sites',
      data: { name: 'B' },
    })
    const user = await payload.create({
      overrideAccess: true,
      collection: 'users',
      data: { email: 'member@example.com', password: 'test', sites: [a.id, b.id] },
      depth: 0,
    })
    const actor = { overrideAccess: false, user: { ...user, collection: 'users' } as const }
    const branch = 'release'
    const release = await payload.create({
      ...actor,
      collection: branchesCollectionSlug,
      data: { name: branch, site: a.id },
      depth: 0,
    })
    expect(release).toMatchObject({ site: a.id })
    expect(release).not.toHaveProperty('tenant')
    const outsider = { ...actor, user: { ...actor.user, sites: [b.id] } }
    expect(
      (await payload.count({ ...outsider, collection: branchesCollectionSlug })).totalDocs,
    ).toBe(0)
    const wrongSelection = { headers: new Headers({ 'x-site': String(b.id) }) }
    await expect(
      payload.find({ ...actor, branch, collection: 'posts', req: wrongSelection }),
    ).rejects.toThrow()
    for (const site of [a.id, b.id]) {
      await payload.create({ ...actor, collection: 'posts', data: { title: 'Main', site } })
    }
    const options = { ...actor, branch, collection: 'posts', depth: 0 } as const
    expect((await payload.find(options)).docs.map((doc) => doc.site)).toEqual([a.id])
    expect((await payload.findVersions(options)).docs.map((doc) => doc.version.site)).toEqual([
      a.id,
    ])
    await expect(
      payload.create({ ...options, data: { title: 'Other', site: b.id } }),
    ).rejects.toThrow()
    const post = await payload.create({ ...options, data: { title: 'New' } })
    expect(post.site).toBe(a.id)
    await expect(payload.branches.discard({ ...outsider, branch })).rejects.toThrow()
    expect((await payload.branches.merge({ ...actor, branch })).merged).toHaveLength(1)
    expect(
      await payload.findByID({ ...actor, collection: 'posts', id: post.id, depth: 0 }),
    ).toMatchObject({ site: a.id, title: 'New' })
  })

  test('can explicitly allow shared writes to main', async ({ payload }) => {
    const site = await payload.create({
      overrideAccess: true,
      collection: 'sites',
      data: { name: 'A' },
    })
    const branch = 'release'
    await payload.create({
      overrideAccess: true,
      collection: branchesCollectionSlug,
      data: { name: branch, site: site.id },
    })
    const user = await payload.create({
      collection: 'users',
      data: { email: 'publisher@example.com', password: 'test', sites: [site.id] },
      overrideAccess: true,
    })
    const doc = await payload.create({
      overrideAccess: false,
      user: { ...user, collection: 'users' },
      branch,
      collection: 'shared-posts',
      data: { title: 'Live' },
    })
    expect(
      await payload.findByID({ overrideAccess: true, collection: 'shared-posts', id: doc.id }),
    ).toMatchObject({ title: 'Live' })
  })
})
