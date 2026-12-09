/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test"] }] -- Tests use the shared fixture wrapper. */
import type { ClientUploadSession, CollectionAfterChangeHook, Payload } from 'payload'

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createPayloadRequest } from 'payload'
import { uploadSessionsCollectionSlug } from 'payload/internal'
import { expect, vi } from 'vitest'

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

test.suite('Localized restore concurrency', { config: './restore-concurrency.config.ts' }, () => {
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
        try {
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
        } finally {
          release.resolve()
          await Promise.allSettled([restore])
          delete versionedCloudFailure.beforeCopy
          versionedCloudFiles.clear()
        }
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
      const sessionWriting = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const lock = payload.db.lockUploadVersionParent?.bind(payload.db)
      const lockSpy =
        lock &&
        vi.spyOn(payload.db, 'lockUploadVersionParent').mockImplementation(async (args) => {
          if (args.req.locale === 'fr') {
            sessionWriting.resolve()
          }
          const started = await lock(args)
          return started
        })
      const append = payload.db.createVersion.bind(payload.db)
      const appendSpy = vi.spyOn(payload.db, 'createVersion').mockImplementation(async (args) => {
        if (args.collectionSlug === collection && args.req?.locale === 'en') {
          writeEntered.resolve()
          await release.promise
        }
        return append(args)
      })
      const restore = payload.restoreFileVersion({
        id: revision!.id,
        collection,
        locale: 'en',
        overrideAccess: true,
      })
      let complete: Promise<Response> | undefined
      try {
        await Promise.race([
          writeEntered.promise,
          restore.then(() => {
            throw new Error('Restore finished before saving its version')
          }),
        ])
        complete = saveFrenchSession({ id: doc.id, payload, restClient })
        await Promise.race([sessionWriting.promise, complete])
        release.resolve()
        const english = await restore
        const saved = await complete
        // A snapshot transaction can conflict and require the caller to retry.
        expect([200, 409]).toContain(saved.status)
        const completed =
          saved.status === 409
            ? await saveFrenchSession({ id: doc.id, payload, restClient })
            : saved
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
      } finally {
        release.resolve()
        await Promise.allSettled([restore, complete])
        appendSpy.mockRestore()
        lockSpy?.mockRestore()
        versionedCloudFiles.clear()
      }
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
        try {
          await Promise.race([firstLocked.promise, first])
          expect(req.transactionID).toBeUndefined()
          const second = Promise.allSettled([start()])
          await Promise.race([secondStarted.promise, second])
          release.resolve()
          const [session, [conflict]] = await Promise.all([first, second])
          expect(conflict).toMatchObject({ status: 'rejected', reason: { status: 409 } })
          expect(req.transactionID).toBeUndefined()
          await cancelUploadSession({ id: String(session.id), req })
        } finally {
          release.resolve()
          await Promise.allSettled([first])
        }
        return doc
      }
      const hooks = payload.collections[collection].config.hooks.afterChange!
      hooks.push(afterChange)
      try {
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
      } finally {
        hooks.splice(hooks.indexOf(afterChange), 1)
        lockSpy.mockRestore()
        versionedCloudFiles.clear()
      }
    },
  )

  test.options(
    'rejects a caller transaction that ended before the restore',
    { db: () => supportsRestore },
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
      const req = await createPayloadRequest({ payload, locale: 'en' })
      const started = await payload.db.lockUploadVersionParent!({ collection, id: doc.id, req })
      expect(started).toBe(true)
      await payload.db.rollbackTransaction(req.transactionID!)
      const before = new Set(versionedCloudFiles.keys())
      try {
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
        expect(new Set(versionedCloudFiles.keys())).toEqual(before)
      } finally {
        versionedCloudFiles.clear()
      }
    },
  )

  test('rejects a restore when the adapter cannot lock its version and removes staged files', async ({
    payload,
  }) => {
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
    const previous = payload.db.lockUploadVersionParent
    try {
      delete payload.db.lockUploadVersionParent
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
    } finally {
      payload.db.lockUploadVersionParent = previous
      versionedCloudFiles.clear()
    }
  })
})
