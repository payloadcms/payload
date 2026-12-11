/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import type {
  ClientUploadSession,
  CollectionAfterChangeHook,
  Payload,
  UploadInstructions,
} from 'payload'

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createPayloadRequest } from 'payload'
import { uploadSessionsCollectionSlug } from 'payload/internal'
import { expect, onTestFinished, vi } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

/* eslint-disable payload/no-relative-monorepo-imports -- Call the session operations with the same request as the upload hook. */
import {
  cancelUploadSession,
  createUploadSession,
} from '../../packages/payload/src/uploads/sessions/operations.js'
/* eslint-enable payload/no-relative-monorepo-imports */
import { test } from '../__helpers/int/vitest.js'
import { getCurrentDatabaseAdapter } from '../dbAdapters.js'
import {
  getStoredCloudFiles,
  versionedCloudFailure,
  versionedCloudFiles,
} from '../plugin-cloud-storage/versionedCloudStorage.js'

const database = getCurrentDatabaseAdapter()
const supportsRestore =
  database.startsWith('postgres') ||
  database.startsWith('sqlite') ||
  database === 'mongodb' ||
  database === 'mongodb-atlas' ||
  database.startsWith('vercel-postgres')
const collection = 'localized-drafts'
const filePath = path.resolve(import.meta.dirname, '../uploads/test-image.png')

async function saveFrenchSession({
  id,
  payload,
  restClient,
}: {
  id: number | string
  payload: Payload
  restClient: RESTClient
}) {
  const bytes = await readFile(filePath)
  const sessions = `/${uploadSessionsCollectionSlug}` as const
  const created = await restClient.POST(`${sessions}?locale=fr`, {
    body: JSON.stringify({
      collectionSlug: collection,
      file: { filename: 'french-session.png', mimeType: 'image/png', size: bytes.length },
      operation: 'update',
      targetID: String(id),
    }),
  })
  if (created.status !== 201) {
    return created
  }
  const session: ClientUploadSession = await created.json()
  const record = await payload.db.findOne<{
    id: number | string
    storage: { object: { storageFilePath: string } }
  }>({ collection: uploadSessionsCollectionSlug, where: { id: { equals: session.id } } })
  versionedCloudFiles.set(record!.storage.object.storageFilePath, bytes)
  const saved = await restClient.POST(`${sessions}/${session.id}/complete?locale=fr`, {
    body: JSON.stringify({ data: { caption: 'new caption' }, draft: true }),
  })
  return saved
}

test.suite('Localized upload concurrency', { config: './concurrency.config.ts' }, () => {
  test.beforeEach(() => {
    versionedCloudFiles.clear()
  })

  test('rejects a signed direct upload whose exact filename another writer has reserved', async ({
    payload,
    restClient,
  }) => {
    const { hooks } = payload.collections[collection].config
    const beforeChange = hooks.beforeChange
    onTestFinished(() => {
      hooks.beforeChange = beforeChange
    })
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const filename = 'in-flight.txt'
    const winner = Buffer.from('winning bytes')
    hooks.beforeChange = [
      ...(beforeChange ?? []),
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
      overrideAccess: true,
      data: {},
      disableTransaction: true,
      file: { name: filename, data: winner, mimetype: 'text/plain', size: winner.length },
      locale: 'en',
    })
    onTestFinished(async () => {
      release.resolve()
      await Promise.allSettled([writing])
    })
    await Promise.race([
      started.promise,
      writing.then(() => {
        throw new Error('Upload finished before reaching beforeChange')
      }),
    ])
    const direct = Buffer.from('other bytes')
    const issued = await restClient.POST('/upload-instructions?locale=fr', {
      body: JSON.stringify({
        collectionSlug: collection,
        filename,
        filesize: direct.length,
        mimeType: 'text/plain',
      }),
    })
    expect(issued.status).toBe(200)
    const instructions: UploadInstructions = await issued.json()
    expect(instructions.file).toMatchObject({
      filename,
      uploadReference: { signedReceipt: expect.any(String) },
    })
    versionedCloudFiles.set(
      `${String(instructions.file.uploadReference._objectKey)}/${filename}`,
      direct,
    )
    const body = new FormData()
    body.set('_payload', '{}')
    body.set('file', JSON.stringify(instructions.file))
    const result = await restClient.POST(`/${collection}?locale=fr`, { body })
    expect(result.status).toBe(409)
    release.resolve()
    await writing
    const download = await restClient.GET(`/${collection}/file/${filename}`)
    expect(download.status).toBe(200)
    expect(Buffer.from(await download.arrayBuffer())).toEqual(winner)
    expect((await payload.count({ collection, overrideAccess: true })).totalDocs).toBe(1)
  })

  for (const restoreKind of ['file', 'full'] as const) {
    test.options(
      `preserves a completed French upload session when an English ${restoreKind} restore resumes`,
      { db: () => supportsRestore },
      async ({ payload, restClient }) => {
        const doc = await payload.create({
          collection,
          overrideAccess: true,
          data: { _status: 'published' },
          filePath,
          locale: 'en',
        })
        const where = { parent: { equals: doc.id } }
        const {
          docs: [revision],
        } = await payload.findVersions({ collection, overrideAccess: true, where })
        await payload.update({
          id: doc.id,
          collection,
          overrideAccess: true,
          draft: true,
          data: { caption: 'previous caption' },
          filePath,
          locale: 'fr',
        })
        const entered = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        versionedCloudFailure.beforeCopy = async () => {
          delete versionedCloudFailure.beforeCopy
          entered.resolve()
          await release.promise
        }
        const restore =
          restoreKind === 'full'
            ? payload.restoreVersion({
                id: String(revision!.id),
                collection,
                draft: true,
                overrideAccess: true,
                locale: 'en',
              })
            : payload.restoreFileVersion({
                id: revision!.id,
                collection,
                overrideAccess: true,
                locale: 'en',
              })
        onTestFinished(async () => {
          release.resolve()
          await Promise.allSettled([restore])
          delete versionedCloudFailure.beforeCopy
        })
        await Promise.race([
          entered.promise,
          restore.then(() => {
            throw new Error('Restore finished before copying the file')
          }),
        ])
        const saved = await saveFrenchSession({ id: doc.id, payload, restClient })
        expect(saved.status).toBe(200)
        expect((await saved.json()).session.status).toBe('completed')
        const filesBeforeRestore = new Set(versionedCloudFiles.keys())
        release.resolve()
        await expect(restore).rejects.toMatchObject({ status: 409 })
        expect(
          await payload.findByID({
            collection,
            id: doc.id,
            overrideAccess: true,
            draft: true,
            locale: 'fr',
            fallbackLocale: false,
          }),
        ).toMatchObject({ caption: 'new caption', filename: 'french-session.png' })
        expect(new Set(versionedCloudFiles.keys())).toEqual(filesBeforeRestore)
      },
    )
  }

  test.options(
    'retains the restored English file when a French session starts during the final version write',
    { db: () => supportsRestore },
    async ({ payload, restClient }) => {
      const doc = await payload.create({
        collection,
        data: { _status: 'published' },
        filePath,
        locale: 'en',
        overrideAccess: true,
      })
      const {
        docs: [revision],
      } = await payload.findVersions({
        collection,
        overrideAccess: true,
        where: { parent: { equals: doc.id } },
      })
      const writeEntered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const { hooks } = payload.collections[collection].config
      const beforeChange = hooks.beforeChange
      const lock = vi.spyOn(payload.db, 'lockUploadVersionParent')
      onTestFinished(() => {
        hooks.beforeChange = beforeChange
        lock.mockRestore()
      })
      hooks.beforeChange = [
        ...(beforeChange ?? []),
        async ({ data, req }) => {
          if (req.locale === 'en') {
            writeEntered.resolve()
            await release.promise
          }
          return data
        },
      ]
      const restore = payload.restoreFileVersion({
        id: revision!.id,
        collection,
        locale: 'en',
        overrideAccess: true,
      })
      const pendingWrites: Promise<unknown>[] = [restore]
      onTestFinished(async () => {
        release.resolve()
        await Promise.allSettled(pendingWrites)
      })
      await Promise.race([
        writeEntered.promise,
        restore.then(() => {
          throw new Error('Restore finished before saving its version')
        }),
      ])
      const complete = saveFrenchSession({ id: doc.id, payload, restClient })
      pendingWrites.push(complete)
      await Promise.race([
        vi.waitUntil(() => lock.mock.calls.some(([{ req }]) => req.locale === 'fr'), {
          timeout: 10_000,
        }),
        complete,
      ])
      release.resolve()
      const english = await restore
      const saved = await complete
      // A snapshot transaction can conflict and require the caller to retry.
      expect([200, 409]).toContain(saved.status)
      const completed =
        saved.status === 409 ? await saveFrenchSession({ id: doc.id, payload, restClient }) : saved
      expect(completed.status).toBe(200)
      const latest = (locale: 'en' | 'fr') =>
        payload.findByID({
          id: doc.id,
          collection,
          draft: true,
          locale,
          fallbackLocale: false,
          overrideAccess: true,
        })
      expect((await latest('en')).filename).toBe(english.filename)
      expect(await latest('fr')).toMatchObject({
        filename: 'french-session.png',
        caption: 'new caption',
      })
    },
  )

  test.options(
    'keeps session transactions separate from each other and the upload that started them',
    { db: () => supportsRestore },
    async ({ payload }) => {
      const {
        docs: [user],
      } = await payload.find({ collection: 'users', overrideAccess: true })
      const firstLocked = Promise.withResolvers<void>()
      const secondStarted = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      // Session creation uses the adapter directly. Hold the first real lock while the other session starts.
      const lock = payload.db.lockUploadVersionParent!.bind(payload.db)
      let attempts = 0
      const lockSpy = vi
        .spyOn(payload.db, 'lockUploadVersionParent')
        .mockImplementation(async (args) => {
          const first = ++attempts === 1
          if (!first) {
            secondStarted.resolve()
          }
          const started = await lock(args)
          if (first) {
            firstLocked.resolve()
            await release.promise
          }
          return started
        })
      const afterChange: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
        if (operation !== 'create') {
          return doc
        }
        const start = () =>
          createUploadSession({
            collectionSlug: collection,
            file: { filename: 'session.png', mimeType: 'image/png', size: 4 },
            operation: 'update',
            req,
            targetID: String(doc.id),
          })
        const first = start()
        const pendingWrites: Promise<unknown>[] = [first]
        onTestFinished(async () => {
          release.resolve()
          await Promise.allSettled(pendingWrites)
        })
        await Promise.race([firstLocked.promise, first])
        expect(req.transactionID).toBeUndefined()
        const second = Promise.allSettled([start()])
        pendingWrites.push(second)
        await Promise.race([secondStarted.promise, second])
        release.resolve()
        const [session, [conflict]] = await Promise.all([first, second])
        expect(conflict).toMatchObject({ status: 'rejected', reason: { status: 409 } })
        expect(req.transactionID).toBeUndefined()
        await cancelUploadSession({ id: String(session.id), req })
        return doc
      }
      const hooks = payload.collections[collection].config.hooks.afterChange!
      hooks.push(afterChange)
      onTestFinished(() => {
        hooks.splice(hooks.indexOf(afterChange), 1)
        lockSpy.mockRestore()
      })
      const doc = await payload.create({
        collection,
        data: { _status: 'published' },
        disableTransaction: true,
        filePath,
        locale: 'en',
        overrideAccess: true,
        user: { ...user!, collection: 'users' },
      })
      const files = getStoredCloudFiles(doc)
      expect(files.length).toBeGreaterThan(0)
      for (const { key } of files) {
        expect(versionedCloudFiles.get(key)).toEqual(await readFile(filePath))
      }
    },
  )

  for (const timing of ['before the restore', 'during the file copy'] as const) {
    test.options(
      `rejects a caller transaction that ended ${timing}`,
      { db: () => supportsRestore },
      async ({ onTestFinished, payload }) => {
        const doc = await payload.create({
          collection,
          data: { _status: 'published' },
          filePath,
          locale: 'en',
          overrideAccess: true,
        })
        const where = { parent: { equals: doc.id } }
        const { docs: versions } = await payload.findVersions({
          collection,
          overrideAccess: true,
          where,
        })
        const req = await createPayloadRequest({ payload, locale: 'en' })
        const started = await payload.db.lockUploadVersionParent!({ collection, id: doc.id, req })
        expect(started).toBe(true)
        const transactionID = req.transactionID!
        onTestFinished(async () => {
          delete versionedCloudFailure.beforeCopy
          await payload.db.rollbackTransaction(transactionID)
        })
        if (timing === 'during the file copy') {
          versionedCloudFailure.beforeCopy = () => payload.db.rollbackTransaction(transactionID)
        } else {
          await payload.db.rollbackTransaction(transactionID)
        }
        const before = new Map(versionedCloudFiles)
        await expect(
          payload.restoreFileVersion({
            id: versions[0]!.id,
            collection,
            locale: 'en',
            overrideAccess: true,
            req,
          }),
        ).rejects.toMatchObject({ status: 409 })
        expect(
          (await payload.findVersions({ collection, overrideAccess: true, where })).docs.map(
            ({ id }) => id,
          ),
        ).toEqual(versions.map(({ id }) => id))
        expect(versionedCloudFiles).toEqual(before)
      },
    )
  }

  test.options(
    'rejects a restore when the adapter cannot lock its version and removes staged files',
    { db: (db) => db === 'd1' || db === 'cosmosdb' || db === 'firestore' },
    async ({ payload }) => {
      const doc = await payload.create({
        collection,
        data: { _status: 'published' },
        filePath,
        locale: 'en',
        overrideAccess: true,
      })
      const where = { parent: { equals: doc.id } }
      const { docs: versions } = await payload.findVersions({
        collection,
        overrideAccess: true,
        where,
      })
      const [revision] = versions
      const before = new Set(versionedCloudFiles.keys())
      const req = await createPayloadRequest({ payload })
      const failure = { message: req.t('error:uploadRestoreRequiresTransactions'), status: 409 }
      const base = { collection, locale: 'en', overrideAccess: true } as const
      await expect(payload.restoreFileVersion({ ...base, id: revision!.id })).rejects.toMatchObject(
        failure,
      )
      await expect(
        payload.restoreVersion({ ...base, id: String(revision!.id), draft: true }),
      ).rejects.toMatchObject(failure)
      expect(
        (await payload.findVersions({ collection, overrideAccess: true, where })).docs.map(
          ({ id }) => id,
        ),
      ).toEqual(versions.map(({ id }) => id))
      expect(new Set(versionedCloudFiles.keys())).toEqual(before)
    },
  )
})
