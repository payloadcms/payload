import type { Payload, Where } from 'payload'

import { createPayloadRequest, Forbidden, QueryError } from 'payload'
import { getHierarchyDeletionPreview, getHierarchyDeletionPreviews } from 'payload/internal'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  articlesSlug,
  contentSlug,
  folderFieldName,
  foldersSlug,
  localizedPagesSlug,
  pagesSlug,
  tagFieldName,
  tagsSlug,
  usersSlug,
} from './shared.js'

async function previewRequest({ payload }: { payload: Payload }) {
  const user = await payload.create({
    overrideAccess: true,
    collection: usersSlug,
    data: { email: devUser.email, password: devUser.password },
  })
  return createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
}

test.suite('Hierarchy assignments on deletion', { config: './config.ts' }, () => {
  for (const hiddenCount of [0, 72, 96, 97]) {
    test(`propagates permanent deletion past ${hiddenCount} unreadable descendants`, async ({
      payload,
    }) => {
      const req = await previewRequest({ payload })
      const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
      const folder = await payload.create({
        collection: foldersSlug,
        data: { title: 'Folder', [folderFieldName]: root.id },
      })
      const page = await payload.create({
        collection: localizedPagesSlug,
        data: { title: 'Page', [folderFieldName]: folder.id },
      })
      const child = await payload.create({
        collection: localizedPagesSlug,
        data: { title: 'Child', parent: page.id },
      })
      for (let index = 0; index < hiddenCount; index++) {
        await payload.create({
          collection: foldersSlug,
          data: { title: 'Hidden', [folderFieldName]: folder.id },
        })
      }

      // Model a hierarchy without Trash using the existing single-value assignment.
      const folders = payload.collections[foldersSlug].config
      const {
        trash,
        access: { read },
      } = folders
      const pages = { [localizedPagesSlug]: { ids: [page.id] } }
      const roots = { [foldersSlug]: { ids: [root.id] } }
      try {
        folders.trash = false
        folders.access.read = () => ({ id: { in: [root.id, folder.id] } })
        for (const selections of [
          { ...pages, ...roots },
          { ...roots, ...pages },
        ]) {
          const items = await getHierarchyDeletionPreview({
            bulk: true,
            permanentlyDelete: false,
            req,
            selections,
          })
          const rows = items.flatMap((item) => [
            item,
            ...item.children,
            ...item.children.flatMap((child) => child.children),
          ])
          const matches = rows.filter(
            (item) => item.collectionSlug === localizedPagesSlug && item.id === page.id,
          )
          expect(matches).toMatchObject([
            { action: 'delete', children: [{ id: child.id, action: 'delete' }] },
          ])
        }
        const trashed = await payload.update({
          collection: localizedPagesSlug,
          where: { id: { equals: page.id } },
          data: { deletedAt: new Date().toISOString() },
          req,
        })
        expect(trashed.errors).toEqual([])
        expect(trashed.docs).toMatchObject([{ id: page.id, deletedAt: expect.any(String) }])
        const deleted = await payload.delete({
          collection: foldersSlug,
          where: { id: { equals: root.id } },
          req,
        })
        expect(deleted.errors).toEqual([])
        expect(deleted.docs.map(({ id }) => id)).toEqual([root.id])
        expect((await payload.find({ collection: localizedPagesSlug, trash: true })).docs).toEqual(
          [],
        )
      } finally {
        folders.trash = trash
        folders.access.read = read
      }
    })
  }

  test('reconciles only readable assignments beyond a full branch', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    for (let index = 0; index < 26; index++) {
      await payload.create({
        collection: foldersSlug,
        data: { title: 'Child', [folderFieldName]: folder.id },
      })
    }
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { title: 'Page', [folderFieldName]: folder.id },
    })
    const folders = payload.collections[foldersSlug].config
    const field = payload.collections[localizedPagesSlug].config.flattenedFields.find(
      ({ name }) => name === folderFieldName,
    )
    if (field?.type !== 'relationship') {
      throw new Error('Missing folder field')
    }
    const { trash } = folders
    const { access } = field
    const preview = () =>
      getHierarchyDeletionPreview({
        bulk: true,
        permanentlyDelete: false,
        req,
        selections: {
          [localizedPagesSlug]: { ids: [page.id] },
          [foldersSlug]: { ids: [folder.id] },
        },
      })
    try {
      folders.trash = false
      field.access = { read: () => false }
      expect(await preview()).toMatchObject([
        { id: page.id, action: 'trash' },
        { id: folder.id, action: 'delete', hasMoreChildren: true },
      ])
      field.access = access
      const items = await preview()
      expect(items).toMatchObject([
        { id: page.id, action: 'delete' },
        { id: folder.id, action: 'delete', hasMoreChildren: true },
      ])
      expect(items[1]?.children).toHaveLength(25)
    } finally {
      folders.trash = trash
      field.access = access
    }
  })

  test('discovers a stored-only Trash root by ID but not in bulk', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({
      collection: pagesSlug,
      data: { title: 'Root', _status: 'published' },
    })
    const child = await payload.create({
      collection: pagesSlug,
      data: { title: 'Child', parent: root.id },
    })
    await payload.db.deleteVersions({
      collection: pagesSlug,
      where: { parent: { equals: root.id } },
    })
    const args = { permanentlyDelete: false, req, selections: { [pagesSlug]: { ids: [root.id] } } }
    expect(await getHierarchyDeletionPreview({ ...args, bulk: true })).toEqual([])
    expect(await getHierarchyDeletionPreview(args)).toMatchObject([
      { id: root.id, children: [{ id: child.id }] },
    ])
    const result = await payload.update({
      collection: pagesSlug,
      id: root.id,
      data: { deletedAt: new Date().toISOString() },
      req,
    })
    expect(result.deletedAt).toBeTruthy()
    expect(
      (await payload.findByID({ collection: pagesSlug, id: child.id, trash: true })).deletedAt,
    ).toBeTruthy()
  })

  test('accepts identical alias predicates only after validating both paths', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const page = await payload.create({ collection: pagesSlug, data: { title: 'News' } })
    const preview = (where: Where) =>
      getHierarchyDeletionPreview({
        bulk: true,
        permanentlyDelete: true,
        req,
        selections: { [pagesSlug]: { all: true } },
        where,
      })
    const title = { equals: 'News' }
    const titleAlias = { equals: 'News' }
    for (const where of [
      { title, titleAlias },
      { titleAlias, title },
    ]) {
      expect(await preview(where)).toMatchObject([{ id: page.id }])
    }
    await expect(preview({ title, titleAlias: { equals: 'Other' } })).rejects.toBeInstanceOf(
      QueryError,
    )
    req.context.denyTitleRead = true
    await expect(preview({ title, titleAlias })).rejects.toBeInstanceOf(QueryError)
    req.context.denyTitleRead = false
    const deleted = await payload.delete({
      collection: pagesSlug,
      req,
      where: { title, titleAlias },
    })
    expect(deleted.errors).toEqual([])
    expect(deleted.docs.map(({ id }) => id)).toEqual([page.id])
    expect((await payload.find({ collection: pagesSlug, trash: true })).docs).toEqual([])
  })

  for (const aliasFirst of [true, false]) {
    test(`accepts identical dotted predicates with the ${aliasFirst ? 'alias' : 'target'} first`, async ({
      payload,
    }) => {
      const req = await previewRequest({ payload })
      const parent = await payload.create({ collection: pagesSlug, data: { title: 'News' } })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Child' },
      })
      const preview = (where: Where) =>
        getHierarchyDeletionPreview({
          bulk: true,
          permanentlyDelete: true,
          req,
          selections: { [pagesSlug]: { all: true } },
          where,
        })
      const alias = { 'parent.titleAlias': { equals: 'News' } }
      const target = { 'parent.title': { equals: 'News' } }
      const where = aliasFirst ? { ...alias, ...target } : { ...target, ...alias }
      expect(await preview(where)).toMatchObject([{ id: child.id }])
      await expect(
        preview({ ...where, 'parent.title': { equals: 'Other' } }),
      ).rejects.toBeInstanceOf(QueryError)
      req.context.denyTitleRead = true
      await expect(preview(where)).rejects.toBeInstanceOf(QueryError)
      req.context.denyTitleRead = false

      const deleted = await payload.delete({ collection: pagesSlug, req, where })
      expect(deleted.errors).toEqual([])
      expect(deleted.docs.map(({ id }) => id)).toEqual([child.id])
      expect((await payload.find({ collection: pagesSlug, trash: true })).docs).toMatchObject([
        { id: parent.id },
      ])
    })
  }

  test('places a selected assignment once in either selection order', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Folder' } })
    const doc = await payload.create({
      collection: contentSlug,
      data: { title: 'Doc', [folderFieldName]: folder.id },
    })
    const folders = { [foldersSlug]: { ids: [folder.id] } }
    const content = { [contentSlug]: { ids: [doc.id] } }
    for (const selections of [
      { ...folders, ...content },
      { ...content, ...folders },
    ]) {
      const preview = await getHierarchyDeletionPreview({
        bulk: true,
        permanentlyDelete: true,
        req,
        selections,
      })
      expect(preview).toMatchObject([
        { id: folder.id, children: [{ id: doc.id, collectionSlug: contentSlug }] },
      ])
    }
  })

  test('reports branch overflow only for assignments still omitted after root placement', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    for (let index = 0; index < 25; index++) {
      await payload.create({
        collection: foldersSlug,
        data: { title: 'Child', [folderFieldName]: root.id },
      })
    }
    const page = await payload.create({
      collection: contentSlug,
      data: { title: 'Selected', [folderFieldName]: root.id },
    })
    const folders = { [foldersSlug]: { ids: [root.id] } }
    const content = { [contentSlug]: { ids: [page.id] } }
    const checkOverflow = async ({ expected }: { expected: boolean }) => {
      for (const selections of [
        { ...folders, ...content },
        { ...content, ...folders },
      ]) {
        const items = await getHierarchyDeletionPreview({
          bulk: true,
          permanentlyDelete: true,
          req,
          selections,
        })
        expect(items.map(({ collectionSlug }) => collectionSlug)).toEqual(Object.keys(selections))
        const folder = items.find(({ collectionSlug }) => collectionSlug === foldersSlug)
        expect(folder?.children).toHaveLength(25)
        expect(folder?.hasMoreChildren).toBe(expected)
      }
    }
    await checkOverflow({ expected: false })
    const unselected = await payload.create({
      collection: contentSlug,
      data: { title: 'Not selected', [folderFieldName]: root.id },
    })
    await checkOverflow({ expected: true })
    const collection = payload.collections[contentSlug].config
    const originalRead = collection.access.read
    try {
      collection.access.read = () => ({ id: { not_equals: unselected.id } })
      await checkOverflow({ expected: false })
    } finally {
      collection.access.read = originalRead
    }
  })

  test('uses the requested title locale when a folder assignment exists only in another locale', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Folder' } })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { title: 'English title', localizedFolder: folder.id, _status: 'published' },
      locale: 'en',
    })
    await payload.update({
      id: page.id,
      collection: localizedPagesSlug,
      data: { title: 'Título en español', localizedFolder: null, _status: 'published' },
      locale: 'es',
    })
    req.locale = 'es'
    const selections = { [foldersSlug]: { ids: [folder.id] } }
    // SQLite's generated contents join requires a non-localized column.
    // Exercise the localized assignment without changing that join.
    const hierarchy = payload.collections[foldersSlug].config.hierarchy
    const assignment = hierarchy && hierarchy.relatedCollections[localizedPagesSlug]
    if (!assignment) {
      throw new Error('Missing folder assignment')
    }
    const originalField = assignment.fieldName
    try {
      assignment.fieldName = 'localizedFolder'
      const modes = await getHierarchyDeletionPreviews({
        req,
        requestsByMode: {
          permanent: { permanentlyDelete: true, selections },
          trash: { permanentlyDelete: false, selections },
        },
      })
      for (const mode of [modes.trash, modes.permanent]) {
        expect(mode.items[0]?.children).toMatchObject([{ id: page.id, title: 'Título en español' }])
      }
      expect(req.locale).toBe('es')
      const collection = payload.collections[localizedPagesSlug].config
      const read = collection.access.read
      try {
        collection.access.read = ({ req }) => req.locale === 'en'
        req.locale = 'en'
        const preview = await getHierarchyDeletionPreview({
          permanentlyDelete: true,
          req,
          selections,
        })
        expect(preview[0]?.children).toMatchObject([{ id: page.id, title: 'English title' }])
        expect(req.locale).toBe('en')
      } finally {
        collection.access.read = read
      }
    } finally {
      assignment.fieldName = originalField
    }
  })

  test('keeps preview readiness advisory when a descendant write is denied', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({ collection: pagesSlug, data: { title: 'Root' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { title: 'Child', parent: root.id },
    })
    req.context.denyDeleteID = child.id
    const selections = { [pagesSlug]: { ids: [root.id] } }
    const modes = await getHierarchyDeletionPreviews({
      req,
      requestsByMode: {
        permanent: { permanentlyDelete: true, selections },
        trash: { permanentlyDelete: false, selections },
      },
    })
    expect(modes.permanent).toMatchObject({
      status: 'ready',
      items: [{ id: root.id, children: [{ id: child.id }] }],
    })
    await expect(
      payload.delete({ id: root.id, collection: pagesSlug, overrideAccess: false, req }),
    ).rejects.toThrow(Forbidden)
  })

  test('uses ID-specific read access when listing is denied', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    const collection = payload.collections[foldersSlug].config
    const originalRead = collection.access.read
    collection.access.read = ({ id }) => id === root.id
    try {
      const selections = { [foldersSlug]: { ids: [root.id] } }
      for (const permanentlyDelete of [false, true]) {
        const items = await getHierarchyDeletionPreview({ permanentlyDelete, req, selections })
        expect(items.map(({ id }) => id)).toEqual([root.id])
      }
    } finally {
      collection.access.read = originalRead
    }
  })

  test('filters trashed bulk roots before applying the preview limit', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const trashed = await payload.create({ collection: foldersSlug, data: { title: 'Trashed' } })
    const active = await payload.create({ collection: foldersSlug, data: { title: 'Active' } })
    await payload.update({
      collection: foldersSlug,
      id: trashed.id,
      data: { deletedAt: new Date().toISOString() },
    })
    const selections = { [foldersSlug]: { all: true } }
    for (const permanentlyDelete of [false, true]) {
      const items = await getHierarchyDeletionPreview({
        bulk: true,
        permanentlyDelete,
        req,
        selections,
      })
      expect(items.map(({ id }) => id)).toEqual([active.id])
    }
    const trash = await getHierarchyDeletionPreview({
      bulk: true,
      permanentlyDelete: true,
      req,
      selections,
      viewType: 'trash',
    })
    expect(trash.map(({ id }) => id)).toEqual([trashed.id])
  })

  test('omits stored filter matches that are readable only as drafts', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const page = await payload.create({
      collection: pagesSlug,
      data: { title: 'Stored', _status: 'published' },
    })
    await payload.update({
      collection: pagesSlug,
      id: page.id,
      draft: true,
      data: { title: 'Draft', _status: 'draft' },
    })
    const collection = payload.collections[pagesSlug].config
    const originalRead = collection.access.read
    collection.access.read = () => ({ title: { equals: 'Draft' } })
    try {
      for (const filter of [{ where: { title: { equals: 'Stored' } } }, { search: 'Stored' }]) {
        const items = await getHierarchyDeletionPreview({
          ...filter,
          bulk: true,
          permanentlyDelete: true,
          req,
          selections: { [pagesSlug]: { all: true } },
        })
        expect(items).toEqual([])
      }
    } finally {
      collection.access.read = originalRead
    }
  })

  test('validates layered aliases and keeps private relationship predicates server-side', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const parent = await payload.create({ collection: pagesSlug, data: { title: 'Visible' } })
    const child = await payload.create({
      collection: pagesSlug,
      data: { title: 'Visible', parent: parent.id },
    })
    const collection = payload.collections[pagesSlug].config
    const alias = collection.flattenedFields.find(({ name }) => name === 'parentTitleAlias')
    if (alias?.type !== 'text') {
      throw new Error('Missing preview alias')
    }
    const originalVirtual = alias.virtual
    const originalRead = collection.access.read
    const preview = (where: Where) =>
      getHierarchyDeletionPreview({
        bulk: true,
        permanentlyDelete: true,
        req,
        selections: { [pagesSlug]: { all: true } },
        where,
      })
    try {
      req.context.denyTitleRead = true
      alias.virtual = 'titleAlias'
      await expect(preview({ parentTitleAlias: { equals: 'Visible' } })).rejects.toBeInstanceOf(
        QueryError,
      )
      req.context.denyTitleRead = false
      const intermediate = collection.flattenedFields.find(({ name }) => name === 'titleAlias')
      if (intermediate?.type !== 'text') {
        throw new Error('Missing intermediate alias')
      }
      const originalAccess = intermediate.access
      try {
        intermediate.access = { read: () => false }
        await expect(preview({ parentTitleAlias: { equals: 'Visible' } })).rejects.toBeInstanceOf(
          QueryError,
        )
      } finally {
        intermediate.access = originalAccess
      }
      req.context.denyTitleRead = true
      alias.virtual = originalVirtual
      collection.access.read = () => ({ title: { equals: 'Visible' } })
      const items = await preview({ 'parent.createdAt': { exists: true } })
      expect(items.map(({ id }) => id)).toEqual([child.id])
      await expect(preview({ 'parent.title': { equals: 'Visible' } })).rejects.toBeInstanceOf(
        QueryError,
      )
    } finally {
      alias.virtual = originalVirtual
      collection.access.read = originalRead
    }
  })

  test('keeps private parent and assignment fields out of preview placement and overflow', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    await payload.create({
      collection: foldersSlug,
      data: { title: 'Child', [folderFieldName]: root.id },
    })
    const assigned = await payload.create({
      collection: contentSlug,
      data: { title: 'Assigned', [folderFieldName]: root.id },
    })
    const fields = ([foldersSlug, contentSlug] as const).map((slug) => {
      const field = payload.collections[slug].config.flattenedFields.find(
        ({ name }) => name === folderFieldName,
      )
      if (field?.type !== 'relationship') {
        throw new Error('Missing folder field')
      }
      return { field, access: field.access }
    })
    try {
      for (const { field } of fields) {
        field.access = { read: () => false }
      }
      const selections = { [foldersSlug]: { ids: [root.id] } }
      const preview = await getHierarchyDeletionPreview({
        permanentlyDelete: true,
        req,
        selections,
      })
      expect(preview).toMatchObject([{ id: root.id, children: [], hasMoreChildren: false }])
      const explicit = await getHierarchyDeletionPreview({
        permanentlyDelete: true,
        req,
        selections: { ...selections, [contentSlug]: { ids: [assigned.id] } },
      })
      expect(explicit.map(({ collectionSlug }) => collectionSlug)).toEqual([
        foldersSlug,
        contentSlug,
      ])
      // Fill all branch slots, leaving only the restricted assignment as a probe.
      const parentField = fields[0]!
      parentField.field.access = parentField.access
      for (let index = 0; index < 24; index++) {
        await payload.create({
          collection: foldersSlug,
          data: { title: 'Visible', [folderFieldName]: root.id },
        })
      }
      const full = await getHierarchyDeletionPreview({ permanentlyDelete: true, req, selections })
      expect(full[0]?.children).toHaveLength(25)
      expect(full[0]?.hasMoreChildren).toBe(false)
    } finally {
      for (const { field, access } of fields) {
        field.access = access
      }
    }
  })

  test('traverses a trashed folder without trashing its restored assignments', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    const child = await payload.create({
      collection: foldersSlug,
      data: { title: 'Child', [folderFieldName]: root.id },
    })
    const grandchild = await payload.create({
      collection: foldersSlug,
      data: { title: 'Grandchild', [folderFieldName]: child.id },
    })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { title: 'Page', [folderFieldName]: child.id },
    })
    const deletedAt = new Date().toISOString()
    await payload.update({ collection: foldersSlug, id: child.id, data: { deletedAt } })
    await payload.update({
      collection: foldersSlug,
      id: grandchild.id,
      trash: true,
      data: { deletedAt: null },
    })
    await payload.update({
      collection: localizedPagesSlug,
      id: page.id,
      trash: true,
      data: { deletedAt: null },
    })
    const selections = { [foldersSlug]: { ids: [root.id] } }
    const previews = await getHierarchyDeletionPreviews({
      req,
      requestsByMode: {
        permanent: { permanentlyDelete: true, selections },
        trash: { permanentlyDelete: false, selections },
      },
    })
    expect(previews.trash.items[0]?.children).toMatchObject([
      { action: 'alreadyTrashed', children: [{ id: grandchild.id }] },
    ])
    expect(previews.permanent.items[0]?.children[0]?.children).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collectionSlug: localizedPagesSlug,
          id: page.id,
          action: 'delete',
        }),
      ]),
    )
    await payload.update({ collection: foldersSlug, id: root.id, data: { deletedAt } })
    expect(
      (await payload.findByID({ collection: foldersSlug, id: grandchild.id, trash: true }))
        .deletedAt,
    ).toBeTruthy()
    expect(
      (await payload.findByID({ collection: localizedPagesSlug, id: page.id })).deletedAt,
    ).toBeFalsy()
  })

  test('counts distinct roots and descendants across preview batches and at the total limit', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    const createFolder = ({ parent }: { parent?: typeof root.id }) =>
      payload.create({
        collection: foldersSlug,
        data: { title: 'Folder', ...(parent ? { [folderFieldName]: parent } : {}) },
      })
    const ids = [root.id]
    for (let index = 0; index < 25; index++) {
      ids.push((await createFolder({ parent: root.id })).id)
    }
    const unrelated = await createFolder({})
    const preview = async (selected: (number | string)[]) => {
      const selections = { [foldersSlug]: { ids: selected } }
      const modes = await getHierarchyDeletionPreviews({
        req,
        requestsByMode: {
          permanent: { bulk: true, permanentlyDelete: true, selections },
          trash: { bulk: true, permanentlyDelete: false, selections },
        },
      })
      return [modes.trash, modes.permanent]
    }
    for (const mode of await preview([...ids, unrelated.id])) {
      expect(mode.items.map(({ id }) => id)).toEqual([root.id, unrelated.id])
      expect(mode.hasMoreRoots).toBe(false)
    }
    // Root + 25 children + 74 grandchildren fill the preview exactly.
    for (let index = 0; index < 74; index++) {
      await createFolder({ parent: ids[1 + (index % 3)] })
    }
    for (const mode of await preview(ids)) {
      expect(mode.items).toHaveLength(1)
      expect(mode.hitTotalLimit).toBe(false)
      expect(mode.hasMoreRoots).toBe(false)
    }
    for (const mode of await preview([...ids, unrelated.id])) {
      expect(mode.hitTotalLimit).toBe(true)
    }
  })

  test('rejects circular preview aliases before querying roots', async ({ payload }) => {
    const req = await previewRequest({ payload })
    const fields = payload.collections[pagesSlug].config.flattenedFields
    const alias = fields.find(({ name }) => name === 'titleAlias')
    const other = fields.find(({ name }) => name === 'parentTitleAlias')
    if (alias?.type !== 'text' || other?.type !== 'text') {
      throw new Error('Missing preview aliases')
    }
    const original = alias.virtual
    const otherOriginal = other.virtual
    try {
      other.virtual = 'titleAlias'
      for (const target of ['parentTitleAlias', 'titleAlias']) {
        alias.virtual = target
        await expect(
          getHierarchyDeletionPreview({
            bulk: true,
            permanentlyDelete: true,
            req,
            selections: { [pagesSlug]: { all: true } },
            where: { titleAlias: { equals: 'Visible' } },
          }),
        ).rejects.toBeInstanceOf(QueryError)
      }
    } finally {
      alias.virtual = original
      other.virtual = otherOriginal
    }
  })

  test('keeps a readable stored link when the latest draft moves, and hides it when stored read is denied', async ({
    payload,
  }) => {
    const req = await previewRequest({ payload })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Folder' } })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { title: 'Page', _status: 'published', [folderFieldName]: folder.id },
    })
    await payload.update({
      collection: localizedPagesSlug,
      id: page.id,
      draft: true,
      data: { _status: 'draft', title: 'Draft', [folderFieldName]: null },
    })
    const collection = payload.collections[localizedPagesSlug].config
    const originalRead = collection.access.read
    const preview = () =>
      getHierarchyDeletionPreview({
        permanentlyDelete: true,
        req,
        selections: { [foldersSlug]: { ids: [folder.id] } },
      })
    try {
      expect((await preview())[0]?.children).toMatchObject([{ id: page.id, title: 'Draft' }])
      collection.access.read = () => ({ _status: { equals: 'published' } })
      expect((await preview())[0]?.children).toMatchObject([{ id: page.id, title: 'Page' }])
      collection.access.read = () => ({ _status: { equals: 'draft' } })
      expect((await preview())[0]?.children).toEqual([])
    } finally {
      collection.access.read = originalRead
    }
  })

  for (const alias of ['titleAlias', 'parentTitleAlias'] as const) {
    test(`rejects ${alias} filters targeting private fields without disclosing matching roots`, async ({
      payload,
    }) => {
      const user = await payload.create({
        collection: usersSlug,
        data: { email: devUser.email, password: devUser.password },
        overrideAccess: true,
      })
      const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
      const parent = await payload.create({
        collection: pagesSlug,
        data: { title: 'Private value' },
      })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Private value' },
      })
      req.context.denyTitleRead = true
      for (const value of ['Private value', 'Not a match']) {
        for (const permanentlyDelete of [false, true]) {
          await expect(
            getHierarchyDeletionPreview({
              bulk: true,
              permanentlyDelete,
              req,
              selections: { [pagesSlug]: { all: true } },
              where: { and: [{ id: { equals: child.id } }, { [alias]: { equals: value } }] },
            }),
          ).rejects.toBeInstanceOf(QueryError)
        }
      }
    })
  }

  for (const readable of [false, true]) {
    test(`applies relationship read constraints after resolving a virtual alias when its target is ${readable ? 'readable' : 'unreadable'}`, async ({
      payload,
    }) => {
      const user = await payload.create({
        collection: usersSlug,
        data: { email: devUser.email, password: devUser.password },
        overrideAccess: true,
      })
      const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
      const parent = await payload.create({
        collection: pagesSlug,
        data: { title: 'Parent title' },
      })
      const child = await payload.create({
        collection: pagesSlug,
        data: { parent: parent.id, title: 'Child' },
      })
      const collection = payload.collections[pagesSlug].config
      const originalRead = collection.access.read
      collection.access.read = () => (readable ? true : { id: { not_equals: parent.id } })
      const request = {
        bulk: true,
        selections: { [pagesSlug]: { all: true } },
        where: {
          and: [{ id: { equals: child.id } }, { parentTitleAlias: { equals: 'Parent title' } }],
        },
      }
      try {
        const previews = await getHierarchyDeletionPreviews({
          req,
          requestsByMode: {
            trash: { ...request, permanentlyDelete: false },
            permanent: { ...request, permanentlyDelete: true },
          },
        })
        for (const mode of [previews.trash, previews.permanent]) {
          expect(mode.status).toBe('ready')
          expect(mode.items.map(({ id }) => id)).toEqual(readable ? [child.id] : [])
        }
      } finally {
        collection.access.read = originalRead
      }
    })
  }

  for (const permission of ['delete', 'update'] as const) {
    for (const draftMatches of [false, true]) {
      test(`matches single trash ${permission} access against ${draftMatches ? 'the latest draft' : 'the stored fallback'}`, async ({
        payload,
      }) => {
        const user = await payload.create({
          collection: usersSlug,
          data: { email: devUser.email, password: devUser.password },
          overrideAccess: true,
        })
        const req = await createPayloadRequest({
          payload,
          user: { ...user, collection: usersSlug },
        })
        const doc = await payload.create({
          collection: pagesSlug,
          data: { _status: 'published', title: draftMatches ? 'Denied' : 'Allowed' },
        })
        await payload.update({
          id: doc.id,
          collection: pagesSlug,
          data: { title: draftMatches ? 'Allowed' : 'Denied', _status: 'draft' },
          draft: true,
        })
        const collection = payload.collections[pagesSlug].config
        const originalAccess = collection.access[permission]
        collection.access[permission] = () => ({ title: { equals: 'Allowed' } })
        try {
          const preview = await getHierarchyDeletionPreview({
            permanentlyDelete: false,
            req,
            selections: { [pagesSlug]: { ids: [doc.id] } },
          })
          expect(preview.map(({ id }) => id)).toEqual([doc.id])
          expect(preview[0]?.title).toBe(draftMatches ? 'Allowed' : 'Denied')
          await expect(
            payload.update({
              id: doc.id,
              collection: pagesSlug,
              data: { deletedAt: new Date().toISOString() },
              overrideAccess: false,
              req,
            }),
          ).resolves.toMatchObject({ id: doc.id })
        } finally {
          collection.access[permission] = originalAccess
        }
      })
    }
  }

  test('checks permanent-delete root readability against drafts and fills past unreadable batches', async ({
    payload,
  }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const ids: (number | string)[] = []
    for (let index = 0; index < 27; index++) {
      const readable = index === 26
      const doc = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: readable ? 'Denied' : 'Allowed' },
      })
      ids.push(doc.id)
      await payload.update({
        id: doc.id,
        collection: pagesSlug,
        data: { _status: 'draft', title: readable ? 'Allowed' : 'Denied' },
        draft: true,
      })
    }
    const collection = payload.collections[pagesSlug].config
    const originalRead = collection.access.read
    collection.access.read = () => ({ title: { equals: 'Allowed' } })
    const selections = { [pagesSlug]: { ids } }
    try {
      const previews = await getHierarchyDeletionPreviews({
        req,
        requestsByMode: {
          trash: { bulk: true, permanentlyDelete: false, selections },
          permanent: { bulk: true, permanentlyDelete: true, selections },
        },
      })
      for (const mode of [previews.trash, previews.permanent]) {
        expect(mode.status).toBe('ready')
        expect(mode.items.map(({ id }) => id)).toEqual([ids[26]])
        expect(mode.items[0]?.title).toBe('Allowed')
        expect(mode.hasMoreRoots).toBe(false)
        expect(mode.hitTotalLimit).toBe(false)
      }
      const result = await payload.delete({
        collection: pagesSlug,
        overrideAccess: false,
        req,
        where: { id: { in: ids } },
      })
      expect(result.errors).toHaveLength(0)
      expect(result.docs.map(({ id }) => id)).toContain(ids[26])
    } finally {
      collection.access.read = originalRead
    }
  })

  test('omits an unreadable single-delete root without revealing its write-access outcome', async ({
    payload,
  }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const doc = await payload.create({ collection: pagesSlug, data: { title: 'Hidden' } })
    const collection = payload.collections[pagesSlug].config
    const originalRead = collection.access.read
    const originalDelete = collection.access.delete
    collection.access.read = () => ({ id: { not_equals: doc.id } })
    collection.access.delete = () => false
    try {
      await expect(
        getHierarchyDeletionPreview({
          permanentlyDelete: true,
          req,
          selections: { [pagesSlug]: { ids: [doc.id] } },
        }),
      ).resolves.toEqual([])
    } finally {
      collection.access.read = originalRead
      collection.access.delete = originalDelete
    }
  })

  for (const permission of ['read', 'delete', 'update'] as const) {
    test(`allows private fields in ${permission} access predicates for preview roots`, async ({
      payload,
    }) => {
      const user = await payload.create({
        collection: usersSlug,
        data: { email: devUser.email, password: devUser.password },
        overrideAccess: true,
      })
      const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
      const allowed = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Allowed' },
      })
      const denied = await payload.create({
        collection: pagesSlug,
        data: { _status: 'published', title: 'Denied' },
      })
      const collection = payload.collections[pagesSlug].config
      const originalAccess = collection.access[permission]
      collection.access[permission] = () => ({ title: { equals: 'Allowed' } })
      req.context.denyTitleRead = true
      const selections = { [pagesSlug]: { ids: [allowed.id, denied.id] } }
      try {
        const previews = await getHierarchyDeletionPreviews({
          req,
          requestsByMode: {
            trash: { bulk: true, permanentlyDelete: false, selections },
            permanent: { bulk: true, permanentlyDelete: true, selections },
          },
        })
        expect(previews.trash.status).toBe('ready')
        expect(previews.trash.items.map(({ id }) => id)).toEqual([allowed.id])
        expect(previews.permanent.status).toBe('ready')
        expect(previews.permanent.items).toHaveLength(permission === 'update' ? 2 : 1)
        for (const mode of [previews.trash, previews.permanent]) {
          for (const item of mode.items) {
            expect(item.title).toBe(String(item.id))
          }
        }
      } finally {
        collection.access[permission] = originalAccess
      }
    })
  }

  test('rejects private fields supplied as user filters for either preview mode', async ({
    payload,
  }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    await payload.create({
      collection: pagesSlug,
      data: { _status: 'published', title: 'Allowed' },
    })
    req.context.denyTitleRead = true
    for (const permanentlyDelete of [false, true]) {
      await expect(
        getHierarchyDeletionPreview({
          bulk: true,
          permanentlyDelete,
          req,
          selections: { [pagesSlug]: { all: true } },
          where: { title: { equals: 'Allowed' } },
        }),
      ).rejects.toBeInstanceOf(QueryError)
    }
  })

  for (const filter of ['access', 'where'] as const) {
    for (const permanentlyDelete of [false, true]) {
      test(`matches bulk ${permanentlyDelete ? 'delete' : 'trash'} roots to the mutation when ${filter} differs between stored and draft documents`, async ({
        payload,
      }) => {
        const user = await payload.create({
          collection: usersSlug,
          data: { email: devUser.email, password: devUser.password },
          overrideAccess: true,
        })
        const req = await createPayloadRequest({
          payload,
          user: { ...user, collection: usersSlug },
        })
        const ids: (number | string)[] = []
        for (const [storedTitle, draftTitle] of [
          ['Allowed', 'Denied'],
          ['Denied', 'Allowed'],
          ['Allowed', 'Allowed'],
        ]) {
          const doc = await payload.create({
            collection: pagesSlug,
            data: { _status: 'published', title: storedTitle },
          })
          ids.push(doc.id)
          await payload.update({
            id: doc.id,
            collection: pagesSlug,
            data: { _status: 'draft', title: draftTitle },
            draft: true,
          })
        }
        const collection = payload.collections[pagesSlug].config
        const originalDelete = collection.access.delete
        const titleWhere: Where = { title: { equals: 'Allowed' } }
        const where: Where = filter === 'where' ? titleWhere : { id: { in: ids } }
        if (filter === 'access') {
          collection.access.delete = () => titleWhere
        }
        try {
          const selections = { [pagesSlug]: filter === 'where' ? { all: true } : { ids } }
          const previews = await getHierarchyDeletionPreviews({
            req,
            requestsByMode: {
              trash: { bulk: true, permanentlyDelete: false, selections, where },
              permanent: { bulk: true, permanentlyDelete: true, selections, where },
            },
          })
          expect(previews.permanent.status).toBe('ready')
          expect(new Set(previews.permanent.items.map(({ id }) => id))).toEqual(
            new Set([ids[0], ids[2]]),
          )
          expect(previews.permanent.items.find(({ id }) => id === ids[0])?.title).toBe('Denied')
          expect(previews.trash.status).toBe('ready')
          expect(new Set(previews.trash.items.map(({ id }) => id))).toEqual(
            new Set([ids[1], ids[2]]),
          )
          const result = permanentlyDelete
            ? await payload.delete({ collection: pagesSlug, overrideAccess: false, req, where })
            : await payload.update({
                collection: pagesSlug,
                data: { deletedAt: new Date().toISOString() },
                overrideAccess: false,
                req,
                where,
              })
          expect(result.errors).toHaveLength(0)
          const preview = permanentlyDelete ? previews.permanent : previews.trash
          expect(new Set(preview.items.map(({ id }) => id))).toEqual(
            new Set(result.docs.map(({ id }) => id)),
          )
        } finally {
          collection.access.delete = originalDelete
        }
      })
    }
  }

  for (const permission of ['delete', 'update'] as const) {
    test(`filters bulk preview roots by ${permission} access before applying the limit`, async ({
      payload,
    }) => {
      const user = await payload.create({
        collection: usersSlug,
        data: { email: devUser.email, password: devUser.password },
        overrideAccess: true,
      })
      const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
      const deniedIDs: (number | string)[] = []
      for (let index = 0; index < 26; index++) {
        const doc = await payload.create({
          collection: foldersSlug,
          data: { title: `Denied ${index}` },
        })
        deniedIDs.push(doc.id)
      }
      const allowed = await payload.create({ collection: foldersSlug, data: { title: 'Allowed' } })
      const collection = payload.collections[foldersSlug].config
      const originalAccess = collection.access[permission]
      collection.access[permission] = () => ({ id: { equals: allowed.id } })
      const selections = { [foldersSlug]: { ids: [...deniedIDs, allowed.id] } }
      try {
        const previews = await getHierarchyDeletionPreviews({
          req,
          requestsByMode: {
            trash: { bulk: true, permanentlyDelete: false, selections },
            permanent: { bulk: true, permanentlyDelete: true, selections },
          },
        })
        expect(previews.trash.status).toBe('ready')
        expect(previews.trash.items.map(({ id }) => id)).toEqual([allowed.id])
        expect(previews.trash.hasMoreRoots).toBe(false)
        expect(previews.permanent.status).toBe('ready')
        expect(previews.permanent.items).toHaveLength(permission === 'delete' ? 1 : 25)
        await expect(
          getHierarchyDeletionPreview({
            req,
            permanentlyDelete: false,
            selections: { [foldersSlug]: { ids: [deniedIDs[0]!] } },
          }),
        ).rejects.toThrow()
      } finally {
        collection.access[permission] = originalAccess
      }
    })
  }

  for (const assigned of [false, true]) {
    for (const hiddenFirst of [false, true]) {
      test(`continues preview batches past unreadable ${assigned ? 'assignments' : 'children'} to ${hiddenFirst ? 'fill visible rows' : 'confirm readable overflow'}`, async ({
        payload,
      }) => {
        const user = await payload.create({
          collection: usersSlug,
          data: { email: devUser.email, password: devUser.password },
          overrideAccess: true,
        })
        const req = await createPayloadRequest({
          payload,
          user: { ...user, collection: usersSlug },
        })
        const root = await payload.create({
          collection: foldersSlug,
          data: { title: 'Resource library' },
        })
        const collectionSlug = assigned ? contentSlug : foldersSlug
        const hiddenIDs: (number | string)[] = []
        const visibleIDs: (number | string)[] = []
        const count = hiddenFirst ? 52 : 27
        for (let index = 0; index < count; index++) {
          const doc = await payload.create({
            collection: collectionSlug,
            data: { [folderFieldName]: root.id, title: `Resource ${index}` },
          })
          const hidden = hiddenFirst ? index < 26 : index === 25
          if (hidden) {
            hiddenIDs.push(doc.id)
          } else {
            visibleIDs.push(doc.id)
          }
        }
        const collection = payload.collections[collectionSlug].config
        const originalRead = collection.access.read
        collection.access.read = () => ({ id: { not_in: hiddenIDs } })
        const selections = { [foldersSlug]: { ids: [root.id] } }
        try {
          const previews = await getHierarchyDeletionPreviews({
            req,
            requestsByMode: {
              trash: { permanentlyDelete: false, selections },
              permanent: { permanentlyDelete: true, selections },
            },
          })
          for (const mode of [previews.trash, previews.permanent]) {
            expect(mode.status).toBe('ready')
            expect(mode.items[0]?.children.map(({ id }) => id)).toEqual(visibleIDs.slice(0, 25))
            expect(mode.items[0]?.hasMoreChildren).toBe(true)
            expect(mode.hitTotalLimit).toBe(false)
          }
        } finally {
          collection.access.read = originalRead
        }
      })
    }
  }

  for (const assigned of [false, true]) {
    for (const visibleCount of [0, 25]) {
      test(`does not disclose unreadable overflow for ${assigned ? 'assigned documents' : 'hierarchy children'} after ${visibleCount} visible rows`, async ({
        payload,
      }) => {
        const user = await payload.create({
          collection: usersSlug,
          data: { email: devUser.email, password: devUser.password },
          overrideAccess: true,
        })
        const req = await createPayloadRequest({
          payload,
          user: { ...user, collection: usersSlug },
        })
        const root = await payload.create({
          collection: foldersSlug,
          data: { title: 'Visible root' },
        })
        const collectionSlug = assigned ? contentSlug : foldersSlug
        const hiddenIDs: (number | string)[] = []
        for (let index = 0; index < 26; index++) {
          const doc = await payload.create({
            collection: collectionSlug,
            data: { [folderFieldName]: root.id, title: `Document ${index}` },
          })
          if (index >= visibleCount) {
            hiddenIDs.push(doc.id)
          }
        }
        const collection = payload.collections[collectionSlug].config
        const originalRead = collection.access.read
        collection.access.read = () => ({ id: { not_in: hiddenIDs } })
        const selections = { [foldersSlug]: { ids: [root.id] } }
        try {
          const previews = await getHierarchyDeletionPreviews({
            req,
            requestsByMode: {
              trash: { permanentlyDelete: false, selections },
              permanent: { permanentlyDelete: true, selections },
            },
          })
          for (const mode of [previews.trash, previews.permanent]) {
            expect(mode.status).toBe('ready')
            expect(mode.items[0]?.children).toHaveLength(visibleCount)
            expect(mode.items[0]?.hasMoreChildren).toBe(false)
            expect(mode.hitTotalLimit).toBe(false)
            expect(mode.hasMoreRoots).toBe(false)
          }
        } finally {
          collection.access.read = originalRead
        }
      })
    }
  }

  test('keeps the scan bounded without exposing unreadable matches at the total limit', async ({
    payload,
  }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const ids: (number | string)[] = []
    for (let rootIndex = 0; rootIndex < 4; rootIndex++) {
      const root = await payload.create({
        collection: foldersSlug,
        data: { title: `Root ${rootIndex}` },
      })
      ids.push(root.id)
      for (let index = 0; index < 26; index++) {
        await payload.create({
          collection: contentSlug,
          data: { [folderFieldName]: root.id, title: `Hidden ${index}` },
        })
      }
    }
    const collection = payload.collections[contentSlug].config
    const originalRead = collection.access.read
    collection.access.read = () => false
    const findByID = vi.spyOn(payload, 'findByID')
    const selections = { [foldersSlug]: { ids } }
    try {
      const previews = await getHierarchyDeletionPreviews({
        req,
        requestsByMode: {
          trash: { permanentlyDelete: false, selections },
          permanent: { permanentlyDelete: true, selections },
        },
      })
      for (const mode of [previews.trash, previews.permanent]) {
        expect(mode.status).toBe('ready')
        expect(mode.items).toHaveLength(4)
        expect(mode.hitTotalLimit).toBe(false)
        expect(
          mode.items.every(
            ({ children, hasMoreChildren }) => children.length === 0 && !hasMoreChildren,
          ),
        ).toBe(true)
      }
      expect(findByID.mock.calls.length).toBeLessThanOrEqual(101)
    } finally {
      findByID.mockRestore()
      collection.access.read = originalRead
    }
  })

  for (const denyCollectionRead of [false, true]) {
    test(`omits unreadable assigned documents and branches with ${denyCollectionRead ? 'collection' : 'document'} read restrictions`, async ({
      payload,
    }) => {
      const user = await payload.create({
        collection: usersSlug,
        data: { email: devUser.email, password: devUser.password },
        overrideAccess: true,
      })
      const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
      const folder = await payload.create({
        collection: foldersSlug,
        data: { title: 'Visible folder' },
      })
      const hiddenPage = await payload.create({
        collection: localizedPagesSlug,
        data: { [folderFieldName]: folder.id, title: 'Hidden page' },
      })
      const nestedPage = await payload.create({
        collection: localizedPagesSlug,
        data: { parent: hiddenPage.id, title: 'Page below unreadable parent' },
      })
      const hiddenContent = await payload.create({
        collection: contentSlug,
        data: { [folderFieldName]: folder.id, title: 'Hidden content' },
      })
      const visibleContent = await payload.create({
        collection: contentSlug,
        data: { [folderFieldName]: folder.id, title: 'Visible content' },
      })
      const pages = payload.collections[localizedPagesSlug].config
      const content = payload.collections[contentSlug].config
      const originalPageRead = pages.access.read
      const originalContentRead = content.access.read
      pages.access.read = () => (denyCollectionRead ? false : { id: { not_equals: hiddenPage.id } })
      content.access.read = () =>
        denyCollectionRead ? false : { id: { not_equals: hiddenContent.id } }
      try {
        await expect(
          payload.findByID({
            collection: localizedPagesSlug,
            id: hiddenPage.id,
            overrideAccess: false,
            req,
          }),
        ).rejects.toThrow()
        const selection = { [foldersSlug]: { ids: [folder.id] } }
        const previews = await getHierarchyDeletionPreviews({
          req,
          requestsByMode: {
            trash: { permanentlyDelete: false, selections: selection },
            permanent: { permanentlyDelete: true, selections: selection },
          },
        })
        for (const mode of [previews.trash, previews.permanent]) {
          expect(mode.status).toBe('ready')
          expect(mode.items[0]?.children.map(({ id }) => id)).toEqual(
            denyCollectionRead ? [] : [visibleContent.id],
          )
          const pendingItems = [...mode.items]
          const previewedDocumentKeys: string[] = []
          while (pendingItems.length) {
            const item = pendingItems.pop()!
            previewedDocumentKeys.push(`${item.collectionSlug}:${item.id}`)
            pendingItems.push(...item.children)
          }
          for (const [collectionSlug, hiddenID] of [
            [localizedPagesSlug, hiddenPage.id],
            [localizedPagesSlug, nestedPage.id],
            [contentSlug, hiddenContent.id],
          ]) {
            expect(previewedDocumentKeys).not.toContain(`${collectionSlug}:${hiddenID}`)
          }
        }
      } finally {
        pages.access.read = originalPageRead
        content.access.read = originalContentRead
      }
    })
  }

  test('fails the preview on unexpected document read errors', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Folder' } })
    const findByID = vi
      .spyOn(payload, 'findByID')
      .mockRejectedValue(new Error('Database read failed'))
    try {
      const selection = { [foldersSlug]: { ids: [folder.id] } }
      const previews = await getHierarchyDeletionPreviews({
        req,
        requestsByMode: {
          trash: { permanentlyDelete: false, selections: selection },
          permanent: { permanentlyDelete: true, selections: selection },
        },
      })
      expect(previews.trash).toMatchObject({ status: 'error', items: [] })
      expect(previews.permanent).toMatchObject({ status: 'error', items: [] })
    } finally {
      findByID.mockRestore()
    }
  })

  test('selects only preview fields while respecting title field access', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const page = await payload.create({ collection: pagesSlug, data: { title: 'Private title' } })
    req.context.denyTitleRead = true
    const userCollection = payload.collections[usersSlug].config
    const originalTitle = userCollection.admin.useAsTitle
    userCollection.admin.useAsTitle = 'email'
    const findByID = vi.spyOn(payload, 'findByID')
    try {
      const userPreview = await getHierarchyDeletionPreview({
        permanentlyDelete: false,
        req,
        selections: { [usersSlug]: { ids: [user.id] } },
      })
      expect(userPreview[0]?.title).toBe(user.email)
      const preview = await getHierarchyDeletionPreview({
        permanentlyDelete: false,
        req,
        selections: { [pagesSlug]: { ids: [page.id] } },
      })
      expect(preview[0]).toMatchObject({ id: page.id, title: String(page.id) })
      const readArgs = findByID.mock.calls.find(
        ([args]) => args.collection === pagesSlug && args.id === page.id,
      )?.[0]
      expect(readArgs?.overrideAccess).toBe(false)
      expect(readArgs?.select).toEqual({ id: true, deletedAt: true, title: true })
    } finally {
      userCollection.admin.useAsTitle = originalTitle
      findByID.mockRestore()
    }
  })

  test('limits each preview branch and marks folders with more affected documents', async ({
    payload,
  }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Projects' } })

    for (let index = 0; index < 26; index++) {
      await payload.create({
        collection: foldersSlug,
        data: { [folderFieldName]: folder.id, title: `Folder ${index}` },
      })
    }

    const selection = { [foldersSlug]: { ids: [folder.id] } }
    const find = vi.spyOn(payload, 'find')
    const previews = await getHierarchyDeletionPreviews({
      req,
      requestsByMode: {
        trash: { permanentlyDelete: false, selections: selection },
        permanent: { permanentlyDelete: true, selections: selection },
      },
    })

    for (const mode of [previews.trash, previews.permanent]) {
      expect(mode.status).toBe('ready')
      expect(mode.items[0]?.children).toHaveLength(25)
      expect(mode.items[0]?.hasMoreChildren).toBe(true)
    }
    const childQueries = find.mock.calls
      .map(([args]) => args)
      .filter(
        (args) =>
          args.collection === foldersSlug && Boolean(args.where && folderFieldName in args.where),
      )
    expect(childQueries.length).toBeGreaterThan(0)
    expect(childQueries.every(({ limit }) => limit === 26)).toBe(true)
    find.mockRestore()
  })

  test('limits the total preview size for deeply nested folders', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const root = await payload.create({ collection: foldersSlug, data: { title: 'Root' } })
    let parentID = root.id

    for (let index = 0; index < 100; index++) {
      const child = await payload.create({
        collection: foldersSlug,
        data: { [folderFieldName]: parentID, title: `Level ${index}` },
      })
      parentID = child.id
    }
    await payload.create({
      collection: foldersSlug,
      data: { [folderFieldName]: root.id, title: 'Sibling' },
    })

    const previews = await getHierarchyDeletionPreviews({
      req,
      requestsByMode: {
        trash: { permanentlyDelete: false, selections: { [foldersSlug]: { ids: [root.id] } } },
        permanent: { permanentlyDelete: true, selections: { [foldersSlug]: { ids: [root.id] } } },
      },
    })

    const itemsToVisit = [...previews.trash.items]
    let visibleCount = 0
    while (itemsToVisit.length) {
      const item = itemsToVisit.pop()
      if (!item) {
        break
      }
      visibleCount++
      itemsToVisit.push(...item.children)
    }
    expect(visibleCount).toBe(100)
    expect(previews.trash.items[0]?.hasMoreChildren).toBe(false)
    expect(previews.trash.hitTotalLimit).toBe(true)
  })

  test('limits assigned documents in the database query', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Projects' } })

    for (let index = 0; index < 26; index++) {
      await payload.create({
        collection: contentSlug,
        data: { [folderFieldName]: folder.id, title: `Document ${index}` },
      })
    }

    const find = vi.spyOn(payload.db, 'find')
    const previews = await getHierarchyDeletionPreviews({
      req,
      requestsByMode: {
        trash: { permanentlyDelete: false, selections: { [foldersSlug]: { ids: [folder.id] } } },
        permanent: { permanentlyDelete: true, selections: { [foldersSlug]: { ids: [folder.id] } } },
      },
    })

    expect(previews.trash.items[0]?.children).toHaveLength(25)
    expect(previews.trash.items[0]?.hasMoreChildren).toBe(true)
    const assignedQueries = find.mock.calls
      .map(([args]) => args)
      .filter(
        (args) =>
          args.collection === contentSlug && Boolean(args.where && folderFieldName in args.where),
      )
    expect(assignedQueries.length).toBeGreaterThan(0)
    expect(assignedQueries.every(({ limit }) => limit === 26)).toBe(true)
    for (const query of assignedQueries) {
      expect(query.select).toEqual({ id: true, deletedAt: true })
    }
    find.mockRestore()
  })

  test('shares document reads across the trash and permanent previews', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Projects' } })
    await payload.create({
      collection: foldersSlug,
      data: { [folderFieldName]: folder.id, title: 'Website' },
    })
    const findByID = vi.spyOn(payload, 'findByID')
    const selection = { [foldersSlug]: { ids: [folder.id] } }

    try {
      const previews = await getHierarchyDeletionPreviews({
        req,
        requestsByMode: {
          trash: { permanentlyDelete: false, selections: selection },
          permanent: { permanentlyDelete: true, selections: selection },
        },
      })

      expect(previews).toMatchObject({
        trash: {
          status: 'ready',
          items: [
            {
              action: 'trash',
              title: 'Projects',
              children: [{ action: 'trash', title: 'Website' }],
            },
          ],
        },
        permanent: {
          status: 'ready',
          items: [
            {
              action: 'delete',
              title: 'Projects',
              children: [{ action: 'delete', title: 'Website' }],
            },
          ],
        },
      })
      expect(findByID).toHaveBeenCalledTimes(2)
    } finally {
      findByID.mockRestore()
    }
  })

  test('previews unrelated documents selected alongside a hierarchy item', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Website' } })
    const content = await payload.create({ collection: contentSlug, data: { title: 'Notes' } })

    const preview = await getHierarchyDeletionPreview({
      permanentlyDelete: true,
      req,
      selections: {
        [foldersSlug]: { ids: [folder.id] },
        [contentSlug]: { ids: [content.id] },
      },
    })

    expect(preview).toMatchObject([
      { action: 'delete', collectionSlug: foldersSlug, title: 'Website' },
      { action: 'delete', collectionSlug: contentSlug, title: 'Notes' },
    ])
  })

  test('previews trash when delete access permits only trash updates', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const article = await payload.create({ collection: articlesSlug, data: { title: 'Article' } })
    req.context.allowTrashOnly = true

    const preview = await getHierarchyDeletionPreview({
      permanentlyDelete: false,
      req,
      selections: { [articlesSlug]: { ids: [article.id] } },
    })

    expect(preview).toMatchObject([{ action: 'trash', title: 'Article' }])
    await expect(
      payload.update({
        id: article.id,
        collection: articlesSlug,
        data: { deletedAt: new Date().toISOString() },
        overrideAccess: false,
        req,
        user: req.user,
      }),
    ).resolves.toMatchObject({ id: article.id })
  })

  test('checks bulk deletion access without an individual document ID', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const article = await payload.create({ collection: articlesSlug, data: { title: 'Article' } })
    req.context.denyDeleteID = article.id

    const preview = await getHierarchyDeletionPreview({
      bulk: true,
      permanentlyDelete: true,
      req,
      selections: { [articlesSlug]: { ids: [article.id] } },
    })

    expect(preview).toMatchObject([{ action: 'delete', title: 'Article' }])
    await expect(
      payload.delete({
        collection: articlesSlug,
        overrideAccess: false,
        req,
        user: req.user,
        where: { id: { equals: article.id } },
      }),
    ).resolves.toMatchObject({ docs: [{ id: article.id }] })
  })

  test('previews the actual nested and assigned documents', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    // Give the selected child a lower ID so it is discovered before its parent.
    const child = await payload.create({
      collection: foldersSlug,
      data: { title: 'Spring launch' },
    })
    const parent = await payload.create({ collection: foldersSlug, data: { title: 'Campaigns' } })
    await payload.update({
      id: child.id,
      collection: foldersSlug,
      data: { [folderFieldName]: parent.id },
    })
    await payload.create({
      collection: contentSlug,
      data: { [folderFieldName]: child.id, title: 'Launch notes' },
    })
    const landingPage = await payload.create({
      collection: localizedPagesSlug,
      data: { [folderFieldName]: parent.id, title: 'Landing page' },
    })
    await payload.create({
      collection: localizedPagesSlug,
      data: { parent: landingPage.id, title: 'Nested page' },
    })

    const selections = { [foldersSlug]: { ids: [parent.id, child.id] } }
    const trashed = await getHierarchyDeletionPreview({
      permanentlyDelete: false,
      req,
      selections,
    })
    expect(trashed).toMatchObject([
      {
        action: 'trash',
        title: 'Campaigns',
        children: [
          {
            action: 'trash',
            title: 'Spring launch',
            children: [{ action: 'delete', title: 'Launch notes' }],
          },
          {
            action: 'trash',
            title: 'Landing page',
            children: [{ action: 'trash', title: 'Nested page' }],
          },
        ],
      },
    ])

    const deleted = await getHierarchyDeletionPreview({
      permanentlyDelete: true,
      req,
      selections,
    })
    expect(deleted[0]?.action).toBe('delete')
    expect(deleted[0]?.children[0]?.action).toBe('delete')
    expect(deleted[0]?.children[1]?.action).toBe('delete')
  })

  test('previews a document assigned only in its latest draft', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const publishedFolder = await payload.create({
      collection: foldersSlug,
      data: { title: 'Published folder' },
    })
    const draftFolder = await payload.create({
      collection: foldersSlug,
      data: { title: 'Draft folder' },
    })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { [folderFieldName]: publishedFolder.id, title: 'Published page' },
    })
    await payload.update({
      id: page.id,
      collection: localizedPagesSlug,
      data: { [folderFieldName]: draftFolder.id, title: 'Pending page' },
      draft: true,
    })

    const preview = await getHierarchyDeletionPreview({
      permanentlyDelete: false,
      req,
      selections: { [foldersSlug]: { ids: [draftFolder.id] } },
    })
    expect(preview[0]?.children).toMatchObject([{ action: 'trash', title: 'Pending page' }])
  })

  test('omits already-trashed assigned pages until deleting permanently', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Folder' } })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { [folderFieldName]: folder.id, title: 'About page' },
    })
    await payload.create({
      collection: localizedPagesSlug,
      data: { parent: page.id, title: 'Nested page' },
    })
    await payload.update({
      id: page.id,
      collection: localizedPagesSlug,
      data: { deletedAt: new Date().toISOString() },
    })

    const selections = { [foldersSlug]: { ids: [folder.id] } }
    const trashPreview = await getHierarchyDeletionPreview({
      permanentlyDelete: false,
      req,
      selections,
    })
    expect(trashPreview).toMatchObject([{ title: 'Folder', children: [] }])

    const deletePreview = await getHierarchyDeletionPreview({
      permanentlyDelete: true,
      req,
      selections,
    })
    expect(deletePreview).toMatchObject([
      {
        title: 'Folder',
        children: [
          {
            title: 'About page',
            isTrashed: true,
            children: [{ title: 'Nested page', isTrashed: true }],
          },
        ],
      },
    ])
  })

  test('does not preview content assigned through a many-value tag field', async ({ payload }) => {
    const user = await payload.create({
      collection: usersSlug,
      data: { email: devUser.email, password: devUser.password },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: usersSlug } })
    const tag = await payload.create({ collection: tagsSlug, data: { title: 'Tag' } })
    await payload.create({
      collection: contentSlug,
      data: { [tagFieldName]: [tag.id], title: 'Tagged content' },
    })

    const preview = await getHierarchyDeletionPreview({
      permanentlyDelete: false,
      req,
      selections: { [tagsSlug]: { ids: [tag.id] } },
    })
    expect(preview).toMatchObject([{ title: 'Tag', children: [] }])
  })

  for (const bulk of [false, true]) {
    test(`should delete overlapping assigned hierarchies once during ${bulk ? 'bulk' : 'single'} folder deletion`, async ({
      payload,
    }) => {
      const folder = await payload.create({ collection: foldersSlug, data: { title: 'Folder' } })
      const parent = await payload.create({
        collection: localizedPagesSlug,
        data: { [folderFieldName]: folder.id, title: 'Parent page' },
      })
      const child = await payload.create({
        collection: localizedPagesSlug,
        data: { [folderFieldName]: folder.id, parent: parent.id, title: 'Child page' },
      })
      await payload.create({
        collection: localizedPagesSlug,
        data: { [folderFieldName]: folder.id, parent: child.id, title: 'Grandchild page' },
      })

      const collection = payload.collections[localizedPagesSlug].config
      const defaultSort = collection.defaultSort
      collection.defaultSort = 'id'
      try {
        await (bulk
          ? payload.delete({ collection: foldersSlug, where: { id: { equals: folder.id } } })
          : payload.delete({ collection: foldersSlug, id: folder.id }))

        expect(
          (await payload.find({ collection: localizedPagesSlug, trash: true, limit: 0 })).docs,
        ).toHaveLength(0)
        expect((await payload.find({ collection: foldersSlug, trash: true })).docs).toHaveLength(0)
      } finally {
        collection.defaultSort = defaultSort
      }
    })
  }

  for (const collection of [foldersSlug, tagsSlug]) {
    for (const operation of ['delete', 'trash'] as const) {
      const action = operation === 'delete' ? 'deleting' : 'trashing'
      test(`should handle assigned content when ${action} a hierarchy item in ${collection}`, async ({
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
        const descendantContent = await payload.create({
          collection: contentSlug,
          data: {
            [fieldName]: collection === foldersSlug ? child.id : [child.id, ...otherTagIDs],
            title: 'Descendant content',
          },
        })
        const otherAssignment = collection === foldersSlug ? root.id : otherTag!.id
        const otherContent = await payload.create({
          collection: contentSlug,
          data: {
            [fieldName]: collection === foldersSlug ? otherAssignment : [otherAssignment],
            title: 'Other content',
          },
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

        const assignedContent = await payload.find({
          collection: contentSlug,
          depth: 0,
          where: { id: { equals: content.id } },
        })
        const keepsDeletedTag = operation === 'trash' || payload.db.name === 'mongoose'
        expect(assignedContent.docs).toHaveLength(collection === foldersSlug ? 0 : 1)
        expect(assignedContent.docs[0]?.title).toBe(
          collection === tagsSlug ? 'Assigned content' : undefined,
        )
        expect(assignedContent.docs[0]?.[fieldName]).toEqual(
          collection === tagsSlug
            ? keepsDeletedTag
              ? [parent.id, ...otherTagIDs]
              : otherTagIDs
            : undefined,
        )
        const survivingDescendantContent = await payload.find({
          collection: contentSlug,
          depth: 0,
          where: { id: { equals: descendantContent.id } },
        })
        expect(survivingDescendantContent.docs).toHaveLength(collection === tagsSlug ? 1 : 0)
        expect(survivingDescendantContent.docs[0]?.title).toBe(
          collection === tagsSlug ? 'Descendant content' : undefined,
        )
        expect(survivingDescendantContent.docs[0]?.[fieldName]).toEqual(
          collection === tagsSlug
            ? keepsDeletedTag
              ? [child.id, ...otherTagIDs]
              : otherTagIDs
            : undefined,
        )
        const unaffectedContent = await payload.findByID({
          id: otherContent.id,
          collection: contentSlug,
          depth: 0,
        })
        expect(unaffectedContent[fieldName]).toEqual(
          collection === foldersSlug ? otherAssignment : [otherAssignment],
        )
        await expect(payload.findByID({ id: child.id, collection })).rejects.toThrow()
      })
    }
  }

  for (const operation of ['delete', 'trash'] as const) {
    test(`should retain default tag relationships and handle folder contents on ${operation}`, async ({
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
      const childPage = await payload.create({
        collection: localizedPagesSlug,
        data: { parent: page.id, title: 'Nested page' },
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
        await payload.delete({ id: removedTag.id, collection: tagsSlug })
      } else {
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

      expect(published[folderFieldName]).toBe(removedFolder.id)
      expect(published[tagFieldName]).toEqual([retainedTag.id])
      expect(published.title).toBe('Published title')
      expect(draft[folderFieldName]).toBe(draftFolder.id)
      expect(draft[tagFieldName]).toEqual(
        operation === 'trash' || payload.db.name === 'mongoose'
          ? [removedTag.id, retainedTag.id]
          : [retainedTag.id],
      )
      expect(draft.title).toBe('Draft title')
      expect(versionsAfter.docs).toHaveLength(versionsBefore.docs.length)
      expect(versionsAfter.docs.find(({ latest }) => latest)?.version._status).toEqual(
        versionsBefore.docs.find(({ latest }) => latest)?.version._status,
      )

      if (operation === 'delete') {
        await payload.delete({ id: removedFolder.id, collection: foldersSlug })
      } else {
        await payload.update({
          id: removedFolder.id,
          collection: foldersSlug,
          data: { deletedAt: new Date().toISOString() },
        })
      }

      await expect(
        payload.findByID({ id: page.id, collection: localizedPagesSlug }),
      ).rejects.toThrow()
      await expect(
        payload.findByID({ id: childPage.id, collection: localizedPagesSlug }),
      ).rejects.toThrow()
      const expectedRemaining = operation === 'trash' ? 1 : 0
      const storedAfter = await payload.find({
        collection: localizedPagesSlug,
        depth: 0,
        trash: true,
        where: { id: { equals: page.id } },
      })
      const childAfter = await payload.find({
        collection: localizedPagesSlug,
        depth: 0,
        trash: true,
        where: { id: { equals: childPage.id } },
      })
      const draftAfter = await payload.find({
        collection: localizedPagesSlug,
        depth: 0,
        draft: true,
        locale: 'es',
        trash: true,
        where: { id: { equals: page.id } },
      })
      const versionsAfterFolder = await payload.db.findVersions({
        collection: localizedPagesSlug,
        locale: 'all',
        pagination: false,
        where: { parent: { equals: page.id } },
      })
      expect(storedAfter.docs).toHaveLength(expectedRemaining)
      expect(childAfter.docs).toHaveLength(expectedRemaining)
      expect(draftAfter.docs).toHaveLength(expectedRemaining)
      expect(Boolean(storedAfter.docs[0]?.deletedAt)).toBe(operation === 'trash')
      expect(Boolean(childAfter.docs[0]?.deletedAt)).toBe(operation === 'trash')
      expect(draftAfter.docs[0]?._status).toBe(operation === 'trash' ? 'draft' : undefined)
      expect(draftAfter.docs[0]?.title).toBe(operation === 'trash' ? 'Draft title' : undefined)
      expect(draftAfter.docs[0]?.[folderFieldName]).toBe(
        operation === 'trash' ? draftFolder.id : undefined,
      )
      expect(versionsAfterFolder.docs.length > 0).toBe(operation === 'trash')
      expect(versionsAfterFolder.docs.find(({ latest }) => latest)?.version._status).toEqual(
        operation === 'trash'
          ? versionsAfter.docs.find(({ latest }) => latest)?.version._status
          : undefined,
      )
    })
  }

  test('should trash a page assigned to a folder only in its latest draft', async ({ payload }) => {
    const publishedFolder = await payload.create({
      collection: foldersSlug,
      data: { title: 'Published folder' },
    })
    const draftFolder = await payload.create({
      collection: foldersSlug,
      data: { title: 'Draft folder' },
    })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: {
        _status: 'published',
        [folderFieldName]: publishedFolder.id,
        title: 'Published page',
      },
    })
    await payload.update({
      id: page.id,
      collection: localizedPagesSlug,
      data: { [folderFieldName]: draftFolder.id, title: 'Pending page' },
      draft: true,
    })

    await payload.update({
      id: draftFolder.id,
      collection: foldersSlug,
      data: { deletedAt: new Date().toISOString() },
    })

    await expect(
      payload.findByID({ id: page.id, collection: localizedPagesSlug }),
    ).rejects.toThrow()
    const stored = await payload.findByID({
      id: page.id,
      collection: localizedPagesSlug,
      depth: 0,
      trash: true,
    })
    const pending = await payload.findByID({
      id: page.id,
      collection: localizedPagesSlug,
      depth: 0,
      draft: true,
      trash: true,
    })
    expect(stored[folderFieldName]).toBe(draftFolder.id)
    expect(pending[folderFieldName]).toBe(draftFolder.id)
    expect(stored.deletedAt).toBeTruthy()
    expect(pending.deletedAt).toBeTruthy()
  })

  test('permanently deletes assigned pages when deleting a folder', async ({ payload }) => {
    const folder = await payload.create({ collection: foldersSlug, data: { title: 'Old folder' } })
    const page = await payload.create({
      collection: localizedPagesSlug,
      data: { [folderFieldName]: folder.id, title: 'About page' },
    })
    const childPage = await payload.create({
      collection: localizedPagesSlug,
      data: { parent: page.id, title: 'Details page' },
    })

    await payload.delete({
      collection: foldersSlug,
      id: folder.id,
    })

    await expect(
      payload.findByID({ collection: localizedPagesSlug, id: page.id, trash: true }),
    ).rejects.toThrow()
    await expect(
      payload.findByID({ collection: localizedPagesSlug, id: childPage.id, trash: true }),
    ).rejects.toThrow()
  })
})
