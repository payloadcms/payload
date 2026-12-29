import { assert, expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'

test.suite('Custom tenant field on branches', { config: './multi-tenant.config.ts' }, () => {
  test('reads shared posts and the site header from main and blocks branch edits', async ({
    payload,
  }) => {
    const { user } = await payload.login({ collection: 'users', data: devUser })
    assert.isOk(user)
    const actor = { overrideAccess: false, user: { ...user, collection: 'users' } as const }
    const [site] = (await payload.find({ ...actor, collection: 'sites' })).docs
    assert.isOk(site)
    const branch = 'preview'
    await payload.create({
      ...actor,
      collection: 'payload-branches',
      data: { name: branch, site: site.id },
    })

    const [post] = (await payload.find({ ...actor, branch, collection: 'shared-posts' })).docs
    assert.isOk(post)
    expect(post).not.toHaveProperty('site')
    const shared = { ...actor, collection: 'shared-posts', id: post.id } as const
    const header = { ...actor, slug: 'site-header' } as const
    const data = { title: 'Updated on main' }
    await payload.update({ ...shared, data })
    await payload.updateGlobal({ ...header, data })
    expect(await payload.findByID({ ...shared, branch })).toMatchObject(data)
    expect(await payload.findGlobal({ ...header, branch })).toMatchObject(data)

    const edit = { branch, data: { title: 'Branch edit' } }
    await expect(payload.update({ ...shared, ...edit })).rejects.toThrow()
    await expect(payload.updateGlobal({ ...header, ...edit })).rejects.toThrow()
  })

  test('uses site on the branch, content, and tenant deletion guard', async ({
    payload,
    restClient,
  }) => {
    const { token, user } = await payload.login({ collection: 'users', data: devUser })
    assert.isOk(user)
    const actor = { overrideAccess: false, user: { ...user, collection: 'users' } as const }
    const site = await payload.create({ ...actor, collection: 'sites', data: { name: 'A' } })
    const other = await payload.create({ ...actor, collection: 'sites', data: { name: 'B' } })
    const branch = 'release'
    const release = await payload.create({
      ...actor,
      collection: 'payload-branches',
      data: { name: branch, site: site.id },
      depth: 0,
    })
    expect(release).toMatchObject({ site: site.id })
    expect(release).not.toHaveProperty('tenant')
    await expect(
      payload.update({
        collection: 'payload-branches',
        id: release.id,
        data: { site: other.id },
        overrideAccess: true,
      }),
    ).rejects.toThrow()
    await expect(
      payload.delete({ collection: 'sites', id: site.id, overrideAccess: true }),
    ).rejects.toThrow()
    const post = await payload.create({
      ...actor,
      collection: 'posts',
      branch,
      data: { title: 'New', site: site.id },
      depth: 0,
    })
    expect(post).toMatchObject({ site: site.id })
    expect((await payload.branches.merge({ ...actor, branch })).merged).toHaveLength(1)
    expect(
      await payload.findByID({ ...actor, collection: 'posts', id: post.id, depth: 0 }),
    ).toMatchObject({ site: site.id })
    const req = { headers: new Headers({ cookie: `payload-tenant=${other.id}` }) }
    expect((await payload.count({ ...actor, collection: 'payload-branches', req })).totalDocs).toBe(
      0,
    )
    const response = await restClient.POST('/payload-branches', {
      auth: false,
      query: { depth: 0 },
      body: JSON.stringify({ name: 'cookie' }),
      headers: { Authorization: `JWT ${token}`, cookie: `payload-tenant=${other.id}` },
    })
    expect(response.status).toBe(201)
    expect((await response.json()).doc).toMatchObject({ site: other.id })
  })
})
