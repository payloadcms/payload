import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  articlesSlug,
  contentSlug,
  folderFieldName,
  foldersSlug,
  hierarchyTestCases,
  localizedPagesSlug,
  pagesSlug,
  tagFieldName,
  tagsSlug,
} from './shared.js'

test.suite('Reparenting hierarchy children on deletion', { config: './config.ts' }, () => {
  for (const { collection, parentField } of hierarchyTestCases) {
    test(`should reparent only direct children for ${collection}`, async ({ payload }) => {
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

      await payload.delete({ id: parent.id, collection })

      expect((await payload.findByID({ id: child.id, collection, depth: 0 }))[parentField]).toBe(
        root.id,
      )
      expect(
        (await payload.findByID({ id: grandchild.id, collection, depth: 0 }))[parentField],
      ).toBe(child.id)
    })
  }

  for (const collection of [foldersSlug, tagsSlug]) {
    for (const operation of ['delete', 'trash'] as const) {
      const action = operation === 'delete' ? 'deleting' : 'trashing'
      test(`should preserve assigned content when ${action} a hierarchy item in ${collection}`, async ({
        payload,
      }) => {
        const parentField = collection === foldersSlug ? folderFieldName : tagFieldName
        const root = await payload.create({ collection, data: { title: 'Root' } })
        const parent = await payload.create({
          collection,
          data: { [parentField]: root.id, title: 'Parent' },
        })
        const child = await payload.create({
          collection,
          data: { [parentField]: parent.id, title: 'Child' },
        })
        const otherTag =
          collection === tagsSlug
            ? await payload.create({ collection: tagsSlug, data: { title: 'Other tag' } })
            : null
        const fieldName = collection === foldersSlug ? folderFieldName : tagFieldName
        const otherTagIDs = otherTag ? [otherTag.id] : []
        const assignment = collection === foldersSlug ? parent.id : [parent.id, ...otherTagIDs]
        const content = await payload.create({
          collection: contentSlug,
          data: { [fieldName]: assignment, title: 'Assigned content' },
        })

        if (operation === 'delete') {
          await payload.delete({ id: parent.id, collection })
        } else {
          await payload.update({
            id: parent.id,
            collection,
            data: { deletedAt: new Date().toISOString() },
          })
        }

        const retainedContent = await payload.findByID({
          id: content.id,
          collection: contentSlug,
          depth: 0,
        })
        expect(retainedContent.title).toBe('Assigned content')
        expect(retainedContent[fieldName]).toEqual(collection === foldersSlug ? null : otherTagIDs)
        expect((await payload.findByID({ id: child.id, collection, depth: 0 }))[parentField]).toBe(
          root.id,
        )
      })
    }
  }

  for (const operation of ['delete', 'trash'] as const) {
    test(`should clear live and draft assignments on ${operation} without changing content or status`, async ({
      payload,
    }) => {
      const removedFolder = await payload.create({
        collection: foldersSlug,
        data: { title: 'Removed folder' },
      })
      const draftFolder = await payload.create({
        collection: foldersSlug,
        data: { title: 'Draft folder' },
      })
      const removedTag = await payload.create({
        collection: tagsSlug,
        data: { title: 'Removed tag' },
      })
      const retainedTag = await payload.create({
        collection: tagsSlug,
        data: { title: 'Retained tag' },
      })
      const page = await payload.create({
        collection: localizedPagesSlug,
        data: {
          _status: 'published',
          [folderFieldName]: removedFolder.id,
          [tagFieldName]: [retainedTag.id],
          title: 'Published title',
        },
      })

      await payload.update({
        id: page.id,
        collection: localizedPagesSlug,
        data: {
          [folderFieldName]: draftFolder.id,
          [tagFieldName]: [removedTag.id, retainedTag.id],
          title: 'Draft title',
        },
        draft: true,
        locale: 'es',
      })

      const versionsBefore = await payload.db.findVersions({
        collection: localizedPagesSlug,
        locale: 'all',
        pagination: false,
        where: { parent: { equals: page.id } },
      })

      if (operation === 'delete') {
        await payload.delete({ id: removedFolder.id, collection: foldersSlug })
        await payload.delete({ id: removedTag.id, collection: tagsSlug })
      } else {
        await payload.update({
          id: removedFolder.id,
          collection: foldersSlug,
          data: { deletedAt: new Date().toISOString() },
        })
        await payload.update({
          id: removedTag.id,
          collection: tagsSlug,
          data: { deletedAt: new Date().toISOString() },
        })
      }

      const published = await payload.findByID({
        id: page.id,
        collection: localizedPagesSlug,
        depth: 0,
        locale: 'en',
      })
      const draft = await payload.findByID({
        id: page.id,
        collection: localizedPagesSlug,
        depth: 0,
        draft: true,
        locale: 'es',
      })
      const versionsAfter = await payload.db.findVersions({
        collection: localizedPagesSlug,
        locale: 'all',
        pagination: false,
        where: { parent: { equals: page.id } },
      })

      expect(published[folderFieldName]).toBeNull()
      expect(published[tagFieldName]).toEqual([retainedTag.id])
      expect(published.title).toBe('Published title')
      expect(draft[folderFieldName]).toBe(draftFolder.id)
      expect(draft[tagFieldName]).toEqual([retainedTag.id])
      expect(draft.title).toBe('Draft title')
      expect(versionsAfter.docs).toHaveLength(versionsBefore.docs.length)
      expect(versionsAfter.docs.find(({ latest }) => latest)?.version._status).toEqual(
        versionsBefore.docs.find(({ latest }) => latest)?.version._status,
      )
    })
  }

  test('should reparent children to root when deleting a root document', async ({ payload }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Child' },
    })

    await payload.delete({
      id: parent.id,
      collection: pagesSlug,
    })

    expect(
      (await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })).parent,
    ).toBeNull()
  })

  test('should reparent the child once on trash and leave it in place through restore and permanent deletion', async ({
    payload,
  }) => {
    const root = await payload.create({ collection: articlesSlug, data: { title: 'Root' } })
    const parent = await payload.create({
      collection: articlesSlug,
      data: { ancestor: root.id, title: 'Parent' },
    })
    const child = await payload.create({
      collection: articlesSlug,
      data: { ancestor: parent.id, title: 'Child' },
    })
    const grandchild = await payload.create({
      collection: articlesSlug,
      data: { ancestor: child.id, title: 'Grandchild' },
    })
    const destination = await payload.create({
      collection: articlesSlug,
      data: { title: 'New destination' },
    })

    await payload.update({
      id: parent.id,
      collection: articlesSlug,
      data: { deletedAt: new Date().toISOString() },
    })

    expect(
      (await payload.findByID({ id: child.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(root.id)
    expect(
      (await payload.findByID({ id: grandchild.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(child.id)

    await payload.update({
      id: child.id,
      collection: articlesSlug,
      data: { ancestor: destination.id },
    })
    await payload.update({
      id: parent.id,
      collection: articlesSlug,
      data: { title: 'Edited in trash' },
      trash: true,
    })
    await payload.update({
      id: parent.id,
      collection: articlesSlug,
      data: { deletedAt: null },
      trash: true,
    })

    expect(
      (await payload.findByID({ id: child.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(destination.id)

    await payload.delete({ id: parent.id, collection: articlesSlug, trash: true })

    expect(
      (await payload.findByID({ id: child.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(destination.id)
  })

  test('should leave live children in place when only a draft is marked deleted', async ({
    payload,
  }) => {
    const parent = await payload.create({
      collection: localizedPagesSlug,
      data: { _status: 'published', title: 'Parent' },
    })
    const child = await payload.create({
      collection: localizedPagesSlug,
      data: { _status: 'published', parent: parent.id, title: 'Child' },
    })

    await payload.update({
      id: parent.id,
      collection: localizedPagesSlug,
      data: { deletedAt: new Date().toISOString() },
      draft: true,
    })

    const liveParent = await payload.findByID({
      id: parent.id,
      collection: localizedPagesSlug,
      trash: true,
    })
    const liveChild = await payload.findByID({
      id: child.id,
      collection: localizedPagesSlug,
      depth: 0,
    })
    expect(liveParent.deletedAt).toBeFalsy()
    expect(liveChild.parent).toBe(parent.id)

    await payload.update({
      id: parent.id,
      collection: localizedPagesSlug,
      data: { deletedAt: new Date().toISOString() },
    })

    const trashedParent = await payload.findByID({
      id: parent.id,
      collection: localizedPagesSlug,
      trash: true,
    })
    const reparentedChild = await payload.findByID({
      id: child.id,
      collection: localizedPagesSlug,
      depth: 0,
    })
    expect(trashedParent.deletedAt).toBeTruthy()
    expect(reparentedChild.parent).toBeNull()
  })

  test('should reparent the stored child on trash without changing versions when drafts are disabled', async ({
    payload,
  }) => {
    const root = await payload.create({ collection: articlesSlug, data: { title: 'Root' } })
    const parent = await payload.create({
      collection: articlesSlug,
      data: { ancestor: root.id, title: 'Parent' },
    })
    const child = await payload.create({
      collection: articlesSlug,
      data: { ancestor: parent.id, title: 'Child' },
    })
    await payload.update({
      id: child.id,
      collection: articlesSlug,
      data: { title: 'Edited child' },
    })

    const findChildVersions = () =>
      payload.db.findVersions({
        collection: articlesSlug,
        pagination: false,
        where: { parent: { equals: child.id } },
      })
    const versionsBefore = (await findChildVersions()).docs
    expect(versionsBefore.length).toBeGreaterThan(1)

    await payload.update({
      id: parent.id,
      collection: articlesSlug,
      data: { deletedAt: new Date().toISOString() },
    })

    const versionsAfter = (await findChildVersions()).docs
    expect(versionsAfter).toEqual(versionsBefore)
    expect(
      (await payload.findByID({ id: child.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(root.id)
  })

  for (const contextKey of ['denyPageUpdates', 'denyParentUpdates']) {
    test(`should reparent a child despite ${contextKey}`, async ({ payload }) => {
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Child' },
      })

      await payload.delete({
        id: parent.id,
        collection: pagesSlug,
        context: { [contextKey]: true },
        overrideAccess: false,
      })

      expect(
        (await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })).parent,
      ).toBeNull()
    })
  }

  test('should retain parent delete access before reparenting children', async ({ payload }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Child' },
    })

    await expect(
      payload.delete({
        id: parent.id,
        collection: pagesSlug,
        context: { denyPageDeletes: true },
        overrideAccess: false,
      }),
    ).rejects.toThrow()

    expect((await payload.findByID({ id: parent.id, collection: pagesSlug })).id).toBe(parent.id)
    expect((await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })).parent).toBe(
      parent.id,
    )
  })

  for (const { description, draftPointsToRemovedParent, publishedPointsToRemovedParent } of [
    {
      description: 'published and draft parents point to the removed document',
      draftPointsToRemovedParent: true,
      publishedPointsToRemovedParent: true,
    },
    {
      description: 'only the published parent points to the removed document',
      draftPointsToRemovedParent: false,
      publishedPointsToRemovedParent: true,
    },
    {
      description: 'only the draft parent points to the removed document',
      draftPointsToRemovedParent: true,
      publishedPointsToRemovedParent: false,
    },
  ]) {
    test(`should preserve content when ${description}`, async ({ payload }) => {
      const root = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Root' },
      })
      const parent = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: root.id, title: 'Parent' },
      })
      const destination = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Independent destination' },
      })
      const child = await payload.create({
        collection: pagesSlug,
        data: {
          _status: 'published',
          parent: publishedPointsToRemovedParent ? parent.id : destination.id,
          sections: [{ text: 'Published section' }],
          title: 'Published title',
        },
      })

      await payload.update({
        id: child.id,
        collection: pagesSlug,
        data: {
          parent: draftPointsToRemovedParent ? parent.id : destination.id,
          sections: [{ text: 'Draft section' }],
          title: 'Pending draft title',
        },
        draft: true,
      })
      await payload.delete({ id: parent.id, collection: pagesSlug })

      const published = await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })
      const draft = await payload.findByID({
        id: child.id,
        collection: pagesSlug,
        depth: 0,
        draft: true,
      })

      expect(published.title).toBe('Published title')
      expect(published.sections?.[0]?.text).toBe('Published section')
      expect(published._status).toBe('published')
      expect(published.parent).toBe(publishedPointsToRemovedParent ? root.id : destination.id)
      expect(draft.title).toBe('Pending draft title')
      expect(draft.sections?.[0]?.text).toBe('Draft section')
      expect(draft.parent).toBe(draftPointsToRemovedParent ? root.id : destination.id)
    })
  }

  for (const { description, draft, status, title } of [
    { description: 'published child', draft: false, status: 'published', title: 'Published child' },
    { description: 'incomplete draft child', draft: true, status: 'draft', title: '' },
  ] as const) {
    test(`should reparent a ${description} without changing its status or title`, async ({
      payload,
    }) => {
      const parent = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Parent' },
      })
      const child = await payload.create({
        collection: pagesSlug,
        data: { _status: status, parent: parent.id, title },
        draft,
      })

      await payload.delete({ id: parent.id, collection: pagesSlug })

      const reparentedChild = await payload.findByID({
        id: child.id,
        collection: pagesSlug,
        depth: 0,
        draft: true,
      })
      expect(reparentedChild.parent).toBeNull()
      expect(reparentedChild.title).toBe(title)
      expect(reparentedChild._status).toBe(status)
    })
  }

  test('should roll back hierarchy repairs when a later version write fails', async ({
    payload,
  }) => {
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Parent' } })
    const first = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'First' },
    })
    const second = await payload.create({
      collection: pagesSlug,
      data: { parent: parent.id, title: 'Second' },
    })
    const updateVersion = payload.db.updateVersion.bind(payload.db)
    let versionWrites = 0
    const versionUpdate = vi.spyOn(payload.db, 'updateVersion').mockImplementation(async (args) => {
      if (args.collection === pagesSlug && args.versionData.version) {
        versionWrites += 1
        if (versionWrites === 2) {
          throw new Error('Second version write failed')
        }
      }
      return updateVersion(args)
    })

    try {
      await expect(
        payload.delete({
          id: parent.id,
          collection: pagesSlug,
          context: { failChildReparentID: first.id },
        }),
      ).rejects.toThrow('Second version write failed')
    } finally {
      versionUpdate.mockRestore()
    }

    expect(versionWrites).toBe(2)
    expect((await payload.findByID({ id: parent.id, collection: pagesSlug })).id).toBe(parent.id)
    for (const id of [first.id, second.id]) {
      expect((await payload.findByID({ id, collection: pagesSlug, depth: 0 })).parent).toBe(
        parent.id,
      )
      const versions = await payload.db.findVersions({
        collection: pagesSlug,
        where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
      })
      expect(versions.docs[0].version.parent).toBe(parent.id)
    }
  })

  test('should roll back earlier bulk trash updates when a later hook rejects', async ({
    payload,
  }) => {
    const roots = [
      await payload.create({ collection: articlesSlug, data: { title: 'First root' } }),
      await payload.create({ collection: articlesSlug, data: { title: 'Second root' } }),
    ]
    const where = { id: { in: roots.map(({ id }) => id) } }
    const { docs: orderedRoots } = await payload.db.find({ collection: articlesSlug, where })
    const child = await payload.create({
      collection: articlesSlug,
      data: { ancestor: orderedRoots[0].id, title: 'First root child' },
    })
    const collectionConfig = payload.collections[articlesSlug].config
    const originalBeforeChange = collectionConfig.hooks.beforeChange
    const originalBulkOperationsSingleTransaction = payload.db.bulkOperationsSingleTransaction
    const visitedRootIDs: (number | string)[] = []

    try {
      payload.db.bulkOperationsSingleTransaction = false
      collectionConfig.hooks.beforeChange = [
        ...originalBeforeChange,
        ({ data, originalDoc }) => {
          if (data.deletedAt && roots.some(({ id }) => id === originalDoc.id)) {
            visitedRootIDs.push(originalDoc.id)
            if (originalDoc.id === orderedRoots[1].id) {
              throw new Error('Trash hook rejected the second root')
            }
          }
          return data
        },
      ]

      await expect(
        payload.update({
          collection: articlesSlug,
          data: { deletedAt: new Date().toISOString() },
          where,
        }),
      ).rejects.toThrow(/second root/)
    } finally {
      collectionConfig.hooks.beforeChange = originalBeforeChange
      payload.db.bulkOperationsSingleTransaction = originalBulkOperationsSingleTransaction
    }

    expect(visitedRootIDs).toEqual(orderedRoots.map(({ id }) => id))
    for (const { id } of roots) {
      expect((await payload.findByID({ id, collection: articlesSlug })).deletedAt).toBeFalsy()
    }
    expect(
      (await payload.findByID({ id: child.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(orderedRoots[0].id)
  })

  test('should reparent a surviving grandchild past both ancestors selected for bulk deletion', async ({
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
      data: { parent: child.id, title: 'Surviving grandchild' },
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

    expect(
      (await payload.findByID({ id: grandchild.id, collection: pagesSlug, depth: 0 })).parent,
    ).toBe(root.id)
    for (const id of [parent.id, child.id]) {
      await expect(payload.findByID({ id, collection: pagesSlug })).rejects.toThrow()
    }
  })

  test('should reparent surviving children past overlapping bulk trash selections', async ({
    payload,
  }) => {
    const root = await payload.create({
      collection: articlesSlug,
      data: { title: 'Surviving root' },
    })
    const parent = await payload.create({
      collection: articlesSlug,
      data: { ancestor: root.id, title: 'Selected parent' },
    })
    const child = await payload.create({
      collection: articlesSlug,
      data: { ancestor: parent.id, title: 'Selected child' },
    })
    const grandchild = await payload.create({
      collection: articlesSlug,
      data: { ancestor: child.id, title: 'Surviving grandchild' },
    })
    const originalBulkOperationsSingleTransaction = payload.db.bulkOperationsSingleTransaction

    try {
      payload.db.bulkOperationsSingleTransaction = false
      const result = await payload.update({
        collection: articlesSlug,
        data: { deletedAt: new Date().toISOString() },
        sort: 'id',
        where: { id: { in: [parent.id, child.id] } },
      })
      expect(result.errors).toEqual([])
    } finally {
      payload.db.bulkOperationsSingleTransaction = originalBulkOperationsSingleTransaction
    }

    expect(
      (await payload.findByID({ id: grandchild.id, collection: articlesSlug, depth: 0 })).ancestor,
    ).toBe(root.id)
    expect(
      (await payload.findByID({ id: child.id, collection: articlesSlug, depth: 0, trash: true }))
        .ancestor,
    ).toBe(root.id)
  })
  for (const operation of ['delete', 'trash'] as const) {
    test(`should repair localized live and draft parents on ${operation} without changing status`, async ({
      payload,
    }) => {
      const root = await payload.create({
        collection: localizedPagesSlug,
        data: { _status: 'published', title: 'Live root' },
      })
      const draftRoot = await payload.create({
        collection: localizedPagesSlug,
        data: { _status: 'published', title: 'Draft root' },
      })
      const parent = await payload.create({
        collection: localizedPagesSlug,
        data: { _status: 'published', parent: root.id, title: 'Parent' },
      })
      await payload.update({
        id: parent.id,
        collection: localizedPagesSlug,
        data: { parent: draftRoot.id },
        draft: true,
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
        data: { title: 'Draft Spanish' },
        draft: true,
        locale: 'es',
      })
      const findChildVersions = () =>
        payload.db.findVersions({
          collection: localizedPagesSlug,
          locale: 'all',
          pagination: false,
          where: { parent: { equals: child.id } },
        })
      const storedBefore = await payload.db.findOne({
        collection: localizedPagesSlug,
        locale: 'all',
        where: { id: { equals: child.id } },
      })
      const versionsBefore = (await findChildVersions()).docs
      const latestBefore = versionsBefore.find(({ latest }) => latest)

      expect(latestBefore?.version._status).toEqual({ en: 'published', es: 'draft' })

      if (operation === 'delete') {
        await payload.delete({ id: parent.id, collection: localizedPagesSlug })
      } else {
        await payload.update({
          id: parent.id,
          collection: localizedPagesSlug,
          data: { deletedAt: new Date().toISOString() },
        })
      }

      const stored = await payload.db.findOne({
        collection: localizedPagesSlug,
        locale: 'all',
        where: { id: { equals: child.id } },
      })
      const versionsAfter = (await findChildVersions()).docs
      const latestAfter = versionsAfter.find(({ latest }) => latest)

      expect(stored).toMatchObject({ ...storedBefore, parent: root.id })
      expect(latestAfter).toMatchObject({
        id: latestBefore?.id,
        latest: true,
        version: { ...latestBefore?.version, parent: draftRoot.id },
      })
      expect(versionsAfter).toHaveLength(versionsBefore.length)
      for (const versionBefore of versionsBefore) {
        const versionAfter = versionsAfter.find(({ id }) => id === versionBefore.id)
        expect(versionAfter).toMatchObject({
          id: versionBefore.id,
          updatedAt: versionBefore.updatedAt,
        })
        expect(versionAfter?.latest).toBe(versionBefore.latest)
        expect({ ...versionAfter?.version, parent: undefined }).toEqual({
          ...versionBefore.version,
          parent: undefined,
        })
      }
      for (const versionBefore of versionsBefore.filter(
        ({ latest }) => latest || operation === 'trash',
      )) {
        const versionAfter = versionsAfter.find(({ id }) => id === versionBefore.id)
        expect(versionAfter?.version.parent).toBe(
          versionBefore.latest ? draftRoot.id : versionBefore.version.parent,
        )
      }
      expect(
        (
          await payload.findByID({
            id: child.id,
            collection: localizedPagesSlug,
            depth: 0,
            draft: false,
            locale: 'en',
          })
        ).parent,
      ).toBe(root.id)
      expect(
        (
          await payload.findByID({
            id: child.id,
            collection: localizedPagesSlug,
            depth: 0,
            draft: true,
            locale: 'es',
          })
        ).parent,
      ).toBe(draftRoot.id)
    })
  }

  for (const contextKey of ['denyCollectionParentTarget', 'denyFieldParentTarget']) {
    test(`should move published pointers up despite ${contextKey}`, async ({ payload }) => {
      const grandparent = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Protected destination' },
      })
      const parent = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: grandparent.id, title: 'Deleted parent' },
      })
      const permitted = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Permitted draft destination' },
      })
      const child = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', parent: parent.id, title: 'Child' },
      })

      await payload.update({
        id: child.id,
        collection: pagesSlug,
        data: { parent: permitted.id },
        draft: true,
      })

      await payload.delete({
        id: parent.id,
        collection: pagesSlug,
        context: { [contextKey]: grandparent.id },
        overrideAccess: false,
      })

      const published = await payload.findByID({ id: child.id, collection: pagesSlug, depth: 0 })
      const draft = await payload.findByID({
        id: child.id,
        collection: pagesSlug,
        depth: 0,
        draft: true,
      })

      expect(published.parent).toBe(grandparent.id)
      expect(draft.parent).toBe(permitted.id)
    })
  }
})
