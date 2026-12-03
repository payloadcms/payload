import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'

test.suite('Reference confirmation', { config: './config.ts' }, () => {
  test('requires explicit confirmation for trash and permanent deletion', async ({ payload }) => {
    const target = await payload.create({
      overrideAccess: true,
      collection: 'media',
      data: { title: 'Delete test' },
    })
    await payload.create({
      overrideAccess: true,
      collection: 'articles',
      data: { title: 'Using cover', hero: target.id },
    })
    const trash = {
      overrideAccess: true,
      collection: 'media' as const,
      id: target.id,
      data: { deletedAt: new Date().toISOString() },
    }
    const remove = {
      overrideAccess: true,
      collection: 'media' as const,
      id: target.id,
      trash: true,
    }
    const conflict = { data: { code: 'REFERENCE_CONFIRMATION_REQUIRED' }, status: 409 }
    await expect(payload.update(trash)).rejects.toMatchObject(conflict)
    await expect(payload.update({ ...trash, confirmReferences: true })).resolves.toHaveProperty(
      'deletedAt',
    )
    await expect(payload.delete(remove)).rejects.toMatchObject(conflict)
    await expect(
      payload.delete({ ...remove, overrideAccess: false, confirmReferences: true }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(payload.delete({ ...remove, confirmReferences: true })).resolves.toHaveProperty(
      'id',
      target.id,
    )
  })

  test('only confirms the reviewed targets in a bulk operation', async ({ payload }) => {
    const first = await payload.create({
      overrideAccess: true,
      collection: 'media',
      data: { title: 'First cover' },
    })
    const second = await payload.create({
      overrideAccess: true,
      collection: 'media',
      data: { title: 'Second cover' },
    })
    await payload.create({
      overrideAccess: true,
      collection: 'articles',
      data: { title: 'Two covers', hero: first.id, gallery: [{ image: second.id }] },
    })
    const result = await payload.delete({
      overrideAccess: true,
      collection: 'media',
      where: { id: { in: [first.id, second.id] } },
      confirmReferenceIDs: [first.id],
    })
    expect(result.docs.map(({ id }) => id)).toEqual([first.id])
    expect(result.errors).toContainEqual(
      expect.objectContaining({ id: second.id, code: 'REFERENCE_CONFIRMATION_REQUIRED' }),
    )
  })

  test('checks the document read and delete policies before showing the warning', async ({
    payload,
    restClient,
  }) => {
    const {
      docs: [target],
    } = await payload.find({
      collection: 'media',
      where: { title: { equals: 'Field notes cover' } },
    })
    const { access } = payload.collections.media.config
    const { read, delete: originalDelete } = access
    await restClient.login({ slug: 'users', credentials: devUser })
    try {
      access.read = ({ id }) => id === target!.id
      const url = `/media/${target!.id}/reference-confirmation` as const
      expect(await (await restClient.GET(url)).json()).toEqual({ confirmationRequired: true })
      access.delete = () => ({ id: { not_equals: target!.id } })
      expect((await restClient.GET(url)).status).toBe(404)
    } finally {
      access.read = read
      access.delete = originalDelete
    }
  })

  test('warns before a GraphQL delete and accepts explicit confirmation', async ({
    payload,
    restClient,
  }) => {
    const {
      docs: [target],
    } = await payload.find({
      collection: 'media',
      where: { title: { equals: 'Field notes cover' } },
    })
    await restClient.login({ slug: 'users', credentials: devUser })
    const query = `mutation Remove($confirm: Boolean) { deleteMedia(id: ${JSON.stringify(target!.id)}, confirmReferences: $confirm) { id } }`
    const remove = async (confirm: boolean) =>
      (
        await restClient.GRAPHQL_POST({ body: JSON.stringify({ query, variables: { confirm } }) })
      ).json()
    const blocked = await remove(false)
    expect(blocked.errors).toContainEqual(
      expect.objectContaining({
        extensions: expect.objectContaining({
          data: { code: 'REFERENCE_CONFIRMATION_REQUIRED' },
          statusCode: 409,
        }),
      }),
    )
    expect((await remove(true)).data.deleteMedia.id).toEqual(target!.id)
  })

  test('passes reviewed target IDs and single confirmations through the TypeScript REST SDK', async ({
    payload,
    sdk,
  }) => {
    const {
      docs: [target],
    } = await payload.find({
      collection: 'media',
      where: { title: { equals: 'Field notes cover' } },
    })
    const { token } = await sdk.login({ collection: 'users', data: devUser })
    const auth = { headers: { Authorization: `JWT ${token}` } }
    await sdk.update(
      {
        collection: 'media',
        id: target!.id,
        data: { deletedAt: new Date().toISOString() },
        confirmReferences: true,
      },
      auth,
    )
    const deleted = await sdk.delete(
      {
        collection: 'media',
        trash: true,
        where: { id: { equals: target!.id } },
        confirmReferenceIDs: [target!.id],
      },
      auth,
    )
    expect(deleted.docs.map(({ id }) => id)).toEqual([target!.id])
  })

  test('requires confirmation for incomplete coverage and preserves locks after confirmation', async ({
    payload,
  }) => {
    const target = await payload.create({
      collection: 'media',
      data: { title: 'Unused cover' },
      overrideAccess: true,
    })
    await payload.db.deleteMany({
      collection: 'payload-references',
      where: { edgeKey: { contains: 'complete-' } },
    })
    const remove = { collection: 'media' as const, id: target.id, overrideAccess: true }
    await expect(payload.delete(remove)).rejects.toMatchObject({
      data: { code: 'REFERENCE_CONFIRMATION_REQUIRED' },
      status: 409,
    })
    const { docs: users } = await payload.find({
      collection: 'users',
      overrideAccess: true,
      limit: 2,
    })
    await payload.create({
      collection: 'payload-locked-documents',
      data: {
        document: { relationTo: 'media', value: target.id },
        user: { relationTo: 'users', value: users[0]!.id },
      },
      overrideAccess: true,
    })
    await expect(
      payload.delete({ ...remove, confirmReferences: true, overrideLock: false, user: users[1]! }),
    ).rejects.toMatchObject({ status: 423 })
    await payload.reindexReferences({})
    await expect(payload.delete({ ...remove, overrideLock: true })).resolves.toHaveProperty(
      'id',
      target.id,
    )
  })
})
