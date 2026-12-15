/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createPayloadRequest } from 'payload'
import * as qs from 'qs-esm'
import sharp from 'sharp'
import { expect, onTestFinished, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { isolateTestStorage } from './isolateTestStorage.js'
import { restoreCases } from './restoreCases.js'
import { seedLocalizedUploadHistory } from './seedLocalizedUploadHistory.js'

type FileSlice = {
  filename?: null | string
  id?: number | string
  original?: { filename?: null | string } | null
  variants?: { card?: { filename?: null | string } | null } | null
}

const collection = 'localized-media'

async function imageFile({ name, red }: { name: string; red: number }) {
  const data = await sharp({
    create: { background: { b: 0, g: 0, r: red }, channels: 3, height: 256, width: 256 },
  })
    .png()
    .toBuffer()
  return { name: name + '.png', data, mimetype: 'image/png', size: data.length }
}

function storedFilenames(doc: FileSlice) {
  return [doc.filename, doc.original?.filename, doc.variants?.card?.filename].filter(
    (filename): filename is string => typeof filename === 'string',
  )
}

test.suite('Localized upload versions', { config: './config.ts' }, () => {
  isolateTestStorage()

  test.afterEach(() => {
    vi.restoreAllMocks()
  })

  test.options(
    'removes only the failed restore copies when the caller commits',
    { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
    async ({ onTestFinished, payload }) => {
      const source = await payload.create({
        collection,
        data: {},
        file: await imageFile({ name: 'restore-source', red: 55 }),
        locale: 'fr',
      })
      const {
        docs: [version],
      } = await payload.findVersions({ collection, where: { parent: { equals: source.id } } })
      const transactionID = await payload.db.beginTransaction()
      if (!transactionID) {
        throw new Error('Expected a transaction')
      }
      onTestFinished(() => payload.db.rollbackTransaction(transactionID))
      const req = { transactionID }
      const earlier = await payload.create({
        collection,
        data: {},
        file: await imageFile({ name: 'earlier', red: 90 }),
        req,
      })
      const { hooks, upload } = payload.collections[collection].config
      const before = (await readdir(upload.staticDir!)).sort()
      const previous = hooks.beforeChange
      onTestFinished(() => {
        hooks.beforeChange = previous
      })
      hooks.beforeChange = [
        ...previous,
        () => {
          throw new Error('Rejected restored file')
        },
      ]
      await expect(
        payload.restoreFileVersion({ id: version!.id, collection, locale: 'fr', req }),
      ).rejects.toThrow('Rejected restored file')
      await payload.db.commitTransaction(transactionID)
      expect((await readdir(upload.staticDir!)).sort()).toEqual(before)
      expect((await payload.findByID({ collection, id: earlier.id })).filename).toBe(
        earlier.filename,
      )
    },
  )

  for (const [outcome, timing] of [
    ['commitTransaction', 'before'],
    ['commitTransaction', 'after'],
    ['rollbackTransaction', 'before'],
    ['rollbackTransaction', 'after'],
  ] as const) {
    test.options(
      `keeps only referenced restore files when the caller calls ${outcome} ${timing} the hook rejects`,
      { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
      async ({ onTestFinished, payload }) => {
        const historical = await imageFile({ name: 'historical', red: 11 })
        const current = await imageFile({ name: 'current', red: 77 })
        const doc = await payload.create({ collection, data: {}, file: historical, locale: 'en' })
        const {
          docs: [version],
        } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
        await payload.update({ id: doc.id, collection, data: {}, file: current, locale: 'en' })
        const { hooks, upload } = payload.collections[collection].config
        const before = (await readdir(upload.staticDir!)).sort()
        const previous = hooks.afterOperation
        const transactionID = await payload.db.beginTransaction()
        if (!transactionID) {
          throw new Error('Expected a transaction')
        }
        onTestFinished(async () => {
          hooks.afterOperation = previous
          await payload.db.rollbackTransaction(transactionID)
        })
        hooks.afterOperation = [
          ...previous,
          async ({ operation }) => {
            if (operation === 'restoreVersion') {
              if (timing === 'before') {
                await payload.db[outcome](transactionID)
              }
              throw new Error('Reject after restoring')
            }
          },
        ]
        await expect(
          payload.restoreFileVersion({
            id: version!.id,
            collection,
            locale: 'en',
            req: { transactionID },
          }),
        ).rejects.toThrow('Reject after restoring')
        if (timing === 'after') {
          await payload.db[outcome](transactionID)
        }
        if (outcome === 'rollbackTransaction') {
          expect((await readdir(upload.staticDir!)).sort()).toEqual(before)
        }
        const stored = await payload.findByID({ id: doc.id, collection, locale: 'en' })
        const bytes = await readFile(path.join(upload.staticDir!, stored.filename!))
        expect(bytes).toEqual(outcome === 'commitTransaction' ? historical.data : current.data)
      },
    )
  }

  test.options(
    'keeps earlier writes when a file restore fails in a caller-owned transaction',
    { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
    async ({ onTestFinished, payload }) => {
      const media = await payload.create({
        collection,
        data: {},
        file: await imageFile({ name: 'english-only', red: 10 }),
        locale: 'en',
      })
      const { docs } = await payload.findVersions({
        collection,
        where: { parent: { equals: media.id } },
      })
      const transactionID = await payload.db.beginTransaction()
      if (!transactionID) {
        throw new Error('Expected a transaction')
      }
      onTestFinished(() => payload.db.rollbackTransaction(transactionID))
      const req = { transactionID }
      const link = await payload.create({
        collection: 'localized-links',
        data: { media: media.id },
        overrideAccess: true,
        req,
      })

      await expect(
        payload.restoreFileVersion({ id: docs[0]!.id, collection, locale: 'fr', req }),
      ).rejects.toMatchObject({ status: 400 })
      await payload.db.commitTransaction(transactionID)

      const saved = await payload.findByID({
        id: link.id,
        collection: 'localized-links',
        depth: 0,
        disableErrors: true,
        overrideAccess: true,
      })
      expect(saved?.media).toBe(media.id)
    },
  )

  test('restores the stored file while preserving public version read hooks', async ({
    onTestFinished,
    payload,
  }) => {
    const file = await imageFile({ name: 'historical', red: 17 })
    const doc = await payload.create({ collection, data: {}, file, locale: 'fr' })
    const {
      docs: [version],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    await payload.update({
      id: doc.id,
      collection,
      data: {},
      file: await imageFile({ name: 'replacement', red: 88 }),
      locale: 'fr',
    })
    const hooks = payload.collections[collection].config.hooks
    const previous = hooks.afterOperation
    onTestFinished(() => {
      hooks.afterOperation = previous
    })
    let reads = 0
    hooks.afterOperation = [
      ...previous,
      ({ operation, result }) => {
        if (operation === 'findVersionByID' && 'filename' in result.version) {
          reads++
          result.version.filename = 'display-only.png'
        }
        return result
      },
    ]
    const args = { id: version!.id, collection, locale: 'fr', overrideAccess: false } as const
    const shown = await payload.findVersionByID(args)
    expect(shown.version.filename).toBe('display-only.png')
    const restored = await payload.restoreFileVersion(args)
    expect(reads).toBe(2)
    const bytes = await readFile(
      path.join(payload.collections[collection].config.upload.staticDir!, restored.filename!),
    )
    expect(bytes).toEqual(file.data)
  })

  for (const action of ['file restore', 'rename', 'empty file removal'] as const) {
    test(`preserves the stored caption during ${action} when a read hook formats it`, async ({
      payload,
    }) => {
      const { id } = await payload.create({
        collection,
        data: { caption: 'historical' },
        file: await imageFile({ name: 'original', red: 40 }),
        locale: 'en',
      })
      const versions = () => payload.findVersions({ collection, where: { parent: { equals: id } } })
      const [revision] = (await versions()).docs
      await payload.update({
        id,
        collection,
        data: { caption: 'current' },
        file: await imageFile({ name: 'replacement', red: 80 }),
        locale: 'en',
      })
      const count = (await versions()).totalDocs
      const caption = payload.collections[collection].config.flattenedFields.find(
        (field) => field.name === 'caption',
      )
      if (caption?.type !== 'text') {
        throw new Error('Expected the caption text field')
      }
      const { access, hooks } = caption
      onTestFinished(() => {
        caption.access = access
        caption.hooks = hooks
      })
      caption.access = { ...access, update: () => false }
      caption.hooks = { ...hooks, afterRead: [({ value }) => `display: ${value}`] }

      const options = { collection, overrideAccess: false } as const
      const result =
        action === 'file restore'
          ? await payload.restoreFileVersion({ ...options, id: revision!.id, locale: 'en' })
          : action === 'rename'
            ? await payload.renameFile({ ...options, id, filename: 'renamed.png', locale: 'en' })
            : await payload.update({ ...options, id, data: { filename: null }, locale: 'fr' })

      expect(await payload.db.findOne({ collection, where: { id: { equals: id } } })).toMatchObject(
        {
          caption: 'current',
        },
      )
      expect(result.caption).toBe('display: current')
      expect((await versions()).totalDocs).toBe(action === 'empty file removal' ? count : count + 1)
    })
  }

  test('restores a draft file without segmented uploads on adapters without a parent lock', async ({
    payload,
  }) => {
    const collection = 'localized-drafts'
    const original = await imageFile({ name: 'draft-source', red: 18 })
    const doc = await payload.create({
      collection,
      data: { _status: 'published' },
      file: original,
      locale: 'en',
    })
    const {
      docs: [source],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    await payload.update({
      id: doc.id,
      collection,
      data: {},
      draft: true,
      file: await imageFile({ name: 'draft-replacement', red: 19 }),
      locale: 'en',
    })
    const restored = await payload.restoreFileVersion({ collection, id: source!.id, locale: 'en' })
    expect(restored._status).toBe('draft')
    const bytes = await readFile(
      path.join(payload.collections[collection].config.upload.staticDir!, restored.filename!),
    )
    expect(bytes).toEqual(original.data)
  })

  test('renames only the requested locale through the SDK', async ({ payload, sdk }) => {
    const collection = 'localized-unversioned'
    const english = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'english', red: 10 }),
      locale: 'en',
    })
    await payload.update({
      collection,
      id: english.id,
      data: {},
      file: await imageFile({ name: 'french', red: 20 }),
      locale: 'fr',
    })

    const renamed = await sdk.renameFile({
      collection,
      id: english.id,
      filename: 'renamed-french.png',
      locale: 'fr',
    })

    expect(renamed.filename).toBe('renamed-french.png')
    const stored = await payload.findByID({ collection, id: english.id, locale: 'all' })
    expect(stored.filename).toEqual({ en: english.filename, fr: renamed.filename })
  })

  for (const operation of ['rename', 'bulk update'] as const) {
    test(`retains a French draft when publishing an English ${operation}`, async ({ payload }) => {
      const collection = 'localized-drafts'
      const { id } = await payload.create({
        collection,
        data: { _status: 'published' },
        file: await imageFile({ name: 'original-en', red: 10 }),
        locale: 'en',
      })
      const french = { id, collection, fallbackLocale: false, locale: 'fr' } as const
      const published = await payload.update({
        ...french,
        data: { _status: 'published' },
        file: await imageFile({ name: 'published-fr', red: 20 }),
      })
      const pending = await payload.update({
        ...french,
        data: {},
        draft: true,
        file: await imageFile({ name: 'pending-fr', red: 30 }),
      })

      if (operation === 'rename') {
        await payload.renameFile({ id, collection, filename: 'new-en.png', locale: 'en' })
      } else {
        await payload.update({
          collection,
          data: { _status: 'published' },
          file: await imageFile({ name: 'new-en', red: 40 }),
          locale: 'en',
          where: { id: { equals: id } },
        })
      }

      expect((await payload.findByID({ id, collection, locale: 'en' })).filename).toBe('new-en.png')
      expect((await payload.findByID(french)).filename).toBe(published.filename)
      expect(await payload.findByID({ ...french, draft: true })).toMatchObject({
        _status: 'draft',
        filename: pending.filename,
      })
    })
  }

  test('returns selected draft fields with a custom thumbnail', async ({ payload }) => {
    const collection = 'localized-drafts'
    const upload = payload.collections[collection].config.upload
    const previous = upload.adminThumbnail
    onTestFinished(() => {
      upload.adminThumbnail = previous
    })
    upload.adminThumbnail = ({ doc }) =>
      typeof doc.caption === 'string' ? '/thumb/' + doc.caption : null
    const doc = await payload.create({
      collection,
      data: { _status: 'published', caption: 'published' },
      file: await imageFile({ name: 'draft-thumbnail', red: 12 }),
    })
    await payload.update({
      collection,
      id: doc.id,
      data: { caption: 'draft' },
      draft: true,
    })
    const selected = await payload.findByID({
      collection,
      id: doc.id,
      draft: true,
      select: { caption: true, thumbnailURL: true, url: true },
    })
    expect(selected).toEqual({
      id: doc.id,
      caption: 'draft',
      thumbnailURL: '/thumb/draft',
      url: doc.url,
    })
  })

  for (const overrideAccess of [false, true]) {
    test(`returns selected version fields with a custom thumbnail when overrideAccess is ${overrideAccess}`, async ({
      payload,
    }) => {
      const collection = 'localized-restore-media'
      const upload = payload.collections[collection].config.upload
      const previous = upload.adminThumbnail
      onTestFinished(() => {
        upload.adminThumbnail = previous
      })
      upload.adminThumbnail = ({ doc }) =>
        typeof doc.credit === 'string' ? '/thumb/' + doc.credit : null
      const doc = await payload.create({
        collection,
        data: { caption: 'French caption', credit: 'French credit' },
        file: await imageFile({ name: 'french', red: 20 }),
        locale: 'fr',
      })
      const where = { parent: { equals: doc.id } }
      const {
        docs: [version],
      } = await payload.findVersions({ collection, where })
      const read = {
        collection,
        locale: 'fr',
        overrideAccess,
        select: { createdAt: true, version: { caption: true, thumbnailURL: true } },
      } as const
      const expected = {
        id: version!.id,
        createdAt: version!.createdAt,
        version: { caption: 'French caption', thumbnailURL: '/thumb/French credit' },
      }

      const listed = await payload.findVersions({ ...read, where })
      const byID = await payload.findVersionByID({ ...read, id: String(version!.id) })
      expect(listed.docs).toEqual([expected])
      expect(byID).toEqual(expected)
    })
  }

  test('returns the saved autosave when its file cleanup query fails without a transaction', async ({
    payload,
  }) => {
    const collection = 'localized-drafts'
    const doc = await payload.create({
      collection,
      data: { _status: 'published' },
      file: await imageFile({ name: 'published', red: 11 }),
    })
    const save = async (name: string) =>
      payload.update({
        collection,
        id: doc.id,
        locale: 'fr',
        autosave: true,
        draft: true,
        disableTransaction: true,
        data: { caption: name },
        file: await imageFile({ name, red: 34 }),
      })
    await save('first-autosave')
    const find = payload.db.find.bind(payload.db)
    let failedCleanup = false
    vi.spyOn(payload.db, 'find').mockImplementation((args) => {
      if (
        !failedCleanup &&
        args.collection === collection &&
        args.limit === 100 &&
        JSON.stringify(args.where).includes('first-autosave')
      ) {
        failedCleanup = true
        return Promise.reject(new Error('cleanup unavailable'))
      }
      return find(args)
    })
    await expect(save('second-autosave')).resolves.toMatchObject({ caption: 'second-autosave' })
    expect(failedCleanup).toBe(true)
    const saved = await payload.findByID({ collection, id: doc.id, locale: 'fr', draft: true })
    expect(saved.caption).toBe('second-autosave')
    expect(await readdir(payload.collections[collection].config.upload.staticDir!)).toContain(
      saved.filename,
    )
  })

  test('preserves the caller locale after a Local API file restore', async ({ payload }) => {
    const doc = await payload.create({
      collection,
      locale: 'fr',
      data: {},
      file: await imageFile({ name: 'locale', red: 33 }),
    })
    const {
      docs: [version],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    const req = await createPayloadRequest({ payload, locale: 'en', fallbackLocale: false })
    const original = { locale: req.locale, fallbackLocale: req.fallbackLocale }
    await payload.restoreFileVersion({
      collection,
      id: version!.id,
      locale: 'fr',
      req,
      overrideAccess: true,
    })
    expect({ locale: req.locale, fallbackLocale: req.fallbackLocale }).toEqual(original)
  })

  test('validates the MIME type of every file before restoring a document', async ({ payload }) => {
    const { id } = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'valid-en', red: 30 }),
      locale: 'en',
    })
    const french = { id, collection, locale: 'fr' } as const
    await payload.update({
      ...french,
      data: {},
      filePath: path.resolve(import.meta.dirname, '../uploads/test-pdf.pdf'),
    })
    const versions = () => payload.findVersions({ collection, where: { parent: { equals: id } } })
    const [revision] = (await versions()).docs
    const current = await payload.update({
      ...french,
      data: {},
      file: await imageFile({ name: 'valid-fr', red: 60 }),
    })

    const config = payload.collections[collection].config
    const mimeType = config.flattenedFields.find((field) => field.name === 'mimeType')
    const pngOnly = payload.collections['localized-restore-media'].config.flattenedFields.find(
      (field) => field.name === 'mimeType',
    )
    if (mimeType?.type !== 'text' || pngOnly?.type !== 'text' || !pngOnly.validate) {
      throw new Error('Expected the PNG validator')
    }
    const { validate } = mimeType
    onTestFinished(() => {
      mimeType.validate = validate
    })
    mimeType.validate = pngOnly.validate
    const count = (await versions()).totalDocs
    const files = await readdir(config.upload.staticDir!)

    await expect(
      payload.restoreVersion({ id: String(revision!.id), collection, locale: 'en' }),
    ).rejects.toMatchObject({ data: { errors: [{ path: 'mimeType' }] }, status: 400 })
    expect((await payload.findByID(french)).filename).toBe(current.filename)
    expect((await versions()).totalDocs).toBe(count)
    expect(await readdir(config.upload.staticDir!)).toEqual(files)
  })

  test('persists custom file metadata processed by restore hooks', async ({ payload }) => {
    const collection = 'localized-restore-media'
    const doc = await payload.create({
      collection,
      data: { credit: 'Original' },
      file: await imageFile({ name: 'metadata', red: 60 }),
    })
    const {
      docs: [revision],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    const field = payload.collections[collection].config.flattenedFields.find(
      (field) => field.name === 'credit',
    )
    if (field?.type !== 'text') {
      throw new Error('Missing credit field')
    }
    const hooks = field.hooks
    onTestFinished(() => {
      field.hooks = hooks
    })
    field.hooks = { ...hooks, beforeChange: [({ value }) => String(value).toUpperCase()] }
    await payload.restoreVersion({ collection, id: String(revision!.id), locale: 'en' })
    expect((await payload.findByID({ collection, id: doc.id, locale: 'en' })).credit).toBe(
      'ORIGINAL',
    )
  })

  test('returns selected file metadata from a full restore', async ({ payload }) => {
    const doc = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'selected-restore', red: 50 }),
    })
    const {
      docs: [version],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    const restored = await payload.restoreVersion({
      collection,
      id: String(version!.id),
      select: { mimeType: true },
    })
    expect(restored).toEqual({ id: doc.id, mimeType: 'image/png' })
  })

  test('checks locale filters on the editable draft during a full draft restore', async ({
    payload,
  }) => {
    const collection = 'localized-drafts'
    const doc = await payload.create({
      collection,
      data: { _status: 'published', caption: 'published' },
      file: await imageFile({ name: 'draft-access', red: 55 }),
      locale: 'fr',
    })
    const {
      docs: [revision],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    await payload.update({
      id: doc.id,
      collection,
      data: { caption: 'editable' },
      draft: true,
      locale: 'fr',
    })
    const { access } = payload.collections[collection].config
    const previous = access.update
    const findVersions = vi.spyOn(payload.db, 'findVersions')
    let latestReadsAtFrenchAccess: number | undefined
    onTestFinished(() => {
      access.update = previous
    })
    access.update = ({ req }) => {
      if (req.locale === 'fr') {
        latestReadsAtFrenchAccess = findVersions.mock.calls.filter(([query]) =>
          JSON.stringify(query.where ?? {}).includes('"latest"'),
        ).length
        return { caption: { equals: 'editable' } }
      }
      return true
    }
    await expect(
      payload.restoreVersion({
        collection,
        id: String(revision!.id),
        draft: true,
        locale: 'en',
        overrideAccess: false,
      }),
    ).resolves.toHaveProperty('id', doc.id)
    expect(latestReadsAtFrenchAccess).toBe(1)
  })

  test('reads the selected revision once when restoring its file', async ({ payload }) => {
    const media = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'selected', red: 45 }),
      locale: 'fr',
    })
    const {
      docs: [revision],
    } = await payload.findVersions({
      collection,
      where: { parent: { equals: media.id } },
    })
    const findVersions = vi.spyOn(payload.db, 'findVersions')
    const restored = await payload.restoreFileVersion({
      collection,
      id: revision!.id,
      locale: 'fr',
      overrideAccess: false,
    })
    expect(restored.mimeType).toBe('image/png')
    const revisionReads = findVersions.mock.calls.filter(
      ([query]) =>
        query.collection === collection && JSON.stringify(query.where).includes('"id":{"equals":'),
    )
    expect(revisionReads).toHaveLength(1)
  })

  for (const api of ['Local', 'REST', 'GraphQL'] as const) {
    for (const { action, locale, addedLocale, missingLocale } of restoreCases) {
      test(`${api} restores the ${locale} snapshot with MIME validation and response selection / ${action}`, async ({
        payload,
        restClient,
      }) => {
        const slug = 'localized-restore-media'
        const originalFile = await imageFile({ name: locale, red: 97 })
        const laterFile = await imageFile({ name: addedLocale, red: 183 })
        const historical = await payload.create({
          collection: slug,
          locale,
          data: { caption: 'Historical' },
          file: originalFile,
        })
        const { id } = historical
        const directory = payload.collections[slug].config.upload.staticDir!
        const bytes = (doc: FileSlice) =>
          Promise.all(storedFilenames(doc).map((name) => readFile(path.join(directory, name))))
        const originalFiles = await bytes(historical)
        expect(originalFiles).toHaveLength(3)
        const {
          docs: [version],
        } = await payload.findVersions({
          collection: slug,
          where: { parent: { equals: id } },
          limit: 1,
        })
        const otherLocaleDoc = await payload.update({
          collection: slug,
          id,
          locale: addedLocale,
          data: { caption: 'Latest' },
          file: laterFile,
        })
        const otherLocaleFiles = await bytes(otherLocaleDoc)
        await payload.update({ collection: slug, id, locale, data: { filename: null } })
        const expected = { id, caption: action === 'file' ? 'Latest' : 'Historical' }
        const message = expect.any(String)
        let actualResponse: unknown
        let expectedResponse: unknown = expected
        if (api === 'Local') {
          const options = { collection: slug, id: version!.id, locale } as const
          actualResponse =
            action === 'file'
              ? await payload.restoreFileVersion(options)
              : await payload.restoreVersion(options)
        } else if (api === 'REST') {
          const suffix = action === 'file' ? '/restore-file' : ''
          const query = qs.stringify({ locale }, { addQueryPrefix: true })
          const response = await restClient.POST(
            `/${slug}/versions/${version!.id}${suffix}${query}`,
          )
          actualResponse = { status: response.status, body: await response.json() }
          expectedResponse = { status: 200, body: { ...expected, message } }
        } else {
          const mutation =
            action === 'file'
              ? 'restoreFileVersionLocalizedRestoreMedia'
              : 'restoreVersionLocalizedRestoreMedia'
          const args = action === 'file' ? `, locale: ${locale}` : ''
          const response = await restClient.GRAPHQL_POST({
            body: JSON.stringify({
              query: `mutation { ${mutation}(id: ${JSON.stringify(version!.id)}${args}) { id caption filename } }`,
            }),
          })
          actualResponse = await response.json()
          expectedResponse = { data: { [mutation]: { ...expected, filename: null } } }
        }
        expect(actualResponse).toEqual(expectedResponse)
        const exact = (locale: 'de' | 'en' | 'fr') =>
          payload.findByID({ collection: slug, id, locale, fallbackLocale: false })
        expect(await bytes(await exact(locale))).toEqual(originalFiles)
        expect(await bytes(await exact(addedLocale))).toEqual(
          action === 'file' ? otherLocaleFiles : [],
        )
        expect(await bytes(await exact(missingLocale))).toEqual([])
        const revisions = await payload.findVersions({
          collection: slug,
          where: { parent: { equals: id } },
          locale,
          sort: '-updatedAt',
        })
        expect(revisions.totalDocs).toBe(4)
        expect(revisions.docs[0]!.version.caption).toBe(expected.caption)
        expect(revisions.docs[0]!.version.filename).toBeTruthy()
      })
    }
  }

  test('prunes French files at five revisions and preserves every retained original and variant', async ({
    payload,
  }) => {
    const directory = payload.collections[collection].config.upload.staticDir!
    const englishFile = await imageFile({ name: 'english', red: 230 })
    const english = await payload.create({
      collection,
      data: {},
      file: englishFile,
      locale: 'en',
    })
    const englishNames = storedFilenames(english)
    expect(englishNames).toHaveLength(3)
    const englishFiles = await Promise.all(
      englishNames.map((name) => readFile(path.join(directory, name))),
    )
    expect(englishFiles[1]).toEqual(englishFile.data)

    const frenchBytes: Buffer[] = []
    const frenchCardBytes: Buffer[] = []
    const retainedFrenchNames = new Map<number, string[]>()
    for (let revision = 0; revision < 8; revision++) {
      const french = await imageFile({ name: 'french-' + revision, red: 10 + revision * 15 })
      frenchBytes.push(french.data)
      const updated = await payload.update({
        id: english.id,
        collection,
        data: {},
        file: french,
        locale: 'fr',
      })
      frenchCardBytes.push(await readFile(path.join(directory, updated.variants!.card!.filename!)))
      const versions = await payload.db.findVersions({
        collection,
        limit: 0,
        locale: 'all',
        pagination: false,
        sort: '-updatedAt',
        where: { parent: { equals: english.id } },
      })
      expect(versions.docs).toHaveLength(Math.min(5, revision + 2))
      const expectedNames = new Set(englishNames)
      const firstRetainedRevision = Math.max(0, revision - 4)
      for (let retained = firstRetainedRevision; retained <= revision; retained++) {
        const { version } = versions.docs[revision - retained]!
        expect([
          version.filename.en,
          version.original.en.filename,
          version.variants.en.card.filename,
        ]).toEqual(englishNames)
        const frenchNames = [
          version.filename.fr,
          version.original.fr.filename,
          version.variants.fr.card.filename,
        ]
        retainedFrenchNames.set(retained, frenchNames)
        for (const name of frenchNames) {
          expectedNames.add(name)
        }
        expect(await readFile(path.join(directory, frenchNames[0]))).toEqual(frenchBytes[retained])
        expect(await readFile(path.join(directory, frenchNames[1]))).toEqual(frenchBytes[retained])
        expect(await readFile(path.join(directory, frenchNames[2]))).toEqual(
          frenchCardBytes[retained],
        )
      }
      expect(
        await Promise.all(englishNames.map((name) => readFile(path.join(directory, name)))),
      ).toEqual(englishFiles)
      const directoryNames = new Set(await readdir(directory))
      expect(directoryNames).toEqual(expectedNames)
      for (const expired of retainedFrenchNames.get(revision - 5) ?? []) {
        expect(directoryNames.has(expired)).toBe(false)
      }
    }
    await payload.delete({ id: english.id, collection })
    expect(await readdir(directory)).toEqual([])
  })

  for (const action of ['file', 'document'] as const) {
    test('restores the selected ' + action + ' from the historical files', async ({ payload }) => {
      const directory = payload.collections[collection].config.upload.staticDir!
      const englishA = await imageFile({ name: 'english-a', red: 50 })
      const frenchB = await imageFile({ name: 'french-b', red: 100 })
      const frenchC = await imageFile({ name: 'french-c', red: 150 })
      const englishD = await imageFile({ name: 'english-d', red: 200 })
      const { id } = await payload.create({
        collection,
        data: { caption: 'first' },
        file: englishA,
        locale: 'en',
      })
      await payload.update({ id, collection, data: {}, file: frenchB, locale: 'fr' })
      const {
        docs: [source],
      } = await payload.findVersions({
        collection,
        limit: 1,
        sort: '-updatedAt',
        where: { parent: { equals: id } },
      })
      await payload.update({ id, collection, data: {}, file: frenchC, locale: 'fr' })
      await payload.update({
        id,
        collection,
        data: { caption: 'latest' },
        file: englishD,
        locale: 'en',
      })

      const historical = () =>
        payload.db
          .findVersions({
            collection,
            locale: 'all',
            where: { id: { equals: source!.id } },
          })
          .then(({ docs }) => docs[0]!.version)
      const before = await historical()
      await expect(
        payload.restoreFileVersion({
          id: source!.id,
          collection,
          locale: 'de',
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ status: 400 })
      if (action === 'file') {
        await payload.restoreFileVersion({
          id: source!.id,
          collection,
          locale: 'fr',
          overrideAccess: true,
        })
      } else {
        await payload.restoreVersion({
          id: String(source!.id),
          collection,
          locale: 'fr',
          overrideAccess: true,
        })
      }
      const english = await payload.findByID({
        id,
        collection,
        fallbackLocale: false,
        locale: 'en',
      })
      const french = await payload.findByID({
        id,
        collection,
        fallbackLocale: false,
        locale: 'fr',
      })
      expect(english.caption).toBe(action === 'file' ? 'latest' : 'first')
      expect(await readFile(path.join(directory, english.original!.filename!))).toEqual(
        action === 'file' ? englishD.data : englishA.data,
      )
      expect(await readFile(path.join(directory, french.original!.filename!))).toEqual(frenchB.data)
      expect(await historical()).toEqual(before)
    })
  }

  test('checks the published file when a draft has removed it', async ({ payload }) => {
    const collection = 'localized-drafts'
    const { id } = await payload.create({
      collection,
      data: { _status: 'published' },
      file: await imageFile({ name: 'published-en', red: 45 }),
      locale: 'en',
    })
    const {
      docs: [revision],
    } = await payload.findVersions({
      collection,
      where: { parent: { equals: id } },
    })
    const french = { id, collection, fallbackLocale: false, locale: 'fr' } as const
    const published = await payload.update({
      ...french,
      data: { _status: 'published' },
      file: await imageFile({ name: 'published-fr', red: 90 }),
    })
    await payload.update({ ...french, data: { filename: null }, draft: true })
    expect((await payload.findByID({ ...french, draft: true })).filename).toBeFalsy()
    expect((await payload.findByID(french)).filename).toBe(published.filename)

    const { access } = payload.collections[collection].config
    const previous = access.update
    onTestFinished(() => {
      access.update = previous
    })
    access.update = ({ req }) => req.locale !== 'fr'
    await expect(
      payload.restoreVersion({
        id: String(revision!.id),
        collection,
        locale: 'en',
        overrideAccess: false,
      }),
    ).rejects.toMatchObject({ status: 403 })
    expect((await payload.findByID(french)).filename).toBe(published.filename)
  })

  test('full restore clears a newly added locale and requires permission to change it', async ({
    payload,
  }) => {
    const directory = payload.collections[collection].config.upload.staticDir!
    const config = payload.collections[collection]!.config
    const previous = config.access.update
    onTestFinished(() => {
      config.access.update = previous
    })
    const first = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'only-en', red: 50 }),
      locale: 'en',
    })
    const {
      docs: [revision],
    } = await payload.findVersions({ collection, where: { parent: { equals: first.id } } })
    await payload.update({
      id: first.id,
      collection,
      data: {},
      file: await imageFile({ name: 'new-fr', red: 80 }),
      locale: 'fr',
    })
    const files = await readdir(directory)
    const restore = () =>
      payload.restoreVersion({
        id: String(revision!.id),
        collection,
        locale: 'en',
        overrideAccess: false,
      })
    config.access.update = ({ req }) => req.locale !== 'fr'
    await expect(restore()).rejects.toMatchObject({ status: 403 })
    expect(await readdir(directory)).toEqual(files)
    config.access.update = previous
    await restore()
    const raw = await payload.db.findOne<{
      filename: { en: string; fr?: null | string }
      id: number | string
      original?: { fr?: FileSlice['original'] }
      variants?: { fr?: FileSlice['variants'] }
    }>({
      collection,
      locale: 'all',
      where: { id: { equals: first.id } },
    })
    expect(raw?.filename.fr).toBeFalsy()
    expect(raw?.original?.fr?.filename).toBeFalsy()
    expect(raw?.variants?.fr?.card?.filename).toBeFalsy()
    expect(await readFile(path.join(directory, raw!.filename.en))).toEqual(
      await readFile(path.join(directory, first.filename!)),
    )
  })

  test('runs restore operation hooks before and after restoring a single locale', async ({
    payload,
  }) => {
    const directory = payload.collections[collection].config.upload.staticDir!
    const { hooks } = payload.collections[collection].config
    const beforeHooks = hooks.beforeOperation
    const afterHooks = hooks.afterOperation
    onTestFinished(() => {
      hooks.beforeOperation = beforeHooks
      hooks.afterOperation = afterHooks
    })
    const first = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'original', red: 50 }),
      locale: 'fr',
    })
    const {
      docs: [source],
    } = await payload.findVersions({
      collection,
      limit: 1,
      where: { parent: { equals: first.id } },
    })
    await payload.update({
      id: first.id,
      collection,
      data: {},
      file: await imageFile({ name: 'current', red: 150 }),
      locale: 'fr',
    })
    const readFiles = async () =>
      Promise.all(
        (await readdir(directory))
          .sort()
          .map(async (name) => [name, await readFile(path.join(directory, name))]),
      )
    const readVersions = async () =>
      (await payload.db.findVersions({ collection, where: { parent: { equals: first.id } } })).docs
    const files = await readFiles()
    const versions = await readVersions()
    const restore = () => payload.restoreFileVersion({ id: source!.id, collection, locale: 'fr' })
    const operations: string[] = []
    let veto = true
    hooks.beforeOperation = [
      ...(beforeHooks ?? []),
      ({ operation, req }) => {
        if (operation === 'restoreVersion') {
          operations.push(`before:${req.locale}`)
          if (veto) {
            throw new Error('Restore veto')
          }
        }
      },
    ]
    hooks.afterOperation = [
      ...(afterHooks ?? []),
      ({ operation, req, result }) => {
        if (operation === 'restoreVersion') {
          operations.push(`after:${req.locale}`)
        }
        return result
      },
    ]
    await expect(restore()).rejects.toThrow('Restore veto')
    expect(await readFiles()).toEqual(files)
    expect(await readVersions()).toEqual(versions)
    veto = false
    await restore()
    expect(operations).toEqual(['before:fr', 'before:fr', 'after:fr'])
  })

  test.options(
    'honors version field selection for legacy scalar MongoDB filenames',
    { db: 'mongo' },
    async ({ payload }) => {
      const doc = await payload.create({
        collection,
        data: {},
        file: await imageFile({ name: 'legacy-projection', red: 20 }),
        locale: 'en',
      })
      const where = { parent: { equals: doc.id } }
      const {
        docs: [version],
      } = await payload.findVersions({ collection, where })
      const model = payload.db.versions[collection]!
      const stored = await model.findById(version!.id).orFail()
      await model.collection.updateOne(
        { _id: stored._id },
        { $set: { 'version.filename': doc.filename } },
      )

      const options = { collection, locale: 'en', overrideAccess: false } as const
      const selected = { ...options, select: { updatedAt: true } } as const
      const {
        docs: [listed],
      } = await payload.findVersions({ ...selected, where })
      const byID = await payload.findVersionByID({ ...selected, id: String(version!.id) })
      for (const row of [listed, byID]) {
        expect(row).toHaveProperty('updatedAt')
        expect(row).not.toHaveProperty('parent')
        expect(row?.version).not.toHaveProperty('filename')
      }
      const withParent = await payload.findVersionByID({
        ...options,
        id: String(version!.id),
        select: { parent: true },
      })
      expect(withParent.parent).toBe(doc.id)
    },
  )

  test('authorizes historical file reads for the owning locale, including projections and fallback', async ({
    payload,
  }) => {
    const access = payload.collections[collection]!.config.access
    const originalRead = access.read
    onTestFinished(() => {
      access.read = originalRead
    })
    const created = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'restricted-fr', red: 50 }),
      locale: 'fr',
    })
    const {
      docs: [source],
    } = await payload.findVersions({
      collection,
      limit: 1,
      where: { parent: { equals: created.id } },
    })
    access.read = ({ data, isReadingStaticFile, req }) =>
      !isReadingStaticFile || (req.locale === 'fr' && data?.filename === created.filename)
    for (const locale of ['de', 'all'] as const) {
      const selected = await payload.findVersionByID({
        id: String(source!.id),
        collection,
        fallbackLocale: 'fr',
        locale,
        overrideAccess: false,
        select: { version: { width: true } },
      })
      expect(selected.version.width).toEqual(locale === 'de' ? 256 : { fr: 256 })
      expect(selected.version).not.toHaveProperty('filename')
    }
    access.read = ({ isReadingStaticFile, req }) => !isReadingStaticFile || req.locale !== 'fr'
    await expect(
      payload.findVersions({
        collection,
        fallbackLocale: 'fr',
        locale: 'de',
        overrideAccess: false,
      }),
    ).rejects.toMatchObject({ status: 403 })
  })

  test('rejects a denied field or an interrupted restore without changing storage or history', async ({
    payload,
  }) => {
    const directory = payload.collections[collection].config.upload.staticDir!
    const config = payload.collections[collection]!.config
    const filenameField = config.flattenedFields.find(({ name }) => name === 'filename')!
    const previousAccess = filenameField.access
    onTestFinished(() => {
      filenameField.access = previousAccess
    })
    const first = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'first', red: 10 }),
      locale: 'fr',
    })
    await payload.update({
      id: first.id,
      collection,
      data: {},
      file: await imageFile({ name: 'current', red: 80 }),
      locale: 'fr',
    })
    const before = await payload.db.findVersions({
      collection,
      locale: 'all',
      sort: '-updatedAt',
    })
    const current = await payload.db.findOne({ collection, where: { id: { equals: first.id } } })
    const source = before.docs[1]!
    const restore = () =>
      payload.restoreFileVersion({
        id: source.id,
        collection,
        locale: 'fr',
        overrideAccess: false,
      })
    const filenames = await readdir(directory)
    filenameField.access = { ...previousAccess, update: ({ req }) => req.locale !== 'fr' }
    await expect(restore()).rejects.toMatchObject({ status: 403 })
    expect(await readdir(directory)).toEqual(filenames)
    filenameField.access = previousAccess
    // The main file can be staged, but its missing stored variant cannot be copied.
    await rm(path.join(directory, source.version.variants.fr.card.filename))
    const afterLoss = await readdir(directory)
    await expect(restore()).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readdir(directory)).toEqual(afterLoss)
    expect(
      (await payload.db.findVersions({ collection, locale: 'all', sort: '-updatedAt' })).docs,
    ).toEqual(before.docs)
    expect(await payload.db.findOne({ collection, where: { id: { equals: first.id } } })).toEqual(
      current,
    )
  })

  test('deletes the superseded French autosave objects without removing the published English file', async ({
    payload,
  }) => {
    const slug = 'localized-drafts'
    const directory = payload.collections[slug].config.upload.staticDir!
    const english = await payload.create({
      collection: slug,
      data: { _status: 'published' },
      file: await imageFile({ name: 'autosave-en', red: 50 }),
      locale: 'en',
    })
    const save = (name: string, red: number) =>
      imageFile({ name, red }).then((file) =>
        payload.update({
          id: english.id,
          autosave: true,
          collection: slug,
          data: {},
          draft: true,
          file,
          locale: 'fr',
        }),
      )
    await save('autosave-fr-1', 100)
    const latest = await save('autosave-fr-2', 200)
    const rows = await payload.db.findVersions({
      collection: slug,
      locale: 'all',
      where: { parent: { equals: english.id } },
    })
    expect(rows.docs.filter((row) => 'autosave' in row && row.autosave)).toHaveLength(1)
    expect(new Set(await readdir(directory))).toEqual(
      new Set([...storedFilenames(english), ...storedFilenames(latest)]),
    )
    await payload.delete({ collection: slug, where: { id: { equals: english.id } } })
    expect(await readdir(directory)).toEqual([])
  })

  test('last owner deletes migrated pre-original files shared across locales and documents', async ({
    payload,
  }) => {
    // This collection indexes its prefix, so two records can own the same legacy file on disk.
    const slug = 'localized-shared-index'
    const directory = payload.collections[slug].config.upload.staticDir!
    const file = await imageFile({ name: 'migrated', red: 90 })
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, file.name), file.data)
    const add = (locale: string) =>
      payload.db.create({
        collection: slug,
        data: {
          filename: { [locale]: file.name },
          filesize: { [locale]: file.size },
          mimeType: { [locale]: file.mimetype },
          prefix: locale,
          url: { [locale]: `/api/${slug}/file/${file.name}` },
        },
      })
    const en = await add('en')
    const fr = await add('fr')
    await payload.delete({ id: en.id, collection: slug })
    expect(await readFile(path.join(directory, file.name))).toEqual(file.data)
    await payload.delete({ collection: slug, where: { id: { equals: fr.id } } })
    expect(await readdir(directory)).toEqual([])
  })

  test('keeps cleanup queries filtered and bounded as unrelated localized history grows', async ({
    payload,
  }) => {
    const directory = payload.collections[collection].config.upload.staticDir!
    const data = Buffer.from('uploaded file')
    const file = { data, name: 'expired.txt', mimetype: 'text/plain', size: data.length }
    const find = vi.spyOn(payload.db, 'find')
    const versions = vi.spyOn(payload.db, 'findVersions')
    let expectedCalls: number | undefined
    let seeded = 0
    for (const total of [0, 100, 500]) {
      await seedLocalizedUploadHistory({ from: seeded, payload, to: total })
      seeded = total
      const doc = await payload.create({ collection, data: {}, file, locale: 'fr' })
      expect(await readFile(path.join(directory, doc.filename!))).toEqual(data)
      find.mockClear()
      versions.mockClear()
      await payload.delete({ collection, id: doc.id })
      expect(await readdir(directory)).toEqual([])

      // Deleting a versioned document also reads the versions belonging to this parent.
      const calls = [find, versions].flatMap((spy) =>
        spy.mock.calls.flatMap(([args], index) =>
          args.collection === collection &&
          !isDeepStrictEqual(args.where, { parent: { equals: doc.id } })
            ? [{ query: args.where, result: spy.mock.results[index]!.value }]
            : [],
        ),
      )
      expect(calls.length).toBeGreaterThan(0)
      for (const { query, result } of calls) {
        expect(JSON.stringify(query)).toContain(doc.filename!)
        expect((await result).docs).toHaveLength(0)
      }
      expectedCalls ??= calls.length
      expect(calls).toHaveLength(expectedCalls)
    }
  })

  test('file and document restores cannot replace an editable draft that fails the update policy', async ({
    payload,
  }) => {
    const slug = 'localized-drafts'
    const directory = payload.collections[slug].config.upload.staticDir!
    const config = payload.collections[slug]!.config
    const access = config.access.update
    onTestFinished(() => {
      config.access.update = access
    })
    const doc = await payload.create({
      collection: slug,
      data: { _status: 'published', caption: 'editable' },
      file: await imageFile({ name: 'published-fr', red: 50 }),
      locale: 'fr',
    })
    const {
      docs: [revision],
    } = await payload.findVersions({ collection: slug, where: { parent: { equals: doc.id } } })
    await payload.update({
      id: doc.id,
      collection: slug,
      data: { caption: 'locked' },
      draft: true,
      file: await imageFile({ name: 'pending-fr', red: 100 }),
      locale: 'fr',
    })
    const before = await payload.db.findVersions({ collection: slug, locale: 'all' })
    const files = await readdir(directory)
    config.access.update = () => ({ caption: { equals: 'editable' } })
    await expect(
      payload.restoreVersion({
        id: String(revision!.id),
        collection: slug,
        draft: true,
        locale: 'fr',
        overrideAccess: false,
      }),
    ).rejects.toMatchObject({ status: 403 })
    await expect(
      payload.restoreFileVersion({
        id: revision!.id,
        collection: slug,
        locale: 'fr',
        overrideAccess: false,
      }),
    ).rejects.toMatchObject({ status: 403 })
    expect((await payload.db.findVersions({ collection: slug, locale: 'all' })).docs).toEqual(
      before.docs,
    )
    expect(await readdir(directory)).toEqual(files)
  })

  test('cannot restore a missing file even if its historical key still matches the current file', async ({
    payload,
  }) => {
    const directory = payload.collections[collection].config.upload.staticDir!
    const current = await payload.create({
      collection,
      data: {},
      file: await imageFile({ name: 'missing', red: 100 }),
      locale: 'fr',
    })
    const versions = await payload.db.findVersions({
      collection,
      where: { parent: { equals: current.id } },
    })
    await rm(path.join(directory, current.filename!))
    const files = await readdir(directory)
    await expect(
      payload.restoreFileVersion({ id: versions.docs[0]!.id, collection, locale: 'fr' }),
    ).rejects.toMatchObject({ code: 'ENOENT' })
    expect(
      (await payload.db.findVersions({ collection, where: { parent: { equals: current.id } } }))
        .docs,
    ).toEqual(versions.docs)
    expect(await readdir(directory)).toEqual(files)
  })

  for (const api of ['REST', 'GraphQL'] as const) {
    test(
      api + ' restores French as a draft and preserves the pending English file',
      async ({ payload, restClient }) => {
        const slug = 'localized-drafts'
        const directory = payload.collections[slug].config.upload.staticDir!
        const frenchA = await imageFile({ name: 'draft-fr-a', red: 50 })
        const frenchB = await imageFile({ name: 'draft-fr-b', red: 100 })
        const englishDraft = await imageFile({ name: 'draft-en', red: 150 })
        const { id } = await payload.create({
          collection: slug,
          data: { _status: 'published', caption: 'first' },
          file: frenchA,
          locale: 'fr',
        })
        const {
          docs: [source],
        } = await payload.findVersions({
          collection: slug,
          limit: 1,
          where: { parent: { equals: id } },
        })
        await payload.update({
          id,
          collection: slug,
          data: { _status: 'published' },
          file: frenchB,
          locale: 'fr',
        })
        await payload.update({
          id,
          collection: slug,
          data: { caption: 'pending caption' },
          draft: true,
          file: englishDraft,
          locale: 'en',
        })
        if (api === 'REST') {
          const endpoint = `/${slug}/versions/${source!.id}/restore-file` as const
          for (const locale of [undefined, 'unknown', 'all', '*']) {
            const invalid = await restClient.POST(
              `${endpoint}${qs.stringify({ locale }, { addQueryPrefix: true })}`,
            )
            // eslint-disable-next-line @vitest/no-conditional-expect -- This case exercises the REST endpoint's input.
            expect(invalid.status).toBe(400)
          }
          const response = await restClient.POST(`${endpoint}?locale=fr`)
          // eslint-disable-next-line @vitest/no-conditional-expect -- REST and GraphQL use different response shapes.
          expect(await response.json()).toMatchObject({
            id,
            _status: 'draft',
            caption: 'pending caption',
          })
        } else {
          const response = await restClient.GRAPHQL_POST({
            body: JSON.stringify({
              query: `mutation { restoreFileVersionLocalizedDraft(id: ${JSON.stringify(source!.id)}, locale: fr) { caption _status } }`,
            }),
          })
          // eslint-disable-next-line @vitest/no-conditional-expect -- REST and GraphQL use different response shapes.
          expect(await response.json()).toEqual({
            data: {
              restoreFileVersionLocalizedDraft: { _status: 'draft', caption: 'pending caption' },
            },
          })
        }
        const readBytes = async (locale: 'en' | 'fr', draft: boolean) => {
          const doc = await payload.findByID({
            id,
            collection: slug,
            draft,
            fallbackLocale: false,
            locale,
          })
          return readFile(path.join(directory, doc.original!.filename!))
        }
        expect(await readBytes('fr', false)).toEqual(frenchB.data)
        expect(await readBytes('fr', true)).toEqual(frenchA.data)
        expect(await readBytes('en', true)).toEqual(englishDraft.data)
      },
    )
  }
})
