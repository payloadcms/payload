/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import type { QueryDraftsArgs } from 'payload'

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPayloadRequest } from 'payload'
import { createClientUploadReceipt } from 'payload/internal'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  getStoredCloudFiles,
  localizedCloudAdapter,
  versionedCloudFiles,
} from '../plugin-cloud-storage/versionedCloudStorage.js'
import { isolateTestStorage } from './isolateTestStorage.js'

function textFile({ content, name }: { content: string; name: string }) {
  const data = Buffer.from(content)
  return { name, data, mimetype: 'text/plain', size: data.length }
}

test.suite('Localized filename allocation', { config: './config.ts' }, () => {
  isolateTestStorage()

  test.options(
    'updates the draft selected by the bulk sort when latest versions share a timestamp',
    { db: 'mongo' },
    async ({ payload }) => {
      const collection = 'localized-drafts'
      const doc = await payload.create({
        collection,
        data: { caption: 'initial' },
        draft: true,
        file: textFile({ content: 'draft', name: 'draft.txt' }),
      })
      const where = { parent: { equals: doc.id } }
      const {
        docs: [initial],
      } = await payload.db.findVersions({ collection, where })
      const timestamp = new Date(
        Math.max(Date.now(), Date.parse(initial!.updatedAt) + 1),
      ).toISOString()
      for (const caption of ['z-last', 'a-first']) {
        await payload.db.createVersion({
          autosave: false,
          collectionSlug: collection,
          createdAt: timestamp,
          parent: doc.id,
          updatedAt: timestamp,
          versionData: { ...initial!.version, caption },
        })
      }
      const { docs, errors } = await payload.update({
        collection,
        data: { _status: 'draft' },
        draft: true,
        limit: 1,
        sort: '-caption',
        where: { id: { equals: doc.id } },
      })
      expect(errors).toEqual([])
      expect(docs.map(({ caption }) => caption)).toEqual(['z-last'])
      const latest = await payload.findByID({ collection, id: doc.id, draft: true })
      expect(latest.caption).toBe('z-last')
    },
  )

  for (const autosave of [false, true]) {
    test(`preserves a newer ${autosave ? 'autosave' : 'draft'} when a bulk update has already selected the previous revision`, async ({
      payload,
    }) => {
      const collection = 'localized-drafts'
      const doc = await payload.create({
        collection,
        data: { caption: 'initial' },
        draft: true,
        file: textFile({ content: 'draft', name: 'selected.txt' }),
      })
      if (autosave) {
        await payload.update({
          collection,
          id: doc.id,
          data: { caption: 'first autosave' },
          draft: true,
          autosave,
        })
      }
      const queryDrafts = payload.db.queryDrafts.bind(payload.db)
      const spy = vi
        .spyOn(payload.db, 'queryDrafts')
        .mockImplementationOnce(async <T>(args: QueryDraftsArgs) => {
          const selected = await queryDrafts<T>(args)
          await payload.update({
            collection,
            id: doc.id,
            autosave,
            data: { caption: 'new revision' },
            draft: true,
          })
          return selected
        })
      try {
        const result = await payload.update({
          collection,
          data: { caption: 'stale bulk edit' },
          // Let the bulk update see the other writer's commit when it rechecks the revision.
          disableTransaction: true,
          draft: true,
          where: { id: { equals: doc.id } },
        })
        expect(result.docs).toEqual([])
        expect(result.errors.map(({ id }) => id)).toEqual([doc.id])
        expect((await payload.findByID({ collection, id: doc.id, draft: true })).caption).toBe(
          'new revision',
        )
      } finally {
        spy.mockRestore()
      }
    })
  }

  for (const end of ['commitTransaction', 'rollbackTransaction'] as const) {
    test.options(
      `holds a cloud filename until a manual ${end} finishes`,
      { db: (db) => db === 'mongodb' },
      async ({ payload }) => {
        const collection = 'localized-cloud-variants'
        const name = 'transaction.txt'
        const transactionID = await payload.db.beginTransaction()
        if (transactionID == null) {
          throw new Error('Expected a database transaction')
        }
        try {
          const first = await payload.create({
            collection,
            data: {},
            file: textFile({ content: 'English', name }),
            locale: 'en',
            req: { transactionID },
          })
          const second = await payload.create({
            collection,
            data: { prefix: 'photos//default' },
            file: textFile({ content: 'French', name }),
            locale: 'fr',
          })
          expect(first.filename).toBe(name)
          expect(first.prefix).toBe('photos/default')
          expect(second.prefix).toBe(first.prefix)
          expect(second.filename).toBe('transaction-1.txt')

          await payload.db[end](transactionID)
          if (end === 'commitTransaction') {
            await payload.delete({ collection, id: first.id })
          }
          const next = await payload.create({
            collection,
            data: {},
            file: textFile({ content: 'German', name }),
            locale: 'de',
          })
          expect(next.filename).toBe(name)
        } finally {
          await payload.db.rollbackTransaction(transactionID)
          versionedCloudFiles.clear()
        }
      },
    )

    test.options(
      `allows a new edit after a manual ${end}`,
      { db: (db) => db === 'mongodb' || db === 'postgres' },
      async ({ payload }) => {
        const collection = 'localized-unversioned'
        const { id } = await payload.create({
          collection,
          data: { caption: 'before' },
          file: textFile({ content: 'original', name: 'original.txt' }),
        })
        const transactionID = await payload.db.beginTransaction()
        if (transactionID == null) {
          throw new Error('Expected a database transaction')
        }
        try {
          await payload.update({
            collection,
            id,
            data: { caption: 'inside' },
            req: { transactionID },
          })
        } catch (error) {
          await payload.db.rollbackTransaction(transactionID)
          throw error
        }
        await payload.db[end](transactionID)
        expect((await payload.findByID({ collection, id })).caption).toBe(
          end === 'commitTransaction' ? 'inside' : 'before',
        )
        await expect(
          payload.update({ collection, id, data: { caption: 'after' } }),
        ).resolves.toMatchObject({ caption: 'after' })
      },
    )
  }

  test('saves localized files without an internal upload reservations collection', async ({
    payload,
  }) => {
    expect(Object.keys(payload.collections)).not.toContain('payload-upload-reservations')
    const collection = 'localized-unversioned'
    const doc = await payload.create({
      collection,
      data: {},
      file: textFile({ content: 'original', name: 'initial.txt' }),
    })
    expect(
      (
        await payload.update({
          id: doc.id,
          collection,
          data: {},
          file: textFile({ content: 'replacement', name: 'replacement.txt' }),
        })
      ).filename,
    ).toBe('replacement.txt')
  })

  test.options(
    'reuses a localized filename after a manual rollback',
    { db: (db) => db === 'mongodb' || db === 'postgres' },
    async ({ payload }) => {
      const collection = 'localized-prefix-media'
      const file = textFile({ content: 'cloud bytes', name: 'rolled-back.txt' })
      const transactionID = await payload.db.beginTransaction()
      if (transactionID == null) {
        throw new Error('Expected a database transaction')
      }
      try {
        try {
          const doc = await payload.create({ collection, data: {}, file, req: { transactionID } })
          expect(doc.filename).toBe(file.name)
        } finally {
          await payload.db.rollbackTransaction(transactionID)
        }
        const next = await payload.create({ collection, data: {}, file })
        expect(next.filename).toBe(file.name)
      } finally {
        versionedCloudFiles.clear()
      }
    },
  )

  test('returns a retryable filename conflict when another process creates the local file during a save', async ({
    payload,
  }) => {
    const collection = 'localized-unversioned'
    const { config } = payload.collections[collection]
    const originalHooks = config.hooks.beforeChange
    const filename = 'file-from-another-process.txt'
    const directory = config.upload.staticDir!
    await mkdir(directory, { recursive: true })
    const destination = path.join(directory, filename)
    const upload = () =>
      payload.create({
        collection,
        data: {},
        file: textFile({ content: 'retry', name: filename }),
      })
    try {
      config.hooks.beforeChange = [
        ...(originalHooks ?? []),
        async () => {
          await writeFile(destination, 'existing bytes', { flag: 'wx' })
        },
      ]
      await expect(upload()).rejects.toMatchObject({
        status: 409,
        message: 'This filename is already in use. Choose another filename and try again.',
      })
      expect(await readFile(destination, 'utf8')).toBe('existing bytes')
      config.hooks.beforeChange = originalHooks
      const retried = await upload()
      expect(retried.filename).not.toBe(filename)
      expect(await readFile(path.join(directory, retried.filename!), 'utf8')).toBe('retry')
    } finally {
      config.hooks.beforeChange = originalHooks
      await rm(destination, { force: true })
    }
  })

  test('shares one stored file between identical variants after a filename collision', async ({
    payload,
  }) => {
    const collection = 'localized-shared-index'
    const directory = payload.collections[collection].config.upload.staticDir!
    await mkdir(directory, { recursive: true })
    const occupied = path.join(directory, 'preview.png')
    await writeFile(occupied, 'existing file')
    try {
      const doc = await payload.create({
        collection,
        data: { prefix: 'variants' },
        filePath: path.resolve(import.meta.dirname, '../uploads/image.png'),
        locale: 'fr',
      })
      const { card, small, cardCopy } = doc.variants!
      expect(await readFile(path.join(directory, card!.filename!))).toEqual(
        await readFile(path.join(directory, cardCopy!.filename!)),
      )
      expect(cardCopy!.filename).toBe(card!.filename)
      expect(small!.filename).not.toBe(card!.filename)
      expect(
        (await readdir(directory)).filter((name) => name.startsWith('preview')).sort(),
      ).toEqual(['preview-1.png', 'preview-2.png', 'preview.png'])
      expect(await readFile(occupied, 'utf8')).toBe('existing file')
    } finally {
      await rm(occupied, { force: true })
    }
  })

  test('enforces a filename index made only of shared fields', async ({ payload }) => {
    const collection = 'localized-shared-index'
    const create = (name: string) =>
      payload.create({
        collection,
        data: { prefix: 'one-prefix' },
        file: textFile({ name, content: name }),
      })
    await create('one.txt')
    await expect(create('two.txt')).rejects.toThrow()
    expect((await payload.count({ collection })).totalDocs).toBe(1)
  })

  test('allows a corrected nested update after validation fails without a transaction', async ({
    payload,
  }) => {
    const collection = 'localized-unversioned'
    const create = (name: string) =>
      payload.create({ collection, data: {}, file: textFile({ name, content: name }) })
    const outer = await create('outer.txt')
    const inner = await create('inner.txt')
    const { config } = payload.collections[collection]
    const field = config.flattenedFields.find((field) => field.name === 'caption')
    if (field?.type !== 'text') {
      throw new Error('Missing caption')
    }
    let firstFailure: unknown
    const validate = field.validate
    const hooks = config.hooks.afterChange
    try {
      field.validate = (value: unknown) => (value === 'invalid' ? 'Invalid caption' : true)
      config.hooks.afterChange = [
        ...(hooks ?? []),
        async ({ doc, req }) => {
          if (doc.id === outer.id) {
            const update = (caption: string) =>
              payload.update({
                collection,
                id: inner.id,
                data: { caption },
                disableTransaction: true,
                req,
              })
            try {
              await update('invalid')
            } catch (err) {
              firstFailure = err
            }
            await update('corrected')
          }
          return doc
        },
      ]
      await expect(
        payload.update({
          collection,
          id: outer.id,
          data: { caption: 'outer' },
          disableTransaction: true,
        }),
      ).resolves.toMatchObject({ id: outer.id })
      expect(firstFailure).toMatchObject({ status: 400 })
      expect((await payload.findByID({ collection, id: inner.id })).caption).toBe('corrected')
    } finally {
      field.validate = validate
      config.hooks.afterChange = hooks
    }
  })

  for (const disableTransaction of [false, true]) {
    test(`keeps concurrent cloud routes distinct with ${disableTransaction ? 'transactions disabled' : 'the database transaction defaults'}`, async ({
      payload,
      restClient,
    }) => {
      const collection = 'localized-prefix-media'
      const files = [
        textFile({ content: 'English bytes', name: 'same.txt' }),
        textFile({ content: 'French bytes', name: 'same.txt' }),
      ]
      try {
        const writes = await Promise.allSettled(
          files.map(async (file, index) => {
            const locale = index === 0 ? 'en' : 'fr'
            const doc = await payload.create({
              collection,
              data: {},
              disableTransaction,
              file,
              locale,
            })
            return { doc, file, locale } as const
          }),
        )
        const saved = writes.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : [],
        )
        const conflicts = writes.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : [],
        )
        for (const error of conflicts) {
          expect(error).toMatchObject({ status: 409 })
        }
        expect(saved.length).toBeGreaterThanOrEqual(disableTransaction ? 2 : 1)
        expect(new Set(saved.map(({ doc }) => doc.filename)).size).toBe(saved.length)
        for (const { doc, file, locale } of saved) {
          const stored = await payload.findByID({
            id: doc.id,
            collection,
            fallbackLocale: false,
            locale,
          })
          expect(stored.filename).toBe(doc.filename)
          expect(stored.filesize).toBe(file.size)
          const objects = getStoredCloudFiles(stored)
          expect(objects).toHaveLength(1)
          expect(versionedCloudFiles.get(objects[0]!.key)).toEqual(file.data)
          const downloaded = await restClient.GET(
            `/${collection}/file/${encodeURIComponent(doc.filename!)}`,
          )
          expect(downloaded.status).toBe(200)
          expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(file.data)
        }
      } finally {
        versionedCloudFiles.clear()
      }
    })
  }

  test('rejects a signed direct upload whose exact filename another writer has reserved', async ({
    payload,
    restClient,
  }) => {
    const collection = 'localized-prefix-media'
    const { config } = payload.collections[collection]!
    const originalHooks = config.hooks.beforeChange
    const originalHandlers = config.upload.handlers
    config.upload.handlers = [
      localizedCloudAdapter({ collection: config }).staticHandler,
      ...(originalHandlers ?? []),
    ]
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const filename = 'in-flight.txt'
    const winner = textFile({ content: 'winning bytes', name: filename })
    try {
      config.hooks.beforeChange = [
        ...(originalHooks ?? []),
        async ({ data, req }) => {
          if (req.context.holdWriter) {
            started.resolve()
            await release.promise
          }
          return data
        },
      ]
      const writing = payload.create({
        collection,
        context: { holdWriter: true },
        data: {},
        disableTransaction: true,
        file: winner,
        locale: 'en',
      })
      await started.promise
      try {
        const req = await createPayloadRequest({ locale: 'fr', payload })
        const _objectKey = 'direct-object'
        const storageFilePath = `${_objectKey}/${filename}`
        const direct = Buffer.from('other bytes')
        versionedCloudFiles.set(storageFilePath, direct)
        const signedReceipt = createClientUploadReceipt({
          _objectKey,
          collectionSlug: collection,
          filename,
          filePrefix: '',
          req,
          storageFilePath,
        })
        const body = new FormData()
        body.set('_payload', '{}')
        body.set(
          'file',
          JSON.stringify({
            filename,
            mimeType: 'text/plain',
            size: direct.length,
            uploadReference: { _objectKey, prefix: '', signedReceipt },
          }),
        )
        const result = await restClient.POST(`/${collection}?locale=fr`, { auth: false, body })
        expect(result.status).toBe(409)
      } finally {
        release.resolve()
        await writing
      }
      const download = await restClient.GET(`/${collection}/file/${filename}`)
      expect(Buffer.from(await download.arrayBuffer())).toEqual(winner.data)
      expect((await payload.count({ collection })).totalDocs).toBe(1)
    } finally {
      config.hooks.beforeChange = originalHooks
      config.upload.handlers = originalHandlers
      versionedCloudFiles.clear()
    }
  })

  test('checks the prefix with each locale in a compound filename index', async ({ payload }) => {
    const collection = 'localized-prefix-media'
    const create = (prefix: string, locale: 'en' | 'fr') =>
      payload.create({
        collection,
        data: { prefix },
        file: textFile({ content: prefix, name: 'prefix-file.txt' }),
        locale,
      })
    const first = await create('one', 'fr')
    const second = await create('two', 'fr')
    const third = await create('one', 'en')
    expect(first.filename).toBe('prefix-file.txt')
    expect(second.filename).toBe(first.filename)
    expect(third.filename).not.toBe(first.filename)
  })

  test('rejects a rename into another locale’s route when its provider object lives in a separate folder', async ({
    payload,
  }) => {
    const collection = 'localized-prefix-media'
    try {
      const first = await payload.create({
        collection,
        data: { prefix: 'media' },
        file: textFile({ content: 'English bytes', name: 'english.txt' }),
        locale: 'en',
      })
      const french = await payload.update({
        id: first.id,
        collection,
        data: {},
        file: textFile({ content: 'French bytes', name: 'french.txt' }),
        locale: 'fr',
      })
      await expect(
        payload.renameFile({
          id: first.id,
          collection,
          filename: 'english.txt',
          locale: 'fr',
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ status: 409 })
      for (const { key } of getStoredCloudFiles(first)) {
        expect(versionedCloudFiles.get(key)?.toString()).toBe('English bytes')
      }
      for (const { key } of getStoredCloudFiles(french)) {
        expect(versionedCloudFiles.get(key)?.toString()).toBe('French bytes')
      }
    } finally {
      versionedCloudFiles.clear()
    }
  })

  test('keeps the bytes of each successful concurrent local upload', async ({ payload }) => {
    const collection = 'localized-unversioned'
    const { upload } = payload.collections[collection]!.config
    const previous = upload.staticDir
    const directory = await mkdtemp(path.join(tmpdir(), 'payload-localized-filenames-'))
    upload.staticDir = directory
    try {
      const writes = (['en', 'fr'] as const).map(async (locale) => {
        const file = textFile({ content: locale, name: 'same.txt' })
        const doc = await payload.create({
          collection,
          data: {},
          disableTransaction: true,
          file,
          locale,
        })
        return { data: file.data, filename: doc.filename! }
      })
      const results = await Promise.allSettled(writes)
      const saved = results.flatMap((result) =>
        result.status === 'fulfilled' ? [result.value] : [],
      )
      expect(saved.length).toBeGreaterThan(0)
      expect(new Set(saved.map((doc) => doc.filename)).size).toBe(saved.length)
      for (const { data, filename } of saved) {
        expect(await readFile(path.join(directory, filename))).toEqual(data)
      }
    } finally {
      upload.staticDir = previous
      await rm(directory, { force: true, recursive: true })
    }
  })

  test('allows direct edits to the same document without an upload session', async ({
    payload,
  }) => {
    const collection = 'localized-unversioned'
    const { config } = payload.collections[collection]
    const { id } = await payload.create({
      collection,
      data: {},
      file: textFile({ content: 'image', name: 'original.txt' }),
    })
    const hooks = config.hooks.beforeChange
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    config.hooks.beforeChange = [
      ...(hooks ?? []),
      async ({ data, req }) => {
        if (req.context.waitForSecondEdit) {
          entered.resolve()
          await release.promise
        }
        return data
      },
    ]
    const first = payload.update({
      collection,
      id,
      data: { caption: 'first' },
      context: { waitForSecondEdit: true },
      disableTransaction: true,
    })
    try {
      await entered.promise
      await expect(
        payload.update({ collection, id, data: { caption: 'second' }, disableTransaction: true }),
      ).resolves.toMatchObject({ id, caption: 'second' })
    } finally {
      release.resolve()
      config.hooks.beforeChange = hooks
      await first
    }
  })

  test('allows an afterChange hook to save an independent file in another locale', async ({
    payload,
  }) => {
    const collection = 'localized-unversioned'
    const { config } = payload.collections[collection]!
    const previous = config.upload.staticDir
    const directory = await mkdtemp(path.join(tmpdir(), 'payload-nested-localized-file-'))
    config.upload.staticDir = directory
    const originalAfter = config.hooks.afterChange
    try {
      const { id } = await payload.create({
        collection,
        data: {},
        file: textFile({ content: 'old English', name: 'initial.txt' }),
        locale: 'en',
      })
      config.hooks.afterChange = [
        ...(originalAfter ?? []),
        async ({ doc, req }) => {
          if (req.context.nestedAfter) {
            req.context.nestedAfter = false
            await payload.update({
              id,
              collection,
              data: {},
              file: textFile({ content: 'new English', name: 'english.txt' }),
              locale: 'en',
              req,
            })
          }
          return doc
        },
      ]
      await payload.update({
        id,
        collection,
        context: { nestedAfter: true },
        data: {},
        file: textFile({ content: 'French', name: 'french.txt' }),
        locale: 'fr',
      })
      for (const [locale, bytes] of [
        ['fr', 'French'],
        ['en', 'new English'],
      ] as const) {
        const doc = await payload.findByID({ id, collection, locale, fallbackLocale: false })
        expect(await readFile(path.join(directory, doc.filename!), 'utf8')).toBe(bytes)
      }
      expect((await readdir(directory)).sort()).toEqual(['english.txt', 'french.txt'])
    } finally {
      config.hooks.afterChange = originalAfter
      config.upload.staticDir = previous
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('checks another locale’s original, stored variant and request-time variant without filesystem entries', async ({
    payload,
  }) => {
    const collection = 'localized-media'
    const upload = payload.collections[collection]!.config.upload
    const previous = upload.disableLocalStorage
    upload.disableLocalStorage = true
    try {
      for (const stored of [true, false]) {
        const kind = stored ? 'stored' : 'dynamic'
        await payload.db.create({
          collection,
          data: {
            filename: { fr: `${kind}-main.txt` },
            original: { fr: { filename: `${kind}-original.txt` } },
            variants: { fr: { card: { _stored: stored, filename: `${kind}-card.txt` } } },
          },
        })
        for (const desired of [`${kind}-original.txt`, `${kind}-card.txt`]) {
          const doc = await payload.create({
            collection,
            data: {},
            file: textFile({ content: 'new', name: desired }),
            locale: 'en',
            overwriteExistingFiles: true,
          })
          expect(doc.filename).not.toBe(desired)
        }
      }
    } finally {
      upload.disableLocalStorage = previous
    }
  })

  test('releases each filename after a failed write without transactions', async ({ payload }) => {
    const collection = 'localized-prefix-media'
    const config = payload.collections[collection]!.config
    const originalHooks = config.hooks.beforeChange
    const upload = () =>
      payload.create({
        collection,
        data: {},
        disableTransaction: true,
        file: textFile({ content: 'retry', name: 'retry.txt' }),
        locale: 'en',
      })
    try {
      config.hooks.beforeChange = [
        ...(originalHooks ?? []),
        () => {
          throw new Error('Reject upload')
        },
      ]
      await expect(upload()).rejects.toThrow('Reject upload')
      config.hooks.beforeChange = originalHooks
      expect((await upload()).filename).toBe('retry.txt')
    } finally {
      config.hooks.beforeChange = originalHooks
      versionedCloudFiles.clear()
    }
  })

  test('reserves a latest draft original from another locale even without a file on disk', async ({
    payload,
  }) => {
    const collection = 'localized-drafts'
    const { config } = payload.collections[collection]!
    const previous = config.upload.disableLocalStorage
    config.upload.disableLocalStorage = true
    try {
      const { id } = await payload.create({
        collection,
        data: { _status: 'published' },
        file: textFile({ content: 'one', name: 'published.txt' }),
        locale: 'fr',
      })
      await payload.update({
        id,
        collection,
        data: {},
        draft: true,
        file: textFile({ content: 'two', name: 'pending.txt' }),
        locale: 'fr',
      })
      const doc = await payload.create({
        collection,
        data: {},
        file: textFile({ content: 'three', name: 'pending.txt' }),
        locale: 'en',
      })
      expect(doc.filename).not.toBe('pending.txt')
    } finally {
      config.upload.disableLocalStorage = previous
    }
  })
})
