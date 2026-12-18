import { Locked } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import {
  articlesSlug,
  contentSlug,
  folderFieldName,
  foldersSlug,
  hierarchyTestCases,
  localizedPagesSlug,
  pagesSlug,
  usersSlug,
} from './shared.js'

test.suite('Hierarchy cascade deletion', { config: './config.ts' }, () => {
  for (const bulk of [false, true]) {
    test(`does not compute ancestor paths for a ${bulk ? 'bulk' : 'single'} delete response`, async ({
      payload,
    }) => {
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'Private' } })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Leaf' },
      })
      const options = {
        collection: pagesSlug,
        context: { computeHierarchyPaths: true, denyPageReads: true },
        depth: 0,
        overrideAccess: false,
      } as const
      const hooks = payload.collections[pagesSlug].config.hooks
      const afterDelete = hooks.afterDelete
      let unrelatedPath: unknown
      hooks.afterDelete = [
        ...afterDelete,
        async ({ req }) => {
          const unrelated = await payload.findByID({
            id: parent.id,
            collection: pagesSlug,
            overrideAccess: true,
            req,
          })
          unrelatedPath = unrelated._h_titlePath
        },
      ]
      try {
        const deleted = bulk
          ? (await payload.delete({ ...options, where: { id: { equals: child.id } } })).docs[0]
          : await payload.delete({ ...options, id: child.id })
        expect(deleted).toMatchObject({ id: child.id })
        expect(deleted).not.toHaveProperty('_h_titlePath')
        expect(deleted).not.toHaveProperty('_h_slugPath')
        expect(unrelatedPath).toBe('Private')
      } finally {
        hooks.afterDelete = afterDelete
      }
    })
  }

  for (const assigned of [false, true]) {
    test(`trashes a live draft moved off a trashed stored ${assigned ? 'assignment' : 'parent'} link`, async ({
      payload,
    }) => {
      const collection = assigned ? foldersSlug : pagesSlug
      const childCollection = assigned ? localizedPagesSlug : pagesSlug
      const field = assigned ? folderFieldName : 'parent'
      const root = await payload.create({ collection, data: { title: 'Root' } })
      const other = await payload.create({ collection, data: { title: 'Other' } })
      const child = await payload.create({
        collection: childCollection,
        data: { _status: 'published', [field]: root.id, title: 'Child' },
      })
      await payload.update({
        id: child.id,
        collection: childCollection,
        data: { [field]: other.id, title: 'Moved' },
        draft: true,
      })
      await payload.db.updateOne({
        id: child.id,
        collection: childCollection,
        data: { deletedAt: '2025-01-01T00:00:00.000Z' },
      })
      const deletedAt = new Date().toISOString()
      await payload.update({ id: root.id, collection, data: { deletedAt } })
      for (const draft of [false, true]) {
        const result = await payload.findByID({
          id: child.id,
          collection: childCollection,
          depth: 0,
          draft,
          trash: true,
        })
        expect(result).toMatchObject({ deletedAt, title: 'Moved' })
      }
    })
  }

  test('checks the root lock before deleting assigned documents', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      overrideAccess: true,
      data: { email: 'editor@example.com', password: 'test1234' },
    })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    const content = await payload.create({
      collection: contentSlug,
      data: { [folderFieldName]: root.id, title: 'Keep' },
    })
    await payload.create({
      collection: 'payload-locked-documents',
      overrideAccess: true,
      data: {
        document: { relationTo: foldersSlug, value: root.id },
        user: { relationTo: usersSlug, value: user.id },
      },
    })
    const hooks = payload.collections[contentSlug].config.hooks
    const beforeDelete = hooks.beforeDelete
    const attempted: (number | string)[] = []
    hooks.beforeDelete = [
      ...beforeDelete,
      ({ id }) => {
        attempted.push(id)
      },
    ]
    try {
      await expect(
        payload.delete({ id: root.id, collection: foldersSlug, overrideLock: false }),
      ).rejects.toBeInstanceOf(Locked)
      expect(attempted).toEqual([])
      expect(await payload.findByID({ collection: contentSlug, id: content.id })).toBeTruthy()
    } finally {
      hooks.beforeDelete = beforeDelete
    }
  })

  test('does not delete assignments when a field hook cancels trash', async ({ payload }) => {
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    const content = await payload.create({
      collection: contentSlug,
      data: { [folderFieldName]: root.id, title: 'Keep' },
    })
    const field = payload.collections[foldersSlug].config.flattenedFields.find(
      ({ name }) => name === 'deletedAt',
    )
    if (field?.type !== 'date') {
      throw new Error('Expected a trash date field')
    }
    const hooks = field.hooks
    field.hooks = { ...hooks, beforeChange: [() => null] }
    try {
      const result = await payload.update({
        id: root.id,
        collection: foldersSlug,
        data: { deletedAt: new Date().toISOString() },
      })
      expect(result.deletedAt).toBeFalsy()
      expect(await payload.findByID({ collection: contentSlug, id: content.id })).toBeTruthy()
    } finally {
      field.hooks = hooks
    }
  })

  test('retries an explicitly selected child after a canceled nested trash', async ({
    payload,
  }) => {
    const root = await payload.create({ collection: pagesSlug, data: { title: 'A' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: root.id, title: 'B' },
    })
    const hooks = payload.collections[pagesSlug].config.hooks
    const original = hooks.beforeChange
    let attempts = 0
    hooks.beforeChange = [
      ({ data, originalDoc }) => {
        if (originalDoc?.id === child.id && ++attempts === 1) {
          data.deletedAt = null
        }
        return data
      },
      ...original,
    ]
    try {
      const result = await payload.update({
        collection: pagesSlug,
        data: { deletedAt: new Date().toISOString() },
        sort: 'title',
        where: { id: { in: [root.id, child.id] } },
      })
      expect(result.errors).toEqual([])
      expect(attempts).toBe(2)
      expect(result.docs.find(({ id }) => id === child.id)?.deletedAt).toBeTruthy()
    } finally {
      hooks.beforeChange = original
    }
  })

  for (const bulk of [false, true]) {
    test(`should trash live descendants when the ${bulk ? 'bulk' : 'single'} root has a trashed draft`, async ({
      payload,
    }) => {
      const parent = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Parent' },
      })
      const child = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: parent.id, title: 'Child' },
      })
      await payload.update({
        collection: pagesSlug,
        id: parent.id,
        data: { deletedAt: '2025-01-01T00:00:00.000Z' },
        draft: true,
      })
      expect(
        (await payload.db.findOne({ collection: pagesSlug, where: { id: { equals: parent.id } } }))
          ?.deletedAt,
      ).toBeFalsy()
      const deletedAt = new Date().toISOString()
      const options = { collection: pagesSlug, data: { deletedAt }, trash: true } as const
      await (bulk
        ? payload.update({ ...options, where: { id: { equals: parent.id } } })
        : payload.update({ ...options, id: parent.id }))

      expect(
        (await payload.db.findOne({ collection: pagesSlug, where: { id: { equals: child.id } } }))
          ?.deletedAt,
      ).toBe(deletedAt)
    })
  }

  for (const assigned of [false, true]) {
    for (const action of ['delete', 'trash'] as const) {
      for (const bulk of [false, true]) {
        for (const overrideLock of [false, true, undefined]) {
          test(`should honor overrideLock=${overrideLock} for ${bulk ? 'bulk' : 'single'} ${action} of locked ${assigned ? 'assignments' : 'descendants'}`, async ({
            payload,
          }) => {
            const lockOwner = await payload.create({
              collection: usersSlug,
              data: { email: 'editor@example.com', password: 'test1234' },
              overrideAccess: true,
            })
            const root = await payload.create({
              collection: foldersSlug,
              data: { title: 'Root' },
            })
            const branch = await payload.create({
              collection: foldersSlug,
              data: { [folderFieldName]: root.id, title: 'Branch' },
            })
            const collection = assigned ? localizedPagesSlug : foldersSlug
            const child = await payload.create({
              collection,
              data: { [folderFieldName]: branch.id, title: 'Locked document' },
            })
            await payload.create({
              collection: 'payload-locked-documents',
              overrideAccess: true,
              data: {
                document: { relationTo: collection, value: child.id },
                user: { relationTo: usersSlug, value: lockOwner.id },
              },
            })
            const execute = async () => {
              const options = {
                collection: foldersSlug,
                overrideAccess: true,
                overrideLock,
              } as const
              const where = { id: { equals: root.id } }
              if (action === 'trash') {
                const data = { deletedAt: new Date().toISOString() }
                return bulk
                  ? payload.update({ ...options, data, where })
                  : payload.update({ ...options, id: root.id, data })
              }
              return bulk
                ? payload.delete({ ...options, where })
                : payload.delete({ ...options, id: root.id })
            }

            if (overrideLock === false && (!bulk || !payload.db.bulkOperationsSingleTransaction)) {
              await expect(execute()).rejects.toBeInstanceOf(Locked)
            } else {
              const result = await execute()
              if (bulk) {
                expect(result).toMatchObject({
                  errors:
                    overrideLock === false
                      ? [{ id: root.id, message: expect.stringContaining('currently locked') }]
                      : [],
                })
              }
            }
            const remaining = await payload.find({
              collection,
              overrideAccess: true,
              trash: true,
              where: { id: { equals: child.id } },
            })
            expect(remaining.docs).toHaveLength(
              action === 'delete' && overrideLock !== false ? 0 : 1,
            )
            expect(Boolean(remaining.docs[0]?.deletedAt)).toBe(
              action === 'trash' && overrideLock !== false,
            )
          })
        }
      }
    }
  }

  test('should include the collection in an already-trashed auth child returned by bulk update', async ({
    payload,
  }) => {
    const parent = await payload.create({
      collection: usersSlug,
      data: { email: 'parent@example.com', password: 'test1234' },
      overrideAccess: true,
    })
    const child = await payload.create({
      collection: usersSlug,
      data: { email: 'child@example.com', parent: parent.id, password: 'test1234' },
      overrideAccess: true,
    })
    const result = await payload.update({
      collection: usersSlug,
      data: { deletedAt: new Date().toISOString() },
      overrideAccess: true,
      sort: 'id',
      where: { id: { in: [parent.id, child.id] } },
    })
    expect(result.errors).toEqual([])
    expect(result.docs).toHaveLength(2)
    expect(result.docs.find(({ id }) => id === child.id)?.collection).toBe(usersSlug)
  })
  for (const { collection, parentField } of hierarchyTestCases) {
    test(`should cascade only hierarchy descendants for ${collection}`, async ({ payload }) => {
      const root = await payload.create({ collection, data: { title: 'Root' } })
      const parent = await payload.create({
        collection,
        data: { [parentField]: root.id, title: 'Parent' },
      })
      const child = await payload.create({
        collection,
        data: { [parentField]: parent.id, title: 'Child' },
      })
      const grandchild = await payload.create({
        collection,
        data: { [parentField]: child.id, title: 'Grandchild' },
      })
      const sibling = await payload.create({
        collection,
        data: { [parentField]: root.id, title: 'Sibling' },
      })
      await payload.delete({
        id: parent.id,
        collection,
      })

      for (const id of [parent.id, child.id, grandchild.id]) {
        await expect(payload.findByID({ id, collection })).rejects.toThrow()
      }
      expect((await payload.findByID({ id: root.id, collection })).id).toBe(root.id)
      expect((await payload.findByID({ id: sibling.id, collection, depth: 0 }))[parentField]).toBe(
        root.id,
      )
    })
  }

  test('should soft-trash descendants when cascading a trash transition', async ({ payload }) => {
    const parent = await payload.create({ collection: articlesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: articlesSlug,
      data: { ancestor: parent.id, title: 'Child' },
    })
    const grandchild = await payload.create({
      collection: articlesSlug,
      data: { ancestor: child.id, title: 'Grandchild' },
    })

    await payload.update({
      id: parent.id,
      collection: articlesSlug,
      data: { deletedAt: new Date().toISOString() },
    })

    for (const id of [parent.id, child.id, grandchild.id]) {
      await expect(payload.findByID({ id, collection: articlesSlug })).rejects.toThrow()
      expect(
        (await payload.findByID({ id, collection: articlesSlug, trash: true })).deletedAt,
      ).toBeTruthy()
    }
  })

  test('should trash a child with the same draft behavior as a direct update', async ({
    payload,
  }) => {
    const parent = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', title: 'Parent' },
    })
    const child = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', parent: parent.id, title: 'Published child' },
    })
    const standalone = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', title: 'Published child' },
    })
    for (const id of [child.id, standalone.id]) {
      await payload.update({
        id,
        collection: pagesSlug,
        data: { title: 'Pending child' },
        draft: true,
      })
    }

    const deletedAt = new Date().toISOString()
    await payload.update({ id: parent.id, collection: pagesSlug, data: { deletedAt } })
    await payload.update({ id: standalone.id, collection: pagesSlug, data: { deletedAt } })

    const storedChild = await payload.findByID({
      id: child.id,
      collection: pagesSlug,
      draft: false,
      trash: true,
    })
    expect(storedChild).toMatchObject({ _status: 'draft', title: 'Pending child' })

    for (const draft of [false, true]) {
      const childAfterTrash = await payload.findByID({
        id: child.id,
        collection: pagesSlug,
        draft,
        trash: true,
      })
      const standaloneAfterTrash = await payload.findByID({
        id: standalone.id,
        collection: pagesSlug,
        draft,
        trash: true,
      })
      expect(childAfterTrash).toMatchObject({
        _status: standaloneAfterTrash._status,
        deletedAt: standaloneAfterTrash.deletedAt,
        title: standaloneAfterTrash.title,
      })
    }
  })

  test('should traverse a live child whose latest draft is already marked trashed', async ({
    payload,
  }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', parent: parent.id, title: 'Child' },
    })
    const grandchild = await payload.create({
      collection: pagesSlug,
      data: { parent: child.id, title: 'Grandchild' },
    })
    await payload.update({
      id: child.id,
      collection: pagesSlug,
      data: { deletedAt: '2025-01-01T00:00:00.000Z' },
      draft: true,
    })
    expect(
      (await payload.db.findOne({ collection: pagesSlug, where: { id: { equals: child.id } } }))
        ?.deletedAt,
    ).toBeFalsy()
    const deletedAt = new Date().toISOString()
    const trashEvents: (number | string)[] = []
    await payload.update({
      id: parent.id,
      collection: pagesSlug,
      context: { trashEvents },
      data: { deletedAt },
    })
    expect(trashEvents).toEqual([parent.id, child.id, grandchild.id])
    for (const id of [parent.id, child.id, grandchild.id]) {
      expect((await payload.findByID({ id, collection: pagesSlug, trash: true })).deletedAt).toBe(
        deletedAt,
      )
    }
  })

  test('should stop a trash cascade when a child hook cancels its trash update', async ({
    payload,
  }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Child' },
    })
    const grandchild = await payload.create({
      collection: pagesSlug,
      data: { parent: child.id, title: 'Grandchild' },
    })
    const hooks = payload.collections[pagesSlug].config.hooks
    const beforeChange = hooks.beforeChange
    hooks.beforeChange = [
      ({ data, originalDoc }) => {
        if (originalDoc?.id === child.id) {
          data.deletedAt = null
        }
        return data
      },
      ...beforeChange,
    ]
    try {
      await payload.update({
        id: parent.id,
        collection: pagesSlug,
        data: { deletedAt: new Date().toISOString() },
      })
      expect(
        (await payload.findByID({ id: parent.id, collection: pagesSlug, trash: true })).deletedAt,
      ).toBeTruthy()
      for (const id of [child.id, grandchild.id]) {
        expect((await payload.findByID({ id, collection: pagesSlug })).deletedAt).toBeFalsy()
      }
    } finally {
      hooks.beforeChange = beforeChange
    }
  })

  test('should save fields changed by beforeChange when trashing a child', async ({ payload }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Child' },
    })
    await payload.update({
      id: parent.id,
      collection: pagesSlug,
      context: { setTitleOnTrash: true },
      data: { deletedAt: new Date().toISOString() },
    })
    const stored = await payload.db.findOne({
      collection: pagesSlug,
      where: { id: { equals: child.id } },
    })
    expect(stored?.title).toBe('Title from beforeChange')
  })

  test('should redact fields in the result when a bulk trash includes a descendant', async ({
    payload,
  }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Private child' },
    })

    const result = await payload.update({
      collection: pagesSlug,
      context: { denyPageReads: true, denyTitleRead: true },
      data: { deletedAt: new Date().toISOString() },
      overrideAccess: false,
      sort: 'id',
      where: { id: { in: [parent.id, child.id] } },
    })

    expect(result.errors).toEqual([])
    expect(result.docs).toHaveLength(2)
    for (const doc of result.docs) {
      expect(doc.title).toBeUndefined()
    }
  })

  test('should retain localized publication status when trashing a branch', async ({ payload }) => {
    const parent = await payload.create({
      collection: localizedPagesSlug,
      data: { _status: 'published', title: 'Parent' },
    })
    const child = await payload.create({
      collection: localizedPagesSlug,
      data: { _status: 'published', parent: parent.id, title: 'Published English' },
    })
    await payload.update({
      id: child.id,
      collection: localizedPagesSlug,
      data: { _status: 'published', title: 'Published Spanish' },
      locale: 'es',
      publishAllLocales: true,
    })
    await payload.update({
      id: child.id,
      collection: localizedPagesSlug,
      data: { title: 'Pending Spanish' },
      draft: true,
      locale: 'es',
    })
    const latestBefore = await payload.db.findVersions({
      collection: localizedPagesSlug,
      locale: 'all',
      pagination: false,
      where: { parent: { equals: child.id } },
    })

    const deletedAt = new Date().toISOString()
    await payload.update({
      id: parent.id,
      collection: localizedPagesSlug,
      data: { deletedAt },
    })

    const published = await payload.db.findOne({
      collection: localizedPagesSlug,
      locale: 'all',
      where: { id: { equals: child.id } },
    })
    const latestAfter = await payload.db.findVersions({
      collection: localizedPagesSlug,
      locale: 'all',
      pagination: false,
      where: { parent: { equals: child.id } },
    })
    expect(published).toMatchObject({
      _status: { en: 'published', es: 'published' },
      deletedAt,
      title: { en: 'Published English', es: 'Published Spanish' },
    })
    expect(latestAfter.docs).toHaveLength(latestBefore.docs.length + 1)
    expect(latestAfter.docs.filter(({ latest }) => latest)).toHaveLength(1)
    expect(latestAfter.docs.find(({ latest }) => latest)?.version).toMatchObject({
      _status: { en: 'published', es: 'draft' },
      deletedAt,
      title: { en: 'Published English', es: 'Pending Spanish' },
    })
  })

  test('should not trash live descendants when only a draft parent is marked deleted', async ({
    payload,
  }) => {
    const parent = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', title: 'Parent' },
    })
    const child = await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', parent: parent.id, title: 'Child' },
    })

    await payload.update({
      id: parent.id,
      collection: pagesSlug,
      data: { deletedAt: new Date().toISOString() },
      draft: true,
    })

    expect((await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })).parent).toBe(
      parent.id,
    )
  })

  for (const bulkOperationsSingleTransaction of [false, true]) {
    test(`should trash overlapping bulk selections once with per-document transactions ${bulkOperationsSingleTransaction}`, async ({
      payload,
    }) => {
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Child' },
      })
      const trashEvents: (number | string)[] = []
      const original = payload.db.bulkOperationsSingleTransaction

      try {
        payload.db.bulkOperationsSingleTransaction = bulkOperationsSingleTransaction
        const result = await payload.update({
          collection: pagesSlug,
          context: { trashEvents },
          data: { deletedAt: new Date().toISOString() },
          sort: 'id',
          where: { id: { in: [parent.id, child.id] } },
        })
        expect(result.errors).toEqual([])
        expect(result.docs).toHaveLength(2)
        expect(trashEvents).toHaveLength(2)
        expect(new Set(trashEvents)).toEqual(new Set([child.id, parent.id]))
      } finally {
        payload.db.bulkOperationsSingleTransaction = original
      }

      for (const id of [parent.id, child.id]) {
        await expect(payload.findByID({ id, collection: pagesSlug })).rejects.toThrow()
      }
    })
  }

  for (const overrideAccess of [false, true]) {
    test(`should carry overrideAccess ${overrideAccess} to descendant deletes`, async ({
      payload,
    }) => {
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Protected child' },
      })

      const deletion = await Promise.allSettled([
        payload.delete({
          id: parent.id,
          collection: pagesSlug,
          context: { denyDeleteID: child.id },
          overrideAccess,
        }),
      ])
      const remaining = await payload.find({
        collection: pagesSlug,
        where: { id: { in: [parent.id, child.id] } },
      })

      expect(deletion[0].status).toBe(overrideAccess ? 'fulfilled' : 'rejected')
      expect(remaining.docs.map(({ id }) => id).sort()).toEqual(
        overrideAccess ? [] : [parent.id, child.id].sort(),
      )
    })

    test(`should carry overrideAccess ${overrideAccess} to descendant trash updates`, async ({
      payload,
    }) => {
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Protected child' },
      })

      const grandchild = await payload.create({
        collection: pagesSlug,
        data: { parent: child.id, title: 'Grandchild' },
      })
      const trashEvents: (number | string)[] = []
      const update = await Promise.allSettled([
        payload.update({
          id: parent.id,
          collection: pagesSlug,
          context: { denyUpdateID: child.id, trashEvents },
          data: { deletedAt: new Date().toISOString() },
          overrideAccess,
        }),
      ])
      const parentAfter = await payload.findByID({
        id: parent.id,
        collection: pagesSlug,
        trash: true,
      })
      const childAfter = await payload.findByID({
        id: child.id,
        collection: pagesSlug,
        trash: true,
      })

      expect(trashEvents).toEqual(
        overrideAccess ? [parent.id, child.id, grandchild.id] : [parent.id],
      )
      expect(update[0].status).toBe(overrideAccess ? 'fulfilled' : 'rejected')
      expect(Boolean(parentAfter.deletedAt)).toBe(overrideAccess)
      expect(Boolean(childAfter.deletedAt)).toBe(overrideAccess)
    })
  }

  test.options(
    `should roll back earlier child cascade changes when a later hook rejects`,
    {
      db: (adapter) => databaseAdapterSupportsTransactions({ adapter }),
    },
    async ({ payload }) => {
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
      const first = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'First' },
      })
      const second = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Second' },
      })
      const trace = { ids: [] as (number | string)[], targetIDs: [first.id, second.id] }

      await expect(
        payload.delete({
          id: parent.id,
          collection: pagesSlug,
          context: {
            deleteTrace: trace,
          },
          overrideAccess: false,
        }),
      ).rejects.toThrow(/second child/)

      expect(trace.ids).toHaveLength(2)
      expect((await payload.findByID({ id: parent.id, collection: pagesSlug })).id).toBe(parent.id)
      for (const id of [first.id, second.id]) {
        expect((await payload.findByID({ id, collection: pagesSlug, depth: 0 })).parent).toBe(
          parent.id,
        )
      }
    },
  )

  for (const action of ['delete', 'trash'] as const) {
    test(`should roll back ${action} for a legacy published/draft union cycle`, async ({
      payload,
    }) => {
      const first = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'First' },
      })
      const second = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Second' },
      })

      await payload.update({
        id: first.id,
        collection: pagesSlug,
        data: { parent: second.id, title: 'First draft' },
        draft: true,
      })
      await payload.update({
        id: second.id,
        collection: pagesSlug,
        data: { parent: null, title: 'Second draft' },
        draft: true,
      })
      await payload.db.updateOne({
        id: second.id,
        collection: pagesSlug,
        data: { parent: first.id },
      })

      const operation =
        action === 'delete'
          ? payload.delete({ id: first.id, collection: pagesSlug })
          : payload.update({
              id: first.id,
              collection: pagesSlug,
              data: { deletedAt: new Date().toISOString() },
            })
      await expect(operation).rejects.toThrow()

      const publishedFirst = await payload.findByID({
        id: first.id,
        collection: pagesSlug,
        depth: 0,
      })
      const publishedSecond = await payload.findByID({
        id: second.id,
        collection: pagesSlug,
        depth: 0,
      })
      const draftFirst = await payload.findByID({
        id: first.id,
        collection: pagesSlug,
        depth: 0,
        draft: true,
      })
      const draftSecond = await payload.findByID({
        id: second.id,
        collection: pagesSlug,
        depth: 0,
        draft: true,
      })

      expect(publishedFirst.parent ?? null).toBeNull()
      expect(publishedSecond.parent).toBe(first.id)
      expect(draftFirst).toMatchObject({ parent: second.id, title: 'First draft' })
      expect(draftSecond).toMatchObject({ parent: null, title: 'Second draft' })
    })
  }

  for (const action of ['delete', 'trash'] as const) {
    test(`should ${action} descendants in both stored and pending draft branches once`, async ({
      payload,
    }) => {
      const root = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Root' },
      })
      const survivingRoot = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Surviving root' },
      })
      const storedChild = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: root.id, title: 'Stored child' },
      })
      const draftChild = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: survivingRoot.id, title: 'Draft child' },
      })
      const sharedChild = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: root.id, title: 'Shared child' },
      })
      await payload.update({
        id: draftChild.id,
        collection: pagesSlug,
        data: { parent: root.id },
        draft: true,
      })
      await payload.update({
        id: sharedChild.id,
        collection: pagesSlug,
        data: { parent: storedChild.id },
        draft: true,
      })
      const events: (number | string)[] = []

      const context = { deleteEvents: events, trashEvents: events }
      if (action === 'delete') {
        await payload.delete({ id: root.id, collection: pagesSlug, context })
      } else {
        await payload.update({
          id: root.id,
          collection: pagesSlug,
          context,
          data: { deletedAt: new Date().toISOString() },
        })
      }

      expect(events).toHaveLength(4)
      expect(new Set(events)).toEqual(
        new Set([draftChild.id, root.id, sharedChild.id, storedChild.id]),
      )
      for (const id of [root.id, storedChild.id, draftChild.id, sharedChild.id]) {
        await expect(payload.findByID({ id, collection: pagesSlug })).rejects.toThrow()
      }
      const remaining = await payload.find({
        collection: pagesSlug,
        pagination: false,
        trash: true,
        where: { id: { in: [root.id, storedChild.id, draftChild.id, sharedChild.id] } },
      })
      expect(remaining.docs).toHaveLength(action === 'trash' ? 4 : 0)
      expect((await payload.findByID({ id: survivingRoot.id, collection: pagesSlug })).id).toBe(
        survivingRoot.id,
      )
    })
  }

  test('should traverse an already trashed child during cascade without changing its trash timestamp', async ({
    payload,
  }) => {
    const parent = await payload.create({ collection: articlesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: articlesSlug,
      data: { ancestor: parent.id, title: 'Legacy trashed child' },
    })
    const grandchild = await payload.create({
      collection: articlesSlug,
      data: { ancestor: child.id, title: 'Live grandchild' },
    })
    const deletedAt = '2025-01-01T00:00:00.000Z'

    await payload.db.updateOne({
      id: child.id,
      collection: articlesSlug,
      data: { deletedAt },
    })
    const hooks = payload.collections[articlesSlug].config.hooks
    const afterRead = hooks.afterRead
    hooks.afterRead = [
      ...afterRead,
      ({ doc }) => {
        if (doc.id === child.id) {
          delete doc.deletedAt
        }
        return doc
      },
    ]
    try {
      await payload.update({
        id: parent.id,
        collection: articlesSlug,
        data: { deletedAt: new Date().toISOString() },
      })
    } finally {
      hooks.afterRead = afterRead
    }

    const trashedChild = await payload.findByID({
      id: child.id,
      collection: articlesSlug,
      depth: 0,
      trash: true,
    })
    const trashedGrandchild = await payload.findByID({
      id: grandchild.id,
      collection: articlesSlug,
      depth: 0,
      trash: true,
    })

    expect(trashedChild.deletedAt).toBe(deletedAt)
    expect(trashedGrandchild.deletedAt).toBeTruthy()
    await expect(
      payload.findByID({ id: grandchild.id, collection: articlesSlug }),
    ).rejects.toThrow()
  })

  test.options(
    'should roll back earlier cascades when a later bulk root has a denied descendant',
    {
      db: (adapter) => databaseAdapterSupportsTransactions({ adapter }),
    },
    async ({ payload }) => {
      const roots = [
        await payload.create({ collection: pagesSlug, data: { title: 'First root' } }),
        await payload.create({ collection: pagesSlug, data: { title: 'Second root' } }),
      ]
      for (const [index, root] of roots.entries()) {
        await payload.db.updateOne({
          id: root.id,
          collection: pagesSlug,
          data: { createdAt: `2025-01-0${index + 1}T00:00:00.000Z` },
        })
      }
      const where = { id: { in: roots.map(({ id }) => id) } }
      const { docs: orderedRoots } = await payload.db.find({ collection: pagesSlug, where })
      const firstChild = await payload.create({
        collection: pagesSlug,
        data: { parent: orderedRoots[0].id, title: 'Allowed child' },
      })
      const deniedChild = await payload.create({
        collection: pagesSlug,
        data: { parent: orderedRoots[1].id, title: 'Denied child' },
      })
      const trace = { ids: [] as (number | string)[], targetIDs: [firstChild.id] }
      const originalBulkOperationsSingleTransaction = payload.db.bulkOperationsSingleTransaction

      try {
        payload.db.bulkOperationsSingleTransaction = false

        await expect(
          payload.delete({
            collection: pagesSlug,
            context: {
              deleteTrace: trace,
              denyDeleteID: deniedChild.id,
            },
            overrideAccess: false,
            where,
          }),
        ).rejects.toThrow()
      } finally {
        payload.db.bulkOperationsSingleTransaction = originalBulkOperationsSingleTransaction
      }

      expect(trace.ids).toEqual([firstChild.id])
      for (const { id } of roots) {
        expect((await payload.findByID({ id, collection: pagesSlug })).id).toBe(id)
      }
      for (const [child, parent] of [
        [firstChild, orderedRoots[0]],
        [deniedChild, orderedRoots[1]],
      ]) {
        expect(
          (await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })).parent,
        ).toBe(parent.id)
      }
    },
  )

  test.options(
    'should retain committed cascades and retry a selected child after a later root rolls back',
    { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
    async ({ payload }) => {
      const selected = await Promise.all(
        ['Committed root', 'Rejected root', 'Committed child', 'Retried child'].map((title) =>
          payload.create({ collection: pagesSlug, data: { title } }),
        ),
      )
      const where = { id: { in: selected.map(({ id }) => id) } }
      const [committedRoot, failedRoot, committedChild, selectedChild] = selected
      await payload.update({
        id: selectedChild.id,
        collection: pagesSlug,
        data: { parent: failedRoot.id },
      })
      await payload.update({
        id: committedChild.id,
        collection: pagesSlug,
        data: { parent: committedRoot.id },
      })
      // Set the stored ordering after relationship updates, which load the latest draft.
      for (const [index, { id }] of selected.entries()) {
        await payload.db.updateOne({
          id,
          collection: pagesSlug,
          data: { createdAt: `2025-01-0${4 - index}T00:00:00.000Z` },
        })
      }
      const hooks = payload.collections[pagesSlug].config.hooks
      const beforeDelete = hooks.beforeDelete
      const originalTransactionMode = payload.db.bulkOperationsSingleTransaction
      const deleteEvents: (number | string)[] = []

      hooks.beforeDelete = [
        ...beforeDelete,
        ({ id }) => {
          if (id === failedRoot.id) {
            throw new Error('Reject root after cascading')
          }
        },
      ]
      payload.db.bulkOperationsSingleTransaction = true

      try {
        const result = await payload.delete({
          collection: pagesSlug,
          context: { deleteEvents },
          where,
        })
        expect(result.errors).toEqual([
          expect.objectContaining({ id: failedRoot.id, message: 'Reject root after cascading' }),
        ])
        expect(result.docs.map(({ id }) => id)).toEqual([
          committedRoot.id,
          committedChild.id,
          selectedChild.id,
        ])
        expect(deleteEvents).toEqual([
          committedRoot.id,
          committedChild.id,
          failedRoot.id,
          selectedChild.id,
          selectedChild.id,
        ])
        const remaining = await payload.find({
          collection: pagesSlug,
          trash: true,
          where,
        })
        expect(remaining.docs.map(({ id }) => id)).toEqual([failedRoot.id])
      } finally {
        hooks.beforeDelete = beforeDelete
        payload.db.bulkOperationsSingleTransaction = originalTransactionMode
      }
    },
  )

  test('should cascade overlapping bulk selections without deleting their surviving ancestor', async ({
    payload,
  }) => {
    const root = await payload.create({ collection: pagesSlug, data: { title: 'Surviving root' } })
    const parent = await payload.create({
      collection: pagesSlug,
      data: { parent: root.id, title: 'Selected parent' },
    })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Selected child' },
    })
    const grandchild = await payload.create({
      collection: pagesSlug,
      data: { parent: child.id, title: 'Grandchild' },
    })
    const originalBulkOperationsSingleTransaction = payload.db.bulkOperationsSingleTransaction

    try {
      payload.db.bulkOperationsSingleTransaction = false

      const result = await payload.delete({
        collection: pagesSlug,
        overrideAccess: true,
        where: { id: { in: [parent.id, child.id] } },
      })

      expect(result.errors).toEqual([])
    } finally {
      payload.db.bulkOperationsSingleTransaction = originalBulkOperationsSingleTransaction
    }

    expect((await payload.findByID({ id: root.id, collection: pagesSlug })).id).toBe(root.id)
    for (const id of [parent.id, child.id, grandchild.id]) {
      await expect(payload.findByID({ id, collection: pagesSlug })).rejects.toThrow()
    }
  })
})
