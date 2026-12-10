import type { SelectType } from 'payload'

import { ConfigProvider, UploadHandlersProvider, useUploadHandlers } from '@payloadcms/ui'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { createClientConfig, getLocalI18n } from 'payload'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, vi } from 'vitest'

import { withBrowserFetch } from '../__helpers/int/uploadSessions.js'
import { test } from '../__helpers/int/vitest.js'
import { isolateTestStorage } from './isolateTestStorage.js'

const collection = 'localized-media'
const image = path.resolve(import.meta.dirname, '../uploads/image.png')
const pdf = path.resolve(import.meta.dirname, '../uploads/test-pdf.pdf')

test.suite('Localized uploads', { config: './config.ts' }, () => {
  isolateTestStorage()

  test('reuses the default locale session when retrying an upload without a locale', async ({
    payload,
    restClient,
  }) => {
    const collectionSlug = 'localized-cloud-variants'
    const config = createClientConfig({
      config: payload.config,
      i18n: await getLocalI18n({ config: payload.config, language: 'en' }),
      importMap: payload.importMap,
      user: true,
    })
    const { upload } = config.collections.find(({ slug }) => slug === collectionSlug)!
    upload.transfer = { multipartThreshold: 1 }
    upload.uploadInstructions.useInAdmin = true
    config.serverURL = ''
    const file = new File(['1234'], 'retry.png', { type: 'image/png' })
    const handler =
      Promise.withResolvers<ReturnType<typeof useUploadHandlers>['getUploadHandler']>()
    function Consumer() {
      handler.resolve(useUploadHandlers().getUploadHandler)
      return null
    }
    renderToStaticMarkup(
      createElement(ConfigProvider, {
        config,
        children: createElement(UploadHandlersProvider, { children: createElement(Consumer) }),
      }),
    )
    const getHandler = await handler.promise
    await withBrowserFetch({
      restClient,
      onStoragePut: () => {},
      run: async () => {
        const uploadFile = (locale?: string) => getHandler({ collectionSlug, locale })!({ file })
        // The test adapter has no uploaded segments until storage completes.
        await expect(uploadFile()).rejects.toThrow('Upload is incomplete')
        const sessions = await payload.find({
          collection: 'payload-upload-sessions',
          overrideAccess: true,
        })
        expect(sessions.docs).toHaveLength(1)
        expect(sessions.docs[0]!.storage).toMatchObject({ locale: 'en' })
        await payload.update({
          collection: 'payload-upload-sessions',
          id: sessions.docs[0]!.id,
          overrideAccess: true,
          data: { storageCompletedAt: new Date().toISOString() },
        })
        expect((await uploadFile()).filename).toBe(file.name)
        expect(
          (await payload.count({ collection: 'payload-upload-sessions', overrideAccess: true }))
            .totalDocs,
        ).toBe(1)
        await expect(uploadFile('fr')).rejects.toThrow()
        const attempts = await payload.find({
          collection: 'payload-upload-sessions',
          overrideAccess: true,
        })
        expect(attempts.docs.map(({ storage }) => storage)).toEqual(
          expect.arrayContaining([expect.objectContaining({ locale: 'fr' })]),
        )
      },
    })
  })

  test('isolates aliased file mutations and ordinary GraphQL relationship reads', async ({
    payload,
    restClient,
  }) => {
    const related = await payload.create({
      collection: 'localized-unversioned',
      data: { caption: 'English' },
      filePath: image,
      locale: 'en',
    })
    await payload.update({
      collection: 'localized-unversioned',
      id: related.id,
      data: { caption: 'French' },
      locale: 'fr',
    })
    const doc = await payload.create({
      collection,
      data: { relatedMedia: related.id },
      filePath: image,
      locale: 'en',
    })
    await payload.update({ collection, id: doc.id, data: {}, filePath: pdf, locale: 'fr' })
    const {
      docs: [version],
    } = await payload.findVersions({
      collection,
      where: { parent: { equals: doc.id } },
      sort: '-updatedAt',
    })
    const id = JSON.stringify(doc.id)
    const operations = [
      'renamed: renameFileLocalizedMedia(id: ' + id + ', filename: "fr-file.pdf", locale: fr)',
      'restored: restoreFileVersionLocalizedMedia(id: ' +
        JSON.stringify(version!.id) +
        ', locale: fr)',
      'english: renameFileLocalizedMedia(id: ' + id + ', filename: "en-file.png")',
    ]
    const query =
      'mutation {' +
      operations.map((operation) => operation + ' { relatedMedia { caption } }').join(' ') +
      '}'
    const response = await restClient.GRAPHQL_POST({ body: JSON.stringify({ query }) })
    expect(await response.json()).toEqual({
      data: {
        renamed: { relatedMedia: { caption: 'French' } },
        restored: { relatedMedia: { caption: 'French' } },
        english: { relatedMedia: { caption: 'English' } },
      },
    })

    const read = await restClient.GRAPHQL_POST({
      body: JSON.stringify({
        query: `query { LocalizedMedia(id: ${id}, locale: fr) { relatedMedia { caption } } }`,
      }),
    })
    expect(await read.json()).toEqual({
      data: { LocalizedMedia: { relatedMedia: { caption: 'French' } } },
    })
  })

  test('passes ordinary localized values to the thumbnail callback', async ({ payload }) => {
    const collection = 'localized-unversioned'
    const upload = payload.collections[collection].config.upload
    const original = upload.adminThumbnail
    try {
      upload.adminThumbnail = ({ doc }) =>
        typeof doc.caption === 'string' ? '/thumb/' + doc.caption : null
      const doc = await payload.create({
        collection,
        data: { caption: 'English' },
        filePath: image,
        locale: 'en',
      })
      await payload.update({
        collection,
        id: doc.id,
        data: { caption: 'French' },
        filePath: pdf,
        locale: 'fr',
      })
      const read = { collection, id: doc.id, select: { thumbnailURL: true } } as const
      expect((await payload.findByID({ ...read, locale: 'fr' })).thumbnailURL).toBe('/thumb/French')
      expect((await payload.findByID({ ...read, locale: 'all' })).thumbnailURL).toEqual({
        en: '/thumb/English',
        fr: '/thumb/French',
      })
    } finally {
      upload.adminThumbnail = original
    }
  })

  test('writes custom metadata supplied with a localized file', async ({ payload }) => {
    const collection = 'localized-restore-media'
    const doc = await payload.create({ collection, data: { credit: 'First' }, filePath: image })
    const replace = (data: { credit?: string }) =>
      payload.update({ collection, id: doc.id, data, filePath: image })
    expect(doc.credit).toBe('First')
    expect((await replace({ credit: 'Second' })).credit).toBe('Second')
    expect((await replace({})).credit ?? null).toBeNull()
  })

  test('keeps the copied file metadata when duplicating with document overrides', async ({
    payload,
  }) => {
    const original = await payload.create({ collection, data: {}, filePath: image })
    const copy = await payload.duplicate({
      collection,
      id: original.id,
      data: { caption: 'New caption', filesize: 0, mimeType: 'application/octet-stream' },
    })
    const saved = await payload.findByID({ collection, id: copy.id })
    expect(saved).toMatchObject({
      caption: 'New caption',
      filesize: original.filesize,
      mimeType: original.mimeType,
    })
  })

  test('requires a file when publishing a duplicate of a fileless draft', async ({ payload }) => {
    const collection = 'localized-drafts'
    const draft = await payload.create({ collection, data: {}, draft: true, locale: 'en' })
    await expect(
      payload.duplicate({
        collection,
        id: draft.id,
        locale: 'en',
        draft: false,
        data: { _status: 'published' },
      }),
    ).rejects.toMatchObject({ status: 400, name: 'MissingFile' })
  })

  test('resolves file metadata when a draft replaces supplied data', async ({ payload }) => {
    const collection = 'localized-drafts'
    const doc = await payload.create({
      collection,
      data: { _status: 'published' },
      filePath: image,
    })
    await payload.update({ id: doc.id, collection, data: { caption: 'draft' }, draft: true })
    const result = await payload.findByID({
      collection,
      id: doc.id,
      data: { ...doc },
      draft: true,
      select: { caption: true, url: true, mimeType: true },
    })
    expect(result).toEqual({ id: doc.id, caption: 'draft', mimeType: 'image/png', url: doc.url })
  })

  test('returns selected file metadata after deleting by ID', async ({ payload }) => {
    const doc = await payload.create({ collection, data: {}, filePath: image })
    const deleted = await payload.delete({ collection, id: doc.id, select: { mimeType: true } })
    expect(deleted).toEqual({ id: doc.id, mimeType: 'image/png' })
  })

  test('preserves other fields when excluding file or version properties', async ({ payload }) => {
    const doc = await payload.create({ collection, data: { caption: 'Keep me' }, filePath: image })
    const select = { url: false } as const
    const item = await payload.findByID({ collection, id: doc.id, select })
    const list = await payload.find({ collection, select })
    for (const result of [item, list.docs[0]]) {
      expect.soft(result).toMatchObject({ caption: 'Keep me', filename: doc.filename })
      expect.soft(result).not.toHaveProperty('url')
    }
    const projections: SelectType[] = [{ parent: false }, { version: { url: false } }]
    for (const versionSelect of projections) {
      const versions = await payload.findVersions({
        collection,
        overrideAccess: false,
        select: versionSelect,
      })
      expect
        .soft(versions.docs[0]?.version)
        .toMatchObject({ caption: 'Keep me', filename: doc.filename })
      const excludedPath = 'parent' in versionSelect ? 'parent' : 'version.url'
      expect.soft(versions.docs[0]).not.toHaveProperty(excludedPath)
    }
  })

  test('removes the French file from two documents and preserves both English files', async ({
    payload,
  }) => {
    const collection = 'localized-unversioned'
    const createBilingualUpload = async (filePath: string) => {
      const english = await payload.create({ collection, data: {}, filePath, locale: 'en' })
      const french = await payload.update({
        collection,
        id: english.id,
        data: {},
        filePath: pdf,
        locale: 'fr',
      })
      expect(french.filename).toEqual(expect.any(String))
      return english
    }
    const documents = [await createBilingualUpload(image), await createBilingualUpload(pdf)]

    for (const { id } of documents) {
      await payload.update({
        collection,
        id,
        data: { filename: null },
        locale: 'fr',
        overrideAccess: false,
      })
    }
    for (const { id, filename } of documents) {
      const read = { collection, id, fallbackLocale: false } as const
      expect((await payload.findByID({ ...read, locale: 'fr' })).filename ?? null).toBeNull()
      expect((await payload.findByID({ ...read, locale: 'en' })).filename).toBe(filename)
    }
  })

  test.options(
    'allows MongoDB to clear individual filename paths and keeps populated filenames unique',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-unversioned'
      const first = await payload.create({ collection, data: {}, filePath: image, locale: 'fr' })
      const second = await payload.create({ collection, data: {}, filePath: pdf, locale: 'fr' })
      const setFilename = (id: typeof first.id, filename: null | string) =>
        payload.db.updateOne({ collection, id, data: { $set: { 'filename.fr': filename } } })
      await expect(setFilename(second.id, first.filename!)).rejects.toMatchObject({
        data: { errors: [{ path: 'filename.fr', message: 'Value must be unique' }] },
      })
      for (const { id } of [first, second]) {
        await setFilename(id, null)
        const cleared = await payload.findByID({
          collection,
          id,
          locale: 'fr',
          fallbackLocale: false,
        })
        expect(cleared.filename ?? null).toBeNull()
      }
    },
  )

  for (const api of ['Local', 'REST', 'GraphQL'] as const) {
    test(`preserves recoverable history when an empty locale removal is retried through ${api}`, async ({
      payload,
      restClient,
    }) => {
      const english = await payload.create({
        collection,
        data: { location: [1, 2] },
        filePath: image,
        locale: 'en',
      })
      const options = { collection, id: english.id, locale: 'fr' } as const
      const versions = async () =>
        (
          await payload.findVersions({
            collection,
            sort: '-updatedAt',
            where: { parent: { equals: english.id } },
          })
        ).docs
      const remove = async () => {
        if (api === 'Local') {
          return (await payload.update({ ...options, data: { filename: null } })).id
        }
        if (api === 'REST') {
          const response = await restClient.PATCH(`/${collection}/${english.id}?locale=fr`, {
            body: JSON.stringify({ filename: null }),
          })
          return (await response.json()).doc?.id
        }
        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({
            query: `mutation { updateLocalizedMedia(id: ${JSON.stringify(english.id)}, locale: fr, data: { filename: null }) { id } }`,
          }),
        })
        return (await response.json()).data?.updateLocalizedMedia?.id
      }
      await payload.update({ ...options, data: {}, filePath: pdf })
      const [source] = await versions()
      expect(await remove()).toBe(english.id)
      const afterRemoval = await payload.findByID({ ...options, fallbackLocale: false })
      expect(afterRemoval.filename).toBeFalsy()
      expect(afterRemoval.location).toEqual([1, 2])
      const retained = (await versions()).map(({ id }) => id)
      expect(retained).toHaveLength(3)
      const directory = payload.collections[collection].config.upload.staticDir!
      const storedFiles = (await readdir(directory)).sort()
      for (let retry = 0; retry < 5; retry++) {
        expect(await remove()).toBe(english.id)
      }
      expect((await versions()).map(({ id }) => id)).toEqual(retained)
      expect((await readdir(directory)).sort()).toEqual(storedFiles)
      expect((await payload.findByID(options)).updatedAt).toBe(afterRemoval.updatedAt)
      const historical = await payload.findVersionByID({ collection, id: source!.id, locale: 'fr' })
      const url = new URL(historical.version.url!, 'http://localhost')
      const download = await restClient.GET(`/${url.pathname.split('/api/')[1]}${url.search}`)
      expect(download.status).toBe(200)
      expect(Buffer.from(await download.arrayBuffer())).toEqual(await readFile(pdf))
      const edited = await payload.update({
        ...options,
        data: { caption: 'New caption', filename: null },
      })
      expect(edited.caption).toBe('New caption')
      expect(await versions()).toHaveLength(4)
      await payload.restoreFileVersion({ collection, id: source!.id, locale: 'fr' })
      expect((await payload.findByID(options)).mimeType).toBe('application/pdf')
      expect((await payload.findByID({ ...options, locale: 'en' })).filename).toBe(english.filename)
    })
  }

  test('bulk removal creates a version only for documents that lose a file', async ({
    payload,
  }) => {
    const empty = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    const populated = await payload.create({ collection, data: {}, filePath: pdf, locale: 'fr' })
    const result = await payload.update({
      collection,
      data: { filename: null },
      locale: 'fr',
      fallbackLocale: false,
      where: { id: { in: [empty.id, populated.id] } },
    })
    expect(result.errors).toEqual([])
    expect(result.docs).toHaveLength(2)
    expect(result.docs.every((doc) => !doc.filename)).toBe(true)
    for (const [id, count] of [
      [empty.id, 1],
      [populated.id, 2],
    ] as const) {
      expect(
        (await payload.findVersions({ collection, where: { parent: { equals: id } } })).totalDocs,
      ).toBe(count)
    }
  })

  test('saves submitted metadata even when its display value already matches', async ({
    payload,
  }) => {
    const { id } = await payload.create({
      collection,
      data: { caption: 'before' },
      filePath: image,
      locale: 'en',
    })
    const caption = payload.collections[collection].config.flattenedFields.find(
      (field) => field.name === 'caption',
    )
    if (caption?.type !== 'text') {
      throw new Error('Expected the caption text field')
    }
    const hooks = caption.hooks
    try {
      caption.hooks = { ...hooks, afterRead: [() => 'display value'] }
      await payload.update({
        id,
        collection,
        data: { caption: 'display value', filename: null },
        locale: 'fr',
      })
    } finally {
      caption.hooks = hooks
    }
    expect((await payload.findByID({ id, collection })).caption).toBe('display value')
  })

  test('keeps hook changes and publication when the file locale is already empty', async ({
    payload,
  }) => {
    const slug = 'localized-drafts'
    const english = await payload.create({
      collection: slug,
      data: { _status: 'published' },
      filePath: image,
      locale: 'en',
    })
    const options = { collection: slug, id: english.id, locale: 'fr' } as const
    const versions = () =>
      payload.findVersions({ collection: slug, where: { parent: { equals: english.id } } })
    const config = payload.collections[slug].config
    const beforeChange = config.hooks.beforeChange
    try {
      config.hooks.beforeChange = [
        ...beforeChange,
        ({ data }) => ({ ...data, caption: 'From hook' }),
      ]
      const draft = await payload.update({ ...options, data: { filename: null }, draft: true })
      expect(draft).toMatchObject({ _status: 'draft', caption: 'From hook' })
      config.hooks.beforeChange = beforeChange
      const retained = (await versions()).docs.map(({ id }) => id)
      for (const autosave of [false, true]) {
        const retried = await payload.update({
          ...options,
          autosave,
          data: { filename: null },
          draft: true,
        })
        expect(retried.updatedAt).toBe(draft.updatedAt)
      }
      expect((await versions()).docs.map(({ id }) => id)).toEqual(retained)
      config.hooks.beforeChange = [
        ...beforeChange,
        ({ data }) => ({ ...data, caption: 'Changed by hook' }),
      ]
      await payload.update({ ...options, data: { filename: null }, draft: true })
      expect((await versions()).totalDocs).toBe(retained.length + 1)
      config.hooks.beforeChange = beforeChange
      await payload.update({ ...options, data: { _status: 'published', filename: null } })
      expect(await payload.findByID(options)).toMatchObject({
        _status: 'published',
        caption: 'Changed by hook',
      })
    } finally {
      config.hooks.beforeChange = beforeChange
    }
  })

  test('saves a write hook change when an empty file removal matches a read hook value', async ({
    payload,
  }) => {
    const { id } = await payload.create({
      collection,
      data: { caption: 'stored caption' },
      filePath: image,
      locale: 'en',
    })
    const config = payload.collections[collection].config
    const caption = config.flattenedFields.find((field) => field.name === 'caption')
    if (caption?.type !== 'text') {
      throw new Error('Expected the caption text field')
    }
    const fieldHooks = caption.hooks
    const beforeChange = config.hooks.beforeChange
    const versions = () => payload.findVersions({ collection, where: { parent: { equals: id } } })
    const count = (await versions()).totalDocs
    const retry = () => payload.update({ collection, id, data: { filename: null }, locale: 'fr' })
    try {
      caption.hooks = { ...fieldHooks, afterRead: [() => 'display caption'] }
      config.hooks.beforeChange = [
        ...beforeChange,
        ({ data }) => ({ ...data, caption: 'display caption' }),
      ]
      await retry()
      const stored = await payload.db.findOne<{ caption?: null | string; id: typeof id }>({
        collection,
        where: { id: { equals: id } },
      })
      expect(stored?.caption).toBe('display caption')
      expect((await versions()).totalDocs).toBe(count + 1)
      await retry()
      expect((await versions()).totalDocs).toBe(count + 1)
    } finally {
      caption.hooks = fieldHooks
      config.hooks.beforeChange = beforeChange
    }
  })

  test('localizes the original and variants once at the group boundary', ({ payload }) => {
    const fields = payload.collections[collection].config.flattenedFields
    const original = fields.find(({ name }) => name === 'original')
    const variants = fields.find(({ name }) => name === 'variants')
    expect(original?.localized).toBe(true)
    expect(variants?.localized).toBe(true)
    for (const group of [original, variants]) {
      if (group?.type !== 'group') {
        throw new Error('Expected a generated upload group')
      }
      expect(
        group.flattenedFields.filter((field) => field.localized).map(({ name }) => name),
      ).toEqual([])
    }
  })
  test('treats a malformed filename as a missing file', async ({ payload }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    const config = payload.collections[collection].config
    const hooks = config.hooks.beforeRead
    try {
      config.hooks.beforeRead = [
        ({ doc }) => ({
          ...doc,
          filename: { ...doc.filename, fr: { invalid: true } },
          width: { ...doc.width, fr: 999 },
        }),
      ]
      const exact = await payload.findByID({
        collection,
        id: en.id,
        locale: 'fr',
        fallbackLocale: false,
      })
      expect(exact.filename).toBeFalsy()
      expect(exact.width).toBeFalsy()
      expect((await payload.findByID({ collection, id: en.id, locale: 'de' })).filename).toBe(
        en.filename,
      )
    } finally {
      config.hooks.beforeRead = hooks
      await payload.delete({ collection, id: en.id })
    }
  })

  test('checks every source locale before duplicating any stored object', async ({ payload }) => {
    const collection = 'localized-prefix-media'
    const config = payload.collections[collection].config
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    await payload.update({ collection, id: en.id, data: {}, filePath: pdf, locale: 'fr' })
    const originalAccess = config.access.read
    const copies = vi.spyOn(config.upload.fileOperations!, 'copy')
    try {
      config.access.read = ({ req }) => req.locale !== 'fr'
      await expect(
        payload.duplicate({ collection, id: en.id, locale: 'en', overrideAccess: false }),
      ).rejects.toMatchObject({ status: 403 })
      expect(copies).not.toHaveBeenCalled()
    } finally {
      copies.mockRestore()
      config.access.read = originalAccess
      await payload.delete({ collection, id: en.id })
    }
  })
  test('resolves a page of fallback files in one document query and preserves storage on a caption edit', async ({
    payload,
  }) => {
    const ids: (number | string)[] = []
    const directory = payload.collections[collection].config.upload.staticDir!
    try {
      for (let i = 0; i < 4; i++) {
        ids.push((await payload.create({ collection, data: {}, filePath: image, locale: 'fr' })).id)
      }
      const before = (await readdir(directory)).sort()
      await payload.update({ id: ids[0]!, collection, data: { caption: 'updated' }, locale: 'de' })
      expect((await readdir(directory)).sort()).toEqual(before)
      const find = vi.spyOn(payload.db, 'find')
      const findOne = vi.spyOn(payload.db, 'findOne')
      const versions = vi.spyOn(payload.db, 'findVersions')
      try {
        for (const limit of [1, 4]) {
          find.mockClear()
          const page = await payload.find({
            collection,
            depth: 0,
            limit,
            locale: 'de',
            select: { filename: true },
          })
          expect(page.docs).toHaveLength(limit)
          expect(page.docs.every((doc) => typeof doc.filename === 'string')).toBe(true)
          expect(find).toHaveBeenCalledTimes(1)
          const select = find.mock.calls[0]![0].select
          expect(select).toMatchObject({ filename: true })
          expect(select).not.toHaveProperty('variants')
          expect(select).not.toHaveProperty('_transforms')
          expect(findOne).not.toHaveBeenCalled()
          expect(versions).not.toHaveBeenCalled()
        }
      } finally {
        find.mockRestore()
        findOne.mockRestore()
        versions.mockRestore()
      }
    } finally {
      await payload.delete({ collection, where: { id: { in: ids } } })
    }
  })
  test('selects an entire file by locale and falls back as a group', async ({ payload }) => {
    const en = await payload.create({
      collection,
      data: { caption: 'shared' },
      filePath: image,
      locale: 'en',
    })
    try {
      const fr = await payload.update({
        id: en.id,
        collection,
        data: {},
        filePath: pdf,
        locale: 'fr',
      })
      expect(fr.mimeType).toBe('application/pdf')
      const current = await payload.findByID({ id: en.id, collection, locale: 'en' })
      expect(current.filename).toBe(en.filename)
      expect(current.variants?.card?.filename).toBeTruthy()
      const fallback = await payload.findByID({ id: en.id, collection, locale: 'de' })
      expect(fallback.filename).toBe(fr.filename)
      expect(fallback.width).toBeFalsy()
      expect(fallback.variants?.card?.filename).toBeFalsy()
      expect(fallback.url).toBe(fr.url)
      const empty = await payload.findByID({
        id: en.id,
        collection,
        locale: 'de',
        fallbackLocale: false,
      })
      expect(empty.filename).toBeFalsy()
      const selected = await payload.findByID({
        id: en.id,
        collection,
        locale: 'en',
        select: { width: true },
      })
      expect(selected.width).toBe(en.width)
      expect(selected).not.toHaveProperty('filename')
      const all = await payload.findByID({ id: en.id, collection, locale: 'all' })
      expect(all.filename).toMatchObject({ en: en.filename, fr: fr.filename })
      expect(all.url).toMatchObject({ en: en.url, fr: fr.url })
      await payload.update({
        id: en.id,
        collection,
        data: { filename: null },
        locale: 'fr',
        overrideAccess: false,
      })
      expect((await payload.findByID({ id: en.id, collection, locale: 'fr' })).filename).toBe(
        en.filename,
      )
    } finally {
      await payload.delete({ id: en.id, collection })
    }
  })

  test('shares file replacement, rename and version restore when only project localization is enabled', async ({
    payload,
  }) => {
    const collection = 'shared-media'
    const directory = payload.collections[collection].config.upload.staticDir!
    const shared = await payload.create({
      collection,
      data: {},
      filePath: image,
      locale: 'fr',
    })
    try {
      const document = { id: shared.id, collection } as const
      expect((await payload.findByID({ ...document, locale: 'all' })).filename).toBe(
        shared.filename,
      )
      const { docs } = await payload.findVersions({
        collection,
        limit: 1,
        where: { parent: { equals: shared.id } },
      })
      const replacement = await payload.update({
        ...document,
        data: {},
        filePath: pdf,
        locale: 'en',
      })
      expect((await payload.findByID({ ...document, locale: 'fr' })).filename).toBe(
        replacement.filename,
      )
      const renamed = await payload.renameFile({
        ...document,
        filename: 'shared.pdf',
        locale: 'fr',
      })
      expect((await payload.findByID({ ...document, locale: 'de' })).filename).toBe(
        renamed.filename,
      )
      expect(await readFile(path.join(directory, renamed.filename!))).toEqual(await readFile(pdf))
      const restored = await payload.restoreVersion({ collection, id: docs[0]!.id, locale: 'de' })
      expect((await payload.findByID({ ...document, locale: 'all' })).filename).toBe(
        restored.filename,
      )
      expect(await readFile(path.join(directory, restored.filename!))).toEqual(
        await readFile(image),
      )
    } finally {
      await payload.delete({ collection, id: shared.id })
    }
    expect(await readdir(directory)).toEqual([])
  })

  test('uses the complete file for a projected URL through a list and a relationship', async ({
    payload,
    restClient,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    const link = await payload.create({
      collection: 'localized-links',
      data: { media: en.id },
      overrideAccess: true,
    })
    try {
      const query = { collection, locale: 'de', select: { url: true } } as const
      const current = await payload.find({ ...query, where: { id: { equals: en.id } } })
      expect(current.docs).toEqual([{ id: en.id, url: en.url }])
      const populated = await payload.findByID({
        id: link.id,
        collection: 'localized-links',
        depth: 1,
        locale: 'de',
        overrideAccess: true,
        populate: { [collection]: { url: true } },
      })
      expect(populated.media).toEqual({ id: en.id, url: en.url })
      const response = await restClient.GRAPHQL_POST({
        body: JSON.stringify({
          query: `query { LocalizedMedia(id: ${JSON.stringify(en.id)}, locale: de, select: true) { url } }`,
        }),
      })
      expect(await response.json()).toMatchObject({ data: { LocalizedMedia: { url: en.url } } })
      expect(await payload.findByID({ ...query, id: en.id, locale: 'all' })).toEqual({
        id: en.id,
        url: { en: en.url },
      })
    } finally {
      await payload.delete({ collection: 'localized-links', id: link.id, overrideAccess: true })
      await payload.delete({ id: en.id, collection })
    }
  })

  test('rejects an unknown REST locale before it can remove the default file', async ({
    payload,
    restClient,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    try {
      const invalid = await restClient.PATCH(`/${collection}/${en.id}?locale=unknown`, {
        body: JSON.stringify({ filename: null }),
      })
      expect(invalid.status).toBe(400)
      expect((await payload.findByID({ collection, id: en.id, locale: 'en' })).filename).toBe(
        en.filename,
      )
    } finally {
      await payload.delete({ id: en.id, collection })
    }
  })

  test('runs projected file hooks and field access in the file locale and ordinary hooks in the requested locale', async ({
    payload,
  }) => {
    const en = await payload.create({
      collection,
      data: { caption: 'shared' },
      filePath: image,
      locale: 'en',
    })
    const fields = payload.collections[collection].config.flattenedFields
    const url = fields.find((field) => field.name === 'url')!
    const caption = fields.find((field) => field.name === 'caption')!
    if (url.type !== 'text' || caption.type !== 'text') {
      throw new Error('Expected the URL and caption text fields')
    }
    const originalHooks = url.hooks
    const originalAccess = url.access
    const originalCaption = caption.hooks
    try {
      url.hooks = {
        ...url.hooks,
        afterRead: [
          async ({ originalDoc, req }) => {
            await Promise.resolve()
            return `${req.locale}/${originalDoc.filename}`
          },
        ],
      }
      url.access = { ...url.access, read: ({ req }) => req.locale === 'en' }
      caption.hooks = {
        ...caption.hooks,
        afterRead: [({ req, value }) => `${req.locale}/${value}`],
      }
      const projected = await payload.findByID({
        id: en.id,
        collection,
        locale: 'de',
        overrideAccess: false,
        select: { caption: true, url: true },
      })
      expect(projected).toEqual({ id: en.id, caption: 'de/shared', url: `en/${en.filename}` })
      expect(
        await payload.findByID({ id: en.id, collection, locale: 'all', select: { url: true } }),
      ).toEqual({ id: en.id, url: { en: `en/${en.filename}` } })
    } finally {
      url.hooks = originalHooks
      url.access = originalAccess
      caption.hooks = originalCaption
      await payload.delete({ id: en.id, collection })
    }
  })

  test('accepts a replacement after an explicit removal and rejects a conflicting removal', async ({
    payload,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    const edit = { id: en.id, collection, locale: 'fr', overrideAccess: false } as const
    try {
      await payload.update({ ...edit, data: {}, filePath: pdf })
      await payload.update({ ...edit, data: { filename: null } })
      await payload.update({ ...edit, data: { caption: 'after removal' } })
      const fr = await payload.update({ ...edit, data: {}, filePath: pdf })
      expect(fr.mimeType).toBe('application/pdf')
      await expect(
        payload.update({ ...edit, data: { filename: null }, filePath: image }),
      ).rejects.toMatchObject({ status: 400 })
      expect((await payload.findByID({ ...edit, fallbackLocale: false })).filename).toBe(
        fr.filename,
      )
    } finally {
      await payload.delete({ id: en.id, collection })
    }
  })

  test('requires permission to change the whole file before replacing, renaming or removing it', async ({
    payload,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    const edit = { id: en.id, collection, locale: 'en', overrideAccess: false } as const
    const field = payload.collections[collection].config.flattenedFields.find(
      ({ name }) => name === 'filename',
    )!
    const access = field.access
    try {
      field.access = { ...access, update: () => false }
      await expect(payload.update({ ...edit, data: {}, filePath: pdf })).rejects.toMatchObject({
        status: 403,
      })
      await expect(
        payload.renameFile({ ...edit, filename: 'forbidden.png' }),
      ).rejects.toMatchObject({ status: 403 })
      await expect(payload.update({ ...edit, data: { filename: null } })).rejects.toMatchObject({
        status: 403,
      })
      expect((await payload.findByID(edit)).filename).toBe(en.filename)
      expect(
        await readFile(
          path.join(payload.collections[collection].config.upload.staticDir!, en.filename!),
        ),
      ).toEqual(await readFile(image))
    } finally {
      field.access = access
      await payload.delete({ id: en.id, collection })
    }
  })

  test('renames a French file through GraphQL and reads it through REST', async ({
    payload,
    restClient,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    try {
      await payload.update({ id: en.id, collection, data: {}, filePath: pdf, locale: 'fr' })
      const response = await restClient.GRAPHQL_POST({
        body: JSON.stringify({
          query: `mutation { renameFileLocalizedMedia(id: ${JSON.stringify(en.id)}, filename: "fr-renamed.pdf", locale: fr) { filename } }`,
        }),
      })
      expect(await response.json()).toMatchObject({
        data: { renameFileLocalizedMedia: { filename: 'fr-renamed.pdf' } },
      })
      const fr = await restClient.GET(`/${collection}/${en.id}?locale=fr&fallback-locale=none`)
      expect(await fr.json()).toMatchObject({ filename: 'fr-renamed.pdf' })
      expect((await payload.findByID({ id: en.id, collection, locale: 'en' })).filename).toBe(
        en.filename,
      )
    } finally {
      await payload.delete({ id: en.id, collection })
    }
  })

  test('evaluates filename restrictions for rename in the requested locale', async ({
    payload,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    const config = payload.collections[collection].config
    const originalAccess = config.access.update
    try {
      const fr = await payload.update({
        collection,
        id: en.id,
        data: {},
        filePath: pdf,
        locale: 'fr',
      })
      config.access.update = () => ({ filename: { equals: en.filename } })
      const rename = () =>
        payload.renameFile({
          id: en.id,
          collection,
          filename: 'fr-permitted.pdf',
          locale: 'fr',
          overrideAccess: false,
        })
      await expect(rename()).rejects.toMatchObject({ status: 403 })
      config.access.update = () => ({ filename: { equals: fr.filename } })
      await expect(rename()).resolves.toMatchObject({ filename: 'fr-permitted.pdf' })
    } finally {
      config.access.update = originalAccess
      await payload.delete({ collection, id: en.id })
    }
  })

  test('duplicates all file locales independently and renames only the requested locale', async ({
    payload,
  }) => {
    const en = await payload.create({
      collection,
      data: { caption: 'hello' },
      filePath: image,
      locale: 'en',
    })
    const fr = await payload.update({
      id: en.id,
      collection,
      data: {},
      filePath: pdf,
      locale: 'fr',
    })
    const duplicate = await payload.duplicate({
      collection,
      id: en.id,
      locale: 'en',
      selectedLocales: ['en'],
    })
    try {
      const duplicatedFrench = await payload.findByID({
        collection,
        id: duplicate.id,
        locale: 'fr',
        fallbackLocale: false,
      })
      expect(duplicatedFrench.mimeType).toBe('application/pdf')
      expect(duplicatedFrench.filename).not.toBe(fr.filename)
      const bytes = await readFile(
        path.join(
          payload.collections[collection].config.upload.staticDir!,
          duplicatedFrench.filename!,
        ),
      )
      expect(bytes).toEqual(await readFile(pdf))
      const renamed = await payload.renameFile({
        collection,
        id: en.id,
        locale: 'fr',
        filename: 'renamed-french.pdf',
      })
      expect(renamed.filename).toBe('renamed-french.pdf')
      expect((await payload.findByID({ collection, id: en.id, locale: 'en' })).filename).toBe(
        en.filename,
      )
    } finally {
      await payload.delete({ collection, id: en.id })
      await payload.delete({ collection, id: duplicate.id })
    }
  })
})
