/* eslint vitest/no-standalone-expect: ["error", { "additionalTestBlockFunctions": ["test", "test.options"] }] -- Tests use the shared fixture wrapper. */
import type { ClientUploadSession, Field, Payload, UploadInstructions } from 'payload'

import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import { EventEmitter, once } from 'node:events'
import { readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { createPayloadRequest } from 'payload'
import { uploadSessionsCollectionSlug } from 'payload/internal'
import * as qs from 'qs-esm'
import sharp from 'sharp'
import { expect, onTestFinished, vi } from 'vitest'

import type { RESTClient } from '../__helpers/shared/RESTClient.js'

/* eslint-disable payload/no-relative-monorepo-imports -- Exercise the internal cleanup lifecycle against saved documents and versions. */
import { scheduleUnreferencedFileCleanup } from '../../packages/payload/src/uploads/fileVersioning/cleanup.js'
/* eslint-enable payload/no-relative-monorepo-imports */
import { test } from '../__helpers/int/vitest.js'
import { databaseAdapterSupportsTransactions } from '../__helpers/shared/databaseAdapterCapabilities.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { Users } from './collections/Users.js'
import {
  mediaWithDisabledPluginSlug,
  referencedCloudMediaSlug,
  unversionedCloudMediaSlug,
  versionedCloudMediaSlug,
  versionedConvertedCloudMediaSlug,
  versionedPublicCloudMediaSlug,
  versionedPublicVariantCloudMediaSlug,
} from './shared.js'
import {
  getStoredCloudFiles,
  localizedCloudAdapter,
  publicVersionedCloudURL,
  referencedVersionedCloudAdapter,
  versionedCloudCalls,
  versionedCloudFailure,
  versionedCloudFiles,
} from './versionedCloudStorage.js'

const firstFile = path.resolve(import.meta.dirname, '../uploads/image.png')
const secondFile = path.resolve(import.meta.dirname, '../uploads/small.png')
const isTransactionalMongoAdapter = (adapter: string) =>
  adapter === 'mongodb' || adapter === 'mongodb-atlas'

const getStoredFiles = async ({
  id,
  collection = versionedCloudMediaSlug,
  payload,
}: {
  collection?: typeof unversionedCloudMediaSlug | typeof versionedCloudMediaSlug
  id: number | string
  payload: Payload
}): Promise<Array<{ key: string; roles: Array<{ type: string }> }>> => {
  const doc = await payload.db.findOne({
    collection,
    where: { id: { equals: id } },
  })
  return getStoredCloudFiles(doc)
}

async function storeSessionFile({
  bytes,
  payload,
  session,
}: {
  bytes: Buffer
  payload: Payload
  session: ClientUploadSession
}) {
  const record = await payload.db.findOne<{
    id: number | string
    storage: { object: { storageFilePath: string } }
  }>({
    collection: uploadSessionsCollectionSlug,
    where: { id: { equals: session.id } },
  })
  const key = record!.storage.object.storageFilePath
  versionedCloudFiles.set(key, bytes)
  return key
}

const sessionsPath = `/${uploadSessionsCollectionSlug}` as const

function startLocalizedUpload({
  filename,
  locale,
  restClient,
  size,
  targetID,
}: {
  filename: string
  locale?: string
  restClient: RESTClient
  size: number
  targetID: number | string
}) {
  const query = qs.stringify({ locale }, { addQueryPrefix: true })
  return restClient.POST(`${sessionsPath}${query}`, {
    body: JSON.stringify({
      collectionSlug: 'localized-cloud',
      file: { filename, mimeType: 'image/png', size },
      operation: 'update',
      targetID: String(targetID),
    }),
  })
}

async function prepareLocalizedFormUpload({
  payload,
  restClient,
}: {
  payload: Payload
  restClient: RESTClient
}) {
  const collection = 'localized-cloud'
  const document = await payload.create({ collection, data: {}, filePath: firstFile })
  const bytes = await readFile(secondFile)
  const sessions = `/${uploadSessionsCollectionSlug}` as const
  const created = await restClient.POST(`${sessions}?locale=fr`, {
    body: JSON.stringify({
      collectionSlug: collection,
      file: { filename: 'retry.png', mimeType: 'image/png', size: bytes.length },
      operation: 'update',
      targetID: String(document.id),
    }),
  })
  expect(created.status).toBe(201)
  const session: ClientUploadSession = await created.json()
  const path = `${sessions}/${session.id}` as const
  const key = await storeSessionFile({ bytes, payload, session })
  const storage = await restClient.POST(`${path}/storage`)
  expect(storage.status).toBe(200)
  const { file } = await storage.json()
  const form = new FormData()
  form.set('_payload', '{}')
  form.set('file', JSON.stringify(file))
  const submit = () => restClient.PATCH(`/${collection}/${document.id}?locale=fr`, { body: form })
  return { bytes, collection, documentID: document.id, key, path, session, submit } as const
}

test.suite('versioned cloud storage', { config: './config.ts' }, () => {
  let finishPendingSave: (() => Promise<unknown>) | undefined

  test('serves both localized uploads when their prefixes normalize to the same folder', async ({
    payload,
    restClient,
  }) => {
    const collection = 'localized-cloud'
    const englishBytes = await readFile(firstFile)
    const frenchBytes = await readFile(secondFile)
    const english = await payload.create({
      collection,
      data: { prefix: 'one/two' },
      file: {
        name: 'photo.png',
        data: englishBytes,
        mimetype: 'image/png',
        size: englishBytes.length,
      },
      locale: 'en',
    })
    const french = await payload.create({
      collection,
      data: { prefix: 'one//two' },
      file: {
        name: 'photo.png',
        data: frenchBytes,
        mimetype: 'image/png',
        size: frenchBytes.length,
      },
      locale: 'fr',
    })

    expect(french.prefix).toBe(english.prefix)
    expect(french.url).not.toBe(english.url)
    for (const [doc, bytes] of [
      [english, englishBytes],
      [french, frenchBytes],
    ] as const) {
      const url = new URL(doc.url!, restClient.serverURL)
      const download = await restClient.GET(`/${url.pathname.slice('/api/'.length)}${url.search}`)
      expect(download.status).toBe(200)
      expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes)
    }
  })

  test('restores a historical file into the current shared prefix', async ({ payload }) => {
    const collection = 'localized-cloud'
    const doc = await payload.create({
      collection,
      data: { prefix: 'before' },
      filePath: firstFile,
      locale: 'en',
    })
    const {
      docs: [revision],
    } = await payload.findVersions({ collection, where: { parent: { equals: doc.id } } })
    await payload.update({
      collection,
      id: doc.id,
      data: { prefix: 'after' },
      filePath: secondFile,
      locale: 'en',
    })
    const restored = await payload.restoreFileVersion({
      collection,
      id: revision!.id,
      locale: 'en',
    })
    expect(restored.prefix).toBe('after')
    expect(
      versionedCloudFiles.get(
        path.posix.join(restored.prefix!, restored._objectKey!, restored.filename!),
      ),
    ).toEqual(await readFile(firstFile))
  })
  test('copies every localized representation into the duplicate prefix', async ({ payload }) => {
    const collection = 'localized-cloud'
    const source = await payload.create({
      collection,
      data: { prefix: 'source' },
      filePath: firstFile,
      locale: 'en',
    })
    const copy = await payload.duplicate({
      collection,
      id: source.id,
      data: { prefix: 'copies' },
      locale: 'en',
    })
    const objects = getStoredCloudFiles(copy)
    expect(objects.length).toBeGreaterThan(0)
    for (const { key } of objects) {
      expect(key.startsWith('copies/')).toBe(true)
      expect(versionedCloudFiles.has(key)).toBe(true)
    }
    expect(
      versionedCloudFiles.get(path.posix.join(copy.prefix!, copy._objectKey!, copy.filename!)),
    ).toEqual(await readFile(firstFile))
  })
  test('keeps the shared prefix while another locale owns a file', async ({ payload }) => {
    const collection = 'localized-cloud'
    const doc = await payload.create({
      collection,
      data: { prefix: 'english' },
      filePath: firstFile,
      locale: 'en',
    })
    const before = new Map(versionedCloudFiles)
    await expect(
      payload.update({
        collection,
        id: doc.id,
        data: { prefix: 'french' },
        filePath: secondFile,
        locale: 'fr',
      }),
    ).rejects.toMatchObject({ status: 400 })
    expect((await payload.findByID({ collection, id: doc.id, locale: 'en' })).prefix).toBe(
      'english',
    )
    expect(versionedCloudFiles).toEqual(before)
  })
  test.afterEach(async () => {
    // A failed assertion can leave a request waiting in a hook. Finish it before clearing storage.
    if (finishPendingSave) {
      await Promise.allSettled([finishPendingSave()])
      finishPendingSave = undefined
    }
    delete publicVersionedCloudURL.signature
    versionedCloudFiles.clear()
    versionedCloudCalls.afterChanges = 0
    versionedCloudCalls.deletes.length = 0
    versionedCloudCalls.moves = 0
    versionedCloudCalls.uploads = 0
    versionedCloudFailure.afterChange = false
    versionedCloudFailure.beforeCopy = undefined
    versionedCloudFailure.beforeUpload = undefined
    versionedCloudFailure.deleteKey = undefined
    versionedCloudFailure.uploadNumber = 0
  })

  test('rejects unsigned custom client uploads during localized collection initialization', async () => {
    const configure = (localized: boolean) =>
      buildConfigWithDefaults({
        config: {
          collections: [Users, { slug: 'custom-uploads', fields: [], upload: { localized } }],
          localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
          plugins: [
            cloudStoragePlugin({
              collections: { 'custom-uploads': { adapter: referencedVersionedCloudAdapter } },
            }),
          ],
        },
        suite: 'custom-upload-receipts',
      }).then(() => undefined)
    await expect(configure(false)).resolves.toBeUndefined()
    await expect(configure(true)).rejects.toThrow(/custom-uploads.*requiresUploadReceipt/)
  })

  test('rejects unsigned custom HTTP instructions before returning a storage URL', async ({
    payload,
    restClient,
  }) => {
    const collectionSlug = 'localized-cloud'
    const capability = payload.collections[collectionSlug].config.upload.uploadInstructions!
    const generate = capability.generate
    onTestFinished(() => {
      capability.generate = generate
    })
    capability.generate = ({ filename, filesize, mimeType }) => ({
      type: 'http',
      file: { filename, mimeType, size: filesize, uploadReference: {} },
      request: { method: 'PUT', url: 'https://storage.example.test/file' },
    })
    const issueInstructions = () =>
      restClient.POST('/upload-instructions?locale=fr', {
        body: JSON.stringify({
          collectionSlug,
          filename: 'custom.png',
          filesize: 10,
          mimeType: 'image/png',
        }),
      })
    const result = await issueInstructions()
    expect(result.status).toBe(400)
    expect(await result.json()).toMatchObject({
      errors: [{ message: 'Invalid upload reference.' }],
    })
    capability.generate = async (args) => ({
      type: 'http',
      file: (await generate(args)).file,
      request: { method: 'PUT', url: 'https://storage.example.test/file' },
    })
    const signed = await issueInstructions()
    expect(signed.status).toBe(200)
    expect(await signed.json()).toMatchObject({
      file: { uploadReference: { signedReceipt: expect.any(String) } },
    })
  })

  test('rejects a nested adapter metadata path during collection initialization', async () => {
    await expect(
      buildConfigWithDefaults({
        config: {
          collections: [
            Users,
            {
              slug: 'localized-cloud',
              fields: [
                { name: 'metadata', type: 'group', fields: [{ name: 'language', type: 'text' }] },
              ],
              upload: { localized: true },
            },
          ],
          localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
          plugins: [
            cloudStoragePlugin({
              collections: {
                'localized-cloud': {
                  adapter: (args) => ({
                    ...localizedCloudAdapter(args),
                    fileSpecificFields: ['metadata.language'],
                  }),
                },
              },
            }),
          ],
        },
        suite: 'localized-adapter-schema',
      }).then(() => undefined),
    ).rejects.toThrow(/metadata.language.*root field/)
  })

  test('validates the storage shape of declared adapter file metadata', async () => {
    const invalid: Field[] = [
      {
        name: 'details',
        type: 'group',
        fields: [{ name: 'entries', type: 'array', fields: [{ name: 'title', type: 'text' }] }],
      },
      {
        name: 'details',
        type: 'group',
        fields: [{ name: 'owners', type: 'relationship', relationTo: 'users' }],
      },
      { name: 'details', type: 'blocks', blocks: [{ slug: 'entry', fields: [] }] },
      { name: 'details', type: 'text', hasMany: true },
      { name: 'details', type: 'text', virtual: true },
      { type: 'row', fields: [{ name: 'details', type: 'text' }] },
    ]
    const build = (field: Field) =>
      buildConfigWithDefaults({
        config: {
          collections: [
            Users,
            { slug: 'localized-cloud', fields: [field], upload: { localized: true } },
          ],
          localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
          plugins: [
            cloudStoragePlugin({
              collections: {
                'localized-cloud': {
                  adapter: (args) => ({
                    ...localizedCloudAdapter(args),
                    fileSpecificFields: ['details'],
                  }),
                },
              },
            }),
          ],
        },
        suite: 'localized-adapter-field-types',
      })
    for (const field of invalid) {
      await expect(build(field)).rejects.toThrow(/details.*(root field|JSON)/)
    }
    const config = await build({
      name: 'details',
      type: 'group',
      fields: [
        { name: 'format', type: 'text' },
        { name: 'properties', type: 'json' },
      ],
    })
    const collection = config.collections.find(({ slug }) => slug === 'localized-cloud')!
    expect(
      collection.fields.find((field) => 'name' in field && field.name === 'details'),
    ).toMatchObject({ localized: true })
  })

  test('rejects a shared object key override in a localized cloud collection', async () => {
    await expect(
      buildConfigWithDefaults({
        config: {
          collections: [
            Users,
            {
              slug: 'localized-cloud',
              fields: [
                { name: '_objectKey', type: 'text', localized: false },
                { name: 'storageMarker', type: 'text' },
              ],
              upload: { localized: true },
            },
          ],
          localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
          plugins: [
            cloudStoragePlugin({
              collections: { 'localized-cloud': { adapter: localizedCloudAdapter } },
            }),
          ],
        },
        suite: 'localized-object-key-schema',
      }),
    ).rejects.toThrow(/_objectKey.*must be localized/)
  })

  test('keeps localized adapter field schemas when cloud storage is disabled', async () => {
    const config = await buildConfigWithDefaults({
      config: {
        collections: [
          Users,
          {
            slug: 'localized-cloud',
            fields: [{ name: 'storageMarker', type: 'text' }],
            upload: { localized: true },
          },
        ],
        localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
        plugins: [
          cloudStoragePlugin({
            collections: { 'localized-cloud': { adapter: localizedCloudAdapter } },
            enabled: false,
          }),
        ],
      },
      suite: 'localized-disabled-adapter-schema',
    })
    const collection = config.collections.find(({ slug }) => slug === 'localized-cloud')!
    expect(
      collection.fields.find((field) => 'name' in field && field.name === 'storageMarker'),
    ).toMatchObject({
      localized: true,
    })
  })

  test('localizes adapter metadata and the managed object key while keeping the prefix shared', ({
    payload,
  }) => {
    const { fields } = payload.collections['localized-cloud'].config
    for (const name of ['storageMarker', '_objectKey', 'url', 'original']) {
      expect(fields.find((field) => 'name' in field && field.name === name)).toMatchObject({
        localized: true,
      })
    }
    expect(fields.find((field) => 'name' in field && field.name === 'prefix')).not.toMatchObject({
      localized: true,
    })
  })

  test('writes and removes exact cloud objects and adapter metadata in each locale', async ({
    payload,
  }) => {
    const collection = 'localized-cloud' as const
    const en = await payload.create({
      collection,
      data: { prefix: 'docs' },
      filePath: firstFile,
      locale: 'en',
    })
    const fr = await payload.update({
      id: en.id,
      collection,
      data: {},
      filePath: secondFile,
      locale: 'fr',
    })
    const english = await payload.findByID({
      id: en.id,
      collection,
      locale: 'en',
      fallbackLocale: false,
    })
    expect(english.storageMarker).toBeTruthy()
    expect(fr.storageMarker).toBeTruthy()
    expect(fr.storageMarker).not.toBe(english.storageMarker)
    expect(versionedCloudFiles.get(english.storageMarker!)).toEqual(await readFile(firstFile))
    expect(versionedCloudFiles.get(fr.storageMarker!)).toEqual(await readFile(secondFile))
    const before = [...versionedCloudFiles.keys()].sort()
    versionedCloudFailure.beforeCopy = () => Promise.reject(new Error('Cloud copy failed'))
    await expect(
      payload.renameFile({ id: en.id, collection, filename: 'renamed.png', locale: 'fr' }),
    ).rejects.toThrow('Cloud copy failed')
    expect([...versionedCloudFiles.keys()].sort()).toEqual(before)
    const current = await payload.findByID({
      id: en.id,
      collection,
      locale: 'fr',
      fallbackLocale: false,
    })
    expect(current.filename).toBe(fr.filename)
    const replacement = await payload.update({
      id: en.id,
      collection,
      data: {},
      filePath: firstFile,
      locale: 'fr',
    })
    expect(replacement._objectKey).toBeTruthy()
    expect(replacement._objectKey).not.toBe(fr._objectKey)
    const writeMetadataForFile = ({ marker, objectKey }: { marker: string; objectKey: string }) =>
      payload.update({
        collection,
        data: { storageMarker: marker },
        locale: 'fr',
        where: { and: [{ id: { equals: en.id } }, { _objectKey: { equals: objectKey } }] },
      })
    expect(
      (await writeMetadataForFile({ marker: 'superseded', objectKey: fr._objectKey! })).docs,
    ).toHaveLength(0)
    expect(
      (await writeMetadataForFile({ marker: 'current', objectKey: replacement._objectKey! })).docs,
    ).toMatchObject([{ storageMarker: 'current' }])
    const unchangedEnglish = await payload.findByID({
      id: en.id,
      collection,
      locale: 'en',
      fallbackLocale: false,
    })
    expect(unchangedEnglish.storageMarker).toBe(english.storageMarker)
    const removed = await payload.update({
      id: en.id,
      collection,
      data: { filename: null },
      locale: 'fr',
      fallbackLocale: false,
    })
    expect(removed.storageMarker).toBeFalsy()
    const storedAfterRemoval = new Map(versionedCloudFiles)
    const versions = () =>
      payload.findVersions({ collection, where: { parent: { equals: en.id } } })
    const retained = (await versions()).docs.map(({ id }) => id)
    const retry = await payload.update({
      id: en.id,
      collection,
      data: { filename: null },
      locale: 'fr',
    })
    expect(retry.updatedAt).toBe(removed.updatedAt)
    expect((await versions()).docs.map(({ id }) => id)).toEqual(retained)
    expect(versionedCloudFiles).toEqual(storedAfterRemoval)
    expect(versionedCloudFiles.get(english.storageMarker!)).toEqual(await readFile(firstFile))
    await payload.delete({ id: en.id, collection })
    for (const key of before) {
      expect(versionedCloudFiles.has(key)).toBe(false)
      expect(versionedCloudCalls.deletes.filter((deleted) => deleted === key)).toHaveLength(1)
    }
  })

  test('requires a configured locale when issuing client and session instructions', async ({
    restClient,
  }) => {
    for (const locale of ['invalid', 'all', '*']) {
      const direct = await restClient.POST(`/upload-instructions?locale=${locale}`, {
        body: JSON.stringify({
          collectionSlug: 'localized-cloud',
          filename: 'upload.png',
          filesize: 10,
          mimeType: 'image/png',
        }),
      })
      expect(direct.status).toBe(400)
      const session = await restClient.POST(`/${uploadSessionsCollectionSlug}?locale=${locale}`, {
        body: JSON.stringify({
          collectionSlug: 'localized-cloud',
          file: { filename: 'upload.png', size: 10, mimeType: 'image/png' },
          operation: 'create',
        }),
      })
      expect(session.status).toBe(400)
    }
  })

  test('requires fresh managed instructions after enabling file localization', async ({
    payload,
    restClient,
  }) => {
    const collectionSlug = 'localized-cloud'
    const upload = payload.collections[collectionSlug].config.upload
    const bytes = await readFile(firstFile)
    const initialLocalized = upload.localized
    onTestFinished(() => {
      upload.localized = initialLocalized
    })
    upload.localized = false
    const issued = await restClient.POST('/upload-instructions', {
      body: JSON.stringify({
        collectionSlug,
        filename: 'old.png',
        filesize: bytes.length,
        mimeType: 'image/png',
      }),
    })
    expect(issued.status).toBe(200)
    const instructions: UploadInstructions = await issued.json()
    upload.localized = initialLocalized
    versionedCloudFiles.set(
      `${String(instructions.file.uploadReference._objectKey)}/old.png`,
      bytes,
    )
    const form = new FormData()
    form.set('_payload', '{}')
    form.set('file', JSON.stringify(instructions.file))
    const saved = await restClient.POST(`/${collectionSlug}?locale=fr`, { body: form })
    expect(saved.status).toBe(400)
    expect((await payload.count({ collection: collectionSlug })).totalDocs).toBe(0)
  })

  for (const collectionSlug of ['localized-cloud', 'localized-staging'] as const) {
    test(`binds ${collectionSlug} upload instructions to the issuance locale`, async ({
      payload,
      restClient,
    }) => {
      const bytes = await readFile(firstFile)
      const issued = await restClient.POST('/upload-instructions?locale=fr', {
        body: JSON.stringify({
          collectionSlug,
          filename: 'french.png',
          filesize: bytes.length,
          mimeType: 'image/png',
        }),
      })
      expect(issued.status).toBe(200)
      const instructions: UploadInstructions = await issued.json()
      if (instructions.type === 'http') {
        const uploadPath = new URL(instructions.request.url, restClient.serverURL).pathname.slice(
          payload.config.routes.api.length,
        ) as `/${string}`
        const response = await restClient.PUT(uploadPath, {
          body: bytes,
          headers: instructions.request.headers,
        })
        // eslint-disable-next-line @vitest/no-conditional-expect -- Only the staged-file fixture uses HTTP to transfer the bytes.
        expect(response.status).toBe(204)
      } else {
        versionedCloudFiles.set(
          `${String(instructions.file.uploadReference._objectKey)}/${instructions.file.filename}`,
          bytes,
        )
      }

      const form = new FormData()
      form.set('_payload', '{}')
      form.set('file', JSON.stringify(instructions.file))
      const wrongLocale = await restClient.POST(`/${collectionSlug}?locale=en`, { body: form })
      expect(wrongLocale.status).toBe(400)
      expect((await wrongLocale.json()).errors[0].message).toMatch(/upload reference/i)
      expect((await payload.count({ collection: collectionSlug })).totalDocs).toBe(0)
      expect((await restClient.POST(`/${collectionSlug}?locale=fr`, { body: form })).status).toBe(
        201,
      )
    })
  }

  test('rejects another edit to a document with an unfinished localized upload session and allows a retry', async ({
    payload,
    restClient,
  }) => {
    const collection = 'localized-cloud'

    const first = await payload.create({ collection, data: {}, filePath: firstFile })
    const other = await payload.create({ collection, data: {}, filePath: secondFile })
    const bytes = await readFile(secondFile)
    const start = (locale: string, targetID = String(first.id)) =>
      startLocalizedUpload({
        filename: `replacement-${locale}.png`,
        locale,
        restClient,
        size: bytes.length,
        targetID,
      })
    let targetID = String(first.id)
    if (typeof first.id === 'number') {
      targetID = `0${targetID}`
    } else if (payload.db.name === 'mongoose' || payload.db.name === 'postgres') {
      // MongoDB ObjectIDs and PostgreSQL UUIDs also accept uppercase hex digits.
      targetID = targetID.toUpperCase()
    }
    const created = await start('fr', targetID)
    expect(created.status).toBe(201)
    const session: ClientUploadSession = await created.json()
    const competing = await start('en')
    expect(competing.status).toBe(409)
    const { errors } = await competing.json()
    expect(errors[0].message).toMatch(/finish or cancel.*try again/i)
    const config = payload.collections[collection].config
    const updateAccess = config.access.update
    onTestFinished(() => {
      config.access.update = updateAccess
    })
    config.access.update = () => ({ id: { equals: other.id } })
    await expect(
      payload.update({ collection, id: first.id, data: {}, overrideAccess: false }),
    ).rejects.toMatchObject({ status: 403 })
    config.access.update = updateAccess
    const edit = (id: typeof first.id) =>
      payload.update({
        id,
        collection,
        data: {},
        filePath: firstFile,
        locale: 'en',
      })
    await expect(edit(first.id)).rejects.toMatchObject({ status: 409, message: errors[0].message })
    expect((await edit(other.id)).id).toBe(other.id)
    expect((await restClient.DELETE(`${sessionsPath}/${session.id}`)).status).toBe(200)
    expect((await edit(first.id)).id).toBe(first.id)

    const retried = await start('en')
    expect(retried.status).toBe(201)
    const retrySession: ClientUploadSession = await retried.json()
    await storeSessionFile({ bytes, payload, session: retrySession })
    const saved = await restClient.POST(`${sessionsPath}/${retrySession.id}/complete`, {
      body: JSON.stringify({ data: {} }),
    })
    expect(saved.status).toBe(200)
    expect((await saved.json()).doc.id).toBe(first.id)
    expect((await edit(first.id)).id).toBe(first.id)
  })

  test('keeps a localized upload session active until its document save finishes', async ({
    payload,
    restClient,
  }) => {
    const collection = 'localized-cloud'
    const doc = await payload.create({ collection, data: {}, filePath: firstFile })
    const bytes = await readFile(secondFile)

    const create = () =>
      startLocalizedUpload({
        filename: 'slow.png',
        restClient,
        size: bytes.length,
        targetID: doc.id,
      })
    const response = await create()
    expect(response.status).toBe(201)
    const session: ClientUploadSession = await response.json()
    await storeSessionFile({ bytes, payload, session })

    const gate = new EventEmitter()
    const reachedHook = once(gate, 'afterChange')
    const released = once(gate, 'release')
    const hooks = payload.collections[collection].config.hooks
    const original = hooks.afterChange
    onTestFinished(() => {
      hooks.afterChange = original
    })
    hooks.afterChange = [
      ...original,
      async () => {
        gate.emit('afterChange')
        await released
      },
    ]
    const finishing = restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data: {} }),
    })
    finishPendingSave = () => {
      gate.emit('release')
      return finishing
    }
    await Promise.race([
      reachedHook,
      finishing.then(() => {
        throw new Error('The save did not reach afterChange')
      }),
    ])
    const observed = await restClient.GET(`${sessionsPath}/${session.id}`)
    expect(observed.status).toBe(200)
    expect((await observed.json()).status).toBe('active')
    expect((await create()).status).toBe(409)
    gate.emit('release')
    expect((await finishing).status).toBe(200)
    expect((await create()).status).toBe(201)
  })

  for (const [recovery, outcome] of [
    ['none', 'saves its version'],
    ['form', 'retries a failed version through the form without transactions'],
    ['session', 'retries a failed version through the session without transactions'],
    ['cancel', 'cancels after a version fails'],
  ] as const) {
    const retriesPartialWrite = recovery === 'form' || recovery === 'session'
    test.options(
      `keeps the upload session until a form update ${outcome}`,
      {
        db: (adapter) => !retriesPartialWrite || !databaseAdapterSupportsTransactions({ adapter }),
      },
      async ({ payload, restClient }) => {
        const collection = 'localized-cloud'
        const doc = await payload.create({ collection, data: {}, filePath: firstFile })
        const bytes = await readFile(secondFile)

        const start = (locale: string) =>
          startLocalizedUpload({
            filename: 'replacement.png',
            locale,
            restClient,
            size: bytes.length,
            targetID: doc.id,
          })
        const created = await start('fr')
        expect(created.status).toBe(201)
        const session: ClientUploadSession = await created.json()
        const sessionPath = `${sessionsPath}/${session.id}` as const
        const uploadedKey = await storeSessionFile({ bytes, payload, session })
        const storage = await restClient.POST(`${sessionPath}/storage`)
        expect(storage.status).toBe(200)
        const { file } = await storage.json()
        const form = new FormData()
        form.set('_payload', '{}')
        form.set('file', JSON.stringify(file))
        const complete = () =>
          restClient.POST(`${sessionPath}/complete`, { body: JSON.stringify({ data: {} }) })

        const gate = new EventEmitter()
        const entered = once(gate, 'version')
        const released = once(gate, 'release')
        const submit = () => restClient.PATCH(`/${collection}/${doc.id}?locale=fr`, { body: form })
        // No collection hook runs between storing the document and inserting its version.
        const writeVersion = payload.db.createVersion.bind(payload.db)
        const firstVersionWrite = vi
          .spyOn(payload.db, 'createVersion')
          .mockImplementationOnce(async (args) => {
            gate.emit('version')
            await released
            if (recovery !== 'none') {
              throw new Error('Test version write failure')
            }
            return writeVersion(args)
          })
        onTestFinished(() => {
          firstVersionWrite.mockRestore()
        })
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
        onTestFinished(() => {
          vi.useRealTimers()
        })
        const saving = submit()
        finishPendingSave = () => {
          gate.emit('release')
          return saving
        }
        await Promise.race([
          entered,
          saving.then((response) => {
            throw new Error(`Form returned ${response.status} before writing its version`)
          }),
        ])
        const listed = await restClient.GET(sessionsPath)
        expect((await listed.json()).docs).toContainEqual(
          expect.objectContaining({ id: session.id, status: 'active' }),
        )
        // Advance beyond the original lease while the write is still pending.
        const readLeaseExpiry = async () => {
          const stored = await payload.db.findOne<{ finalizingUntil: string; id: number | string }>(
            {
              collection: uploadSessionsCollectionSlug,
              where: { id: { equals: session.id } },
            },
          )
          return Date.parse(stored!.finalizingUntil)
        }
        const expires = await readLeaseExpiry()
        await vi.advanceTimersByTimeAsync(4 * 60 * 1000)
        await expect.poll(readLeaseExpiry).toBeGreaterThan(expires)
        vi.setSystemTime(expires + 1)
        expect((await start('en')).status).toBe(409)
        expect((await submit()).status).toBe(409)
        expect((await complete()).status).toBe(409)
        expect((await restClient.DELETE(sessionPath)).status).toBe(409)
        gate.emit('release')

        expect((await saving).status).toBe(recovery === 'none' ? 200 : 500)
        vi.useRealTimers()
        if (recovery !== 'none') {
          const observed = await restClient.GET(sessionPath)
          expect((await observed.json()).status).toBe('pending')
        }
        if (recovery === 'cancel') {
          await restClient.DELETE(sessionPath)
          const cancelled = await restClient.GET(sessionPath)
          expect((await cancelled.json()).status).toBe('cancelled')
          return
        }
        if (retriesPartialWrite) {
          // The document is already stored, but its version still needs to be written on retry.
          const partial = await payload.findByID({
            id: doc.id,
            collection,
            fallbackLocale: false,
            locale: 'fr',
          })
          expect(partial.filename).toBe('replacement.png')
        }
        expect(versionedCloudFiles.get(uploadedKey)).toEqual(bytes)
        const recovered = recovery === 'form' ? await submit() : await complete()
        expect(recovered.status).toBe(200)
        const versions = await payload.findVersions({
          collection,
          locale: 'fr',
          where: {
            and: [
              { parent: { equals: doc.id } },
              { 'version.filename': { equals: 'replacement.png' } },
            ],
          },
        })
        expect(versions.totalDocs).toBe(1)
        expect((await start('en')).status).toBe(201)
      },
    )
  }

  for (const recovery of [
    'complete the session',
    'start another upload',
    'lost acknowledgement',
  ] as const) {
    test.options(
      `recovers a saved form after a failed session completion write: ${recovery}`,
      { db: (adapter) => adapter === 'sqlite' },
      async ({ onTestFinished, payload, restClient }) => {
        const { collection, documentID, path, submit } = await prepareLocalizedFormUpload({
          payload,
          restClient,
        })
        const versions = () =>
          payload.findVersions({
            collection,
            locale: 'fr',
            where: { parent: { equals: documentID } },
          })
        const before = (await versions()).totalDocs
        const { drizzle } = payload.db
        // SQLite FAIL in an AFTER trigger preserves the written row but reports an error.
        const lostAcknowledgement = recovery === 'lost acknowledgement'
        await drizzle.run(`CREATE TRIGGER reject_session_completion
          ${lostAcknowledgement ? 'AFTER' : 'BEFORE'} UPDATE OF status ON payload_upload_sessions
          WHEN NEW.status = 'completed'
          BEGIN SELECT RAISE(${lostAcknowledgement ? 'FAIL' : 'ABORT'}, 'Session completion unavailable'); END`)
        onTestFinished(async () => {
          await drizzle.run('DROP TRIGGER IF EXISTS reject_session_completion')
        })
        const response = await submit()
        expect(response.status).toBe(200)
        expect((await response.json()).doc).toMatchObject({ id: documentID, filename: 'retry.png' })
        expect((await versions()).totalDocs).toBe(before + 1)
        await drizzle.run('DROP TRIGGER reject_session_completion')
        if (recovery === 'complete the session') {
          expect((await restClient.POST(`${path}/complete`, { body: '{}' })).status).toBe(200)
        }
        const next = await startLocalizedUpload({
          filename: 'next.png',
          locale: 'en',
          restClient,
          size: 100,
          targetID: documentID,
        })
        expect(next.status).toBe(201)
        expect(await (await restClient.GET(path)).json()).toMatchObject({
          documentID: String(documentID),
          status: 'completed',
        })
        expect((await versions()).totalDocs).toBe(before + 1)
      },
    )
  }

  test('a finished form cannot release a lease renewed by another request', async ({
    onTestFinished,
    payload,
    restClient,
  }) => {
    const { collection, path, session, submit } = await prepareLocalizedFormUpload({
      payload,
      restClient,
    })
    const hooks = payload.collections[collection].config.hooks
    const previous = hooks.afterChange
    onTestFinished(() => {
      hooks.afterChange = previous
    })
    const renewedUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    hooks.afterChange = [
      ...previous,
      async () => {
        await payload.update({
          id: session.id,
          collection: uploadSessionsCollectionSlug,
          data: { finalizingUntil: renewedUntil },
          overrideAccess: true,
        })
      },
    ]
    expect((await submit()).status).toBe(409)
    expect(await (await restClient.GET(path)).json()).toMatchObject({ status: 'active' })
    const stored = await payload.findByID({
      id: session.id,
      collection: uploadSessionsCollectionSlug,
      overrideAccess: true,
      showHiddenFields: true,
    })
    expect(stored.finalizingUntil).toBe(renewedUntil)
  })

  for (const retry of ['form', 'session'] as const) {
    test.options(
      `retains the uploaded file for a ${retry} retry after transaction rollback`,
      { db: (adapter) => databaseAdapterSupportsTransactions({ adapter }) },
      async ({ onTestFinished, payload, restClient }) => {
        const { bytes, collection, key, path, submit } = await prepareLocalizedFormUpload({
          payload,
          restClient,
        })
        // No collection hook runs between writing the document and inserting its version.
        const versionWrite = vi
          .spyOn(payload.db, 'createVersion')
          .mockRejectedValueOnce(new Error('Version insert failed'))
        onTestFinished(() => {
          versionWrite.mockRestore()
        })
        expect((await submit()).status).toBe(500)
        expect(await (await restClient.GET(path)).json()).toMatchObject({ status: 'pending' })
        expect(versionedCloudFiles.get(key)).toEqual(bytes)

        const saved =
          retry === 'form'
            ? await submit()
            : await restClient.POST(`${path}/complete`, { body: JSON.stringify({ data: {} }) })
        expect(saved.status).toBe(200)
        expect(await (await restClient.GET(path)).json()).toMatchObject({ status: 'completed' })
        const download = await restClient.GET(`/${collection}/file/retry.png?locale=fr`)
        expect(download.status).toBe(200)
        expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes)
      },
    )
  }

  for (const nameSetting of ['with', 'without']) {
    test(`preserves the stored file of a custom segmented upload ${nameSetting} an adapter name`, async ({
      payload,
      restClient,
    }) => {
      const collection = 'localized-cloud'
      const doc = await payload.create({ collection, data: {}, filePath: firstFile })

      const upload = payload.collections[collection].config.upload
      const adapterName = upload.adapter
      onTestFinished(() => {
        upload.adapter = adapterName
      })
      if (nameSetting === 'without') {
        delete upload.adapter
      }
      const bytes = await readFile(secondFile)
      const created = await startLocalizedUpload({
        filename: 'custom.png',
        restClient,
        size: bytes.length,
        targetID: doc.id,
      })
      expect(created.status).toBe(201)
      const session: ClientUploadSession = await created.json()
      const uploadedKey = await storeSessionFile({ bytes, payload, session })
      const saved = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
        body: JSON.stringify({ data: {} }),
      })
      expect(saved.status).toBe(200)
      const { doc: completed } = await saved.json()
      expect(completed.id).toBe(doc.id)
      const stored = await payload.findByID({
        collection,
        id: completed.id,
        showHiddenFields: true,
      })
      expect(stored.original).toBeDefined()
      for (const role of [stored, stored.original!]) {
        const url = new URL(role.url!, restClient.serverURL)
        const download = await restClient.GET(`/${url.pathname.slice('/api/'.length)}${url.search}`)
        expect(download.status).toBe(200)
        expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes)
        expect(role.filename).toBe('custom.png')
        expect(path.posix.join(role.prefix ?? '', role._objectKey ?? '', role.filename!)).toBe(
          uploadedKey,
        )
      }
    })
  }

  test('allows a new localized session after an abandoned upload expires', async ({
    payload,
    restClient,
  }) => {
    const collection = 'localized-cloud'
    const doc = await payload.create({ collection, data: {}, filePath: firstFile })

    const create = () =>
      startLocalizedUpload({ filename: 'expired.png', restClient, size: 10, targetID: doc.id })
    const response = await create()
    expect(response.status).toBe(201)
    const session: ClientUploadSession = await response.json()
    await payload.db.updateOne({
      collection: uploadSessionsCollectionSlug,
      id: session.id,
      data: { expiresAt: new Date(0).toISOString() },
    })
    await expect(
      payload.update({ collection, id: doc.id, data: {}, filePath: secondFile }),
    ).resolves.toMatchObject({ id: doc.id })
    expect((await create()).status).toBe(201)
  })

  test('resumes a session in its original locale and rejects an intent for a different locale', async ({
    payload,
    restClient,
  }) => {
    const bytes = await readFile(firstFile)

    const created = await restClient.POST(`${sessionsPath}?locale=fr`, {
      body: JSON.stringify({
        collectionSlug: 'localized-cloud',
        file: { filename: 'session-fr.png', size: bytes.length, mimeType: 'image/png' },
        operation: 'create',
      }),
    })
    expect(created.status).toBe(201)
    const session: ClientUploadSession = await created.json()
    expect(session.locale).toBe('fr')
    const wrongIntent = await restClient.POST(`${sessionsPath}/${session.id}/intent`, {
      body: JSON.stringify({ data: {}, options: { locale: 'en' } }),
    })
    expect(wrongIntent.status).toBe(400)
    const savedIntent = await restClient.POST(`${sessionsPath}/${session.id}/intent`, {
      body: JSON.stringify({ data: {}, options: { locale: 'fr' } }),
    })
    expect(savedIntent.status).toBe(200)
    await storeSessionFile({ bytes, payload, session })
    const wrongSave = await restClient.POST(`${sessionsPath}/${session.id}/complete`, {
      body: JSON.stringify({ data: {}, options: { locale: 'en' } }),
    })
    expect(wrongSave.status).toBe(400)
    const completed = await restClient.POST(`${sessionsPath}/${session.id}/complete?locale=en`)
    expect(completed.status).toBe(200)
    const { doc } = await completed.json()
    expect(doc.filename).toBe('session-fr.png')
    const repeated = await restClient.POST(`${sessionsPath}/${session.id}/complete?locale=en`)
    expect((await repeated.json()).doc.id).toBe(doc.id)
    const english = await restClient.GET(`/localized-cloud/${doc.id}`, {
      query: { locale: 'en', fallbackLocale: 'none' },
    })
    expect((await english.json()).filename).toBeFalsy()
  })

  for (const operation of ['create', 'update'] as const) {
    test(`should preserve outer cloud metadata through a nested ${operation}`, async ({
      payload,
    }) => {
      const bytes = await readFile(firstFile)
      const nestedBytes = await readFile(secondFile)
      const existing =
        operation === 'update'
          ? await Promise.all([
              payload.create({
                collection: versionedCloudMediaSlug,
                data: {},
                filePath: firstFile,
                overrideAccess: true,
              }),
              payload.create({
                collection: versionedCloudMediaSlug,
                data: {},
                filePath: secondFile,
                overrideAccess: true,
              }),
            ])
          : undefined
      const uploadsBefore = versionedCloudCalls.uploads
      const req = await createPayloadRequest({
        context:
          operation === 'update'
            ? {
                _payloadManagedCloudMetadata: undefined,
                _payloadManagedCloudStorage: undefined,
              }
            : {},
        payload,
      })
      const hooks = payload.collections[versionedCloudMediaSlug].config.hooks
      const afterChange = hooks.afterChange
      let nested: { id: number | string; storageMarker?: null | string } | undefined
      hooks.afterChange = [
        async ({ doc, req: hookReq }) => {
          if (doc.filename !== 'outer.png' || hookReq.context.skipCloudStorage) {
            return
          }
          expect(hookReq).toBe(req)
          expect(hookReq.context._payloadManagedCloudStorage).toBe(true)
          const metadata = hookReq.context._payloadManagedCloudMetadata
          expect(metadata).toMatchObject({ storageMarker: doc.storageMarker })
          const args = {
            collection: versionedCloudMediaSlug,
            data: {},
            file: {
              name: 'nested.png',
              data: nestedBytes,
              mimetype: 'image/png',
              size: nestedBytes.length,
            },
            overrideAccess: true,
            req: hookReq,
          }
          nested =
            operation === 'create'
              ? await payload.create(args)
              : await payload.update({ ...args, id: existing![1].id })
          expect(hookReq.context._payloadManagedCloudStorage).toBe(true)
          expect(hookReq.context._payloadManagedCloudMetadata).toBe(metadata)
        },
        ...afterChange,
      ]

      try {
        const args = {
          collection: versionedCloudMediaSlug,
          data: {},
          file: { name: 'outer.png', data: bytes, mimetype: 'image/png', size: bytes.length },
          overrideAccess: true,
          req,
        }
        const outer =
          operation === 'create'
            ? await payload.create(args)
            : await payload.update({ ...args, id: existing![0].id })
        expect(nested).toBeDefined()
        const outerKey = (await getStoredFiles({ id: outer.id, payload }))[0]!.key
        const nestedKey = (await getStoredFiles({ id: nested!.id, payload }))[0]!.key
        expect(outerKey).not.toBe(nestedKey)
        expect(outer.storageMarker).toBe(outerKey)
        expect(nested!.storageMarker).toBe(nestedKey)
        const savedOuter = await payload.db.findOne({
          collection: versionedCloudMediaSlug,
          where: { id: { equals: outer.id } },
        })
        const savedNested = await payload.db.findOne({
          collection: versionedCloudMediaSlug,
          where: { id: { equals: nested!.id } },
        })
        expect(savedOuter?.storageMarker).toBe(outerKey)
        expect(savedNested?.storageMarker).toBe(nestedKey)
        expect(versionedCloudFiles.get(outerKey)).toEqual(bytes)
        expect(versionedCloudFiles.get(nestedKey)).toEqual(nestedBytes)
        expect(versionedCloudCalls.uploads).toBe(uploadsBefore + 2)
        expect(Object.hasOwn(req.context, '_payloadManagedCloudStorage')).toBe(
          operation === 'update',
        )
        expect(Object.hasOwn(req.context, '_payloadManagedCloudMetadata')).toBe(
          operation === 'update',
        )
        expect(req.context._payloadManagedCloudStorage).toBeUndefined()
        expect(req.context._payloadManagedCloudMetadata).toBeUndefined()
      } finally {
        hooks.afterChange = afterChange
      }
    })
  }

  for (const nestedOperation of ['failed create', 'failed update', 'local create'] as const) {
    test(`should preserve the cloud guard after a nested ${nestedOperation}`, async ({
      payload,
    }) => {
      const bytes = await readFile(firstFile)
      const nestedBytes = await readFile(secondFile)
      const existing =
        nestedOperation === 'failed update'
          ? await payload.create({
              collection: versionedCloudMediaSlug,
              data: {},
              filePath: secondFile,
              overrideAccess: true,
            })
          : undefined
      const uploadsBefore = versionedCloudCalls.uploads
      const req = await createPayloadRequest({ payload })
      const hooks = payload.collections[versionedCloudMediaSlug].config.hooks
      const afterChange = hooks.afterChange
      const localFiles: string[] = []
      let hasCheckedNestedOperation = false
      hooks.afterChange = [
        async ({ doc, req: hookReq }) => {
          if (hookReq.context.skipCloudStorage) {
            return
          }
          if (doc.filename === 'nested-failed.png') {
            throw new Error('Nested cloud hook failed')
          }
          if (doc.filename !== 'outer.png') {
            return
          }
          const metadata = hookReq.context._payloadManagedCloudMetadata
          expect(hookReq.context._payloadManagedCloudStorage).toBe(true)
          const args = {
            collection: versionedCloudMediaSlug,
            data: {},
            disableTransaction: true,
            file: {
              name: 'nested-failed.png',
              data: nestedBytes,
              mimetype: 'image/png',
              size: nestedBytes.length,
            },
            overrideAccess: true,
            req: hookReq,
          }
          let nestedError: unknown

          if (nestedOperation === 'local create') {
            const local = await payload.create({ ...args, collection: mediaWithDisabledPluginSlug })
            const staticDir =
              payload.collections[mediaWithDisabledPluginSlug].config.upload.staticDir
            localFiles.push(
              ...getStoredCloudFiles(local).map(({ key }) => path.join(staticDir, key)),
            )
          } else {
            try {
              await (nestedOperation === 'failed create'
                ? payload.create(args)
                : payload.update({ ...args, id: existing!.id }))
            } catch (error) {
              nestedError = error
            }
          }
          expect(nestedError).toEqual(
            nestedOperation === 'local create' ? undefined : new Error('Nested cloud hook failed'),
          )
          expect(hookReq.context._payloadManagedCloudStorage).toBe(true)
          expect(hookReq.context._payloadManagedCloudMetadata).toBe(metadata)
          hasCheckedNestedOperation = true
        },
        ...afterChange,
      ]

      try {
        const outer = await payload.create({
          collection: versionedCloudMediaSlug,
          data: {},
          disableTransaction: true,
          file: { name: 'outer.png', data: bytes, mimetype: 'image/png', size: bytes.length },
          overrideAccess: true,
          req,
        })
        const key = (await getStoredFiles({ id: outer.id, payload }))[0]!.key
        expect(hasCheckedNestedOperation).toBe(true)
        expect(outer.storageMarker).toBe(key)
        expect(versionedCloudFiles.get(key)).toEqual(bytes)
        expect(versionedCloudCalls.uploads).toBe(
          uploadsBefore + (nestedOperation === 'local create' ? 1 : 2),
        )
        expect(Object.hasOwn(req.context, '_payloadManagedCloudStorage')).toBe(false)
        expect(Object.hasOwn(req.context, '_payloadManagedCloudMetadata')).toBe(false)
      } finally {
        hooks.afterChange = afterChange
        await Promise.all(localFiles.map((file) => rm(file, { force: true })))
      }
    })
  }

  test('should rename a cloud upload by copying its bytes and retaining its history', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const before = await getStoredFiles({ id: created.id, payload })
    const oldKey = before[0]!.key
    const bytes = Buffer.from(versionedCloudFiles.get(oldKey)!)
    const renamed = await payload.renameFile({
      id: created.id,
      collection: versionedCloudMediaSlug,
      filename: 'renamed.png',
      overrideAccess: true,
    })
    const after = await getStoredFiles({ id: created.id, payload })

    expect(renamed.filename).toBe('renamed.png')
    expect(renamed.url).toContain('/renamed.png')
    expect(renamed.storageMarker).toBe(created.storageMarker)
    expect(after[0]!.key).not.toBe(oldKey)
    expect(versionedCloudFiles.get(after[0]!.key)).toEqual(bytes)
    expect(versionedCloudFiles.get(oldKey)).toEqual(bytes)
    expect(versionedCloudCalls.moves).toBe(0)
    const { docs } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      where: { parent: { equals: created.id } },
    })
    expect(docs.some(({ version }) => version.filename === created.filename)).toBe(true)
  })

  test('should preserve cloud files when an SDK precondition error rejects rename', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const source = (await getStoredFiles({ id: created.id, payload }))[0]!.key
    const destination = path.posix.join(path.posix.dirname(source), 'occupied.png')
    const sourceBytes = Buffer.from(versionedCloudFiles.get(source)!)
    const occupiedBytes = Buffer.from('occupied bytes')

    versionedCloudFiles.set(destination, occupiedBytes)
    versionedCloudFailure.beforeCopy = () =>
      Promise.reject(
        Object.assign(new Error('precondition failed'), {
          $metadata: { httpStatusCode: 412 },
          name: 'PreconditionFailed',
        }),
      )

    await expect(
      payload.renameFile({
        id: created.id,
        collection: versionedCloudMediaSlug,
        filename: 'occupied.png',
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({ status: 409 })

    expect(versionedCloudFiles.get(destination)).toEqual(occupiedBytes)
    expect(versionedCloudFiles.get(source)).toEqual(sourceBytes)
    expect(await getStoredFiles({ id: created.id, payload })).toEqual([
      { key: source, roles: [{ type: 'original' }, { type: 'default' }] },
    ])
  })

  test('should store an unversioned upload as one managed original', async ({ payload }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const files = await getStoredFiles({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      payload,
    })

    expect(created.filename).toBe('image.png')
    expect(created.original?.filename).toBe(created.filename)
    expect(created.original?.url).toBe(created.url)
    expect(created._objectKey).toEqual(expect.any(String))
    expect(created.original?._objectKey).toBe(created._objectKey)
    expect(files).toEqual([
      {
        key: expect.stringMatching(/image\.png$/),
        roles: [{ type: 'original' }, { type: 'default' }],
      },
    ])
    expect([...versionedCloudFiles.keys()]).toEqual([files[0]!.key])
    expect(versionedCloudFiles.get(files[0]!.key)).toEqual(await readFile(firstFile))
    expect(versionedCloudCalls.uploads).toBe(1)
    const stored = await payload.findByID({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      overrideAccess: true,
      showHiddenFields: true,
    })

    expect(stored._objectKey).toBeTruthy()
    expect(stored.original?._objectKey).toBe(stored._objectKey)
  })

  const halfCrop = {
    crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
    heightInPixels: 800,
    widthInPixels: 800,
  }

  test('should store the original in its own folder when a new cloud upload is cropped', async ({
    payload,
  }) => {
    const sourceBytes = await readFile(firstFile)
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const files = await getStoredFiles({ id: created.id, payload })
    const main = files.find((file) => file.roles.some((role) => role.type === 'default'))
    const original = files.find((file) => file.roles.some((role) => role.type === 'original'))

    expect(created.filename).toBe('image.png')
    expect(created.original?.filename).toBe('image.png')
    expect(main?.key).not.toBe(original?.key)
    expect(versionedCloudFiles.get(original!.key)).toEqual(sourceBytes)
    expect(versionedCloudFiles.get(main!.key)).not.toEqual(sourceBytes)
  })

  test('should serve the main file by default and the original with original=true', async ({
    payload,
    restClient,
  }) => {
    const sourceBytes = await readFile(firstFile)
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const files = await getStoredFiles({ id: created.id, payload })
    const main = files.find((file) => file.roles.some((role) => role.type === 'default'))
    const originalURL = new URL(created.original!.url!, 'http://localhost')

    const mainResponse = await restClient.GET(`/${versionedCloudMediaSlug}/file/image.png`)
    const originalResponse = await restClient.GET(
      `${originalURL.pathname.replace(/^\/api/, '')}${originalURL.search}`,
    )

    expect(originalURL.searchParams.get('original')).toBe('true')
    expect(new URL(created.url!, 'http://localhost').searchParams.has('original')).toBe(false)
    expect(Buffer.from(await mainResponse.arrayBuffer())).toEqual(
      versionedCloudFiles.get(main!.key),
    )
    expect(Buffer.from(await originalResponse.arrayBuffer())).toEqual(sourceBytes)
  })

  test('should request the original when only the original url is selected', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const {
      docs: [selected],
    } = await payload.find({
      collection: versionedCloudMediaSlug,
      select: { original: { url: true } },
      where: { id: { equals: created.id } },
    })

    expect(new URL(selected!.original!.url!, 'http://localhost').searchParams.get('original')).toBe(
      'true',
    )
  })

  test('should apply read access to original=true requests', async ({ payload, restClient }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const originalURL = new URL(created.original!.url!, 'http://localhost')
    const access = payload.collections[versionedCloudMediaSlug].config.access
    const read = access.read

    try {
      access.read = () => false
      const denied = await restClient.GET(
        `${originalURL.pathname.replace(/^\/api/, '')}${originalURL.search}`,
      )

      expect(originalURL.searchParams.get('original')).toBe('true')
      expect(denied.status).toBe(403)
    } finally {
      access.read = read
    }
  })

  test('should serve the main file when original is not true', async ({ payload, restClient }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const files = await getStoredFiles({ id: created.id, payload })
    const main = files.find((file) => file.roles.some((role) => role.type === 'default'))

    const response = await restClient.GET(`/${versionedCloudMediaSlug}/file/image.png?original=yes`)

    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(versionedCloudFiles.get(main!.key))
  })

  test('should still serve a beta cloud document whose original is named -original', async ({
    payload,
    restClient,
  }) => {
    const sourceBytes = await readFile(firstFile)
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const stored = await payload.db.findOne({
      collection: versionedCloudMediaSlug,
      where: { id: { equals: created.id } },
    })
    const files = getStoredCloudFiles(stored)
    const main = files.find((file) => file.roles.some((role) => role.type === 'default'))
    const original = files.find((file) => file.roles.some((role) => role.type === 'original'))
    const betaOriginalKey = path.posix.join(path.posix.dirname(main!.key), 'image-original.png')
    versionedCloudFiles.set(betaOriginalKey, versionedCloudFiles.get(original!.key)!)
    versionedCloudFiles.delete(original!.key)
    await payload.db.updateOne({
      collection: versionedCloudMediaSlug,
      data: {
        original: {
          ...stored!.original,
          _objectKey: stored!._objectKey,
          filename: 'image-original.png',
          url: `/api/${versionedCloudMediaSlug}/file/image-original.png`,
        },
      },
      where: { id: { equals: created.id } },
    })

    const read = await payload.findByID({ id: created.id, collection: versionedCloudMediaSlug })
    const response = await restClient.GET(`/${versionedCloudMediaSlug}/file/image-original.png`)

    expect(read.original?.filename).toBe('image-original.png')
    expect(read.original?.url).not.toContain('original=')
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(sourceBytes)
  })

  test('should keep the filename when a cloud upload is cropped on update', async ({
    payload,
    restClient,
  }) => {
    const sourceBytes = await readFile(firstFile)
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const crop = await restClient.PATCH(`/${versionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: { uploadEdits: halfCrop },
    })
    const cropped = (await crop.json()).doc as typeof created
    const files = await getStoredFiles({ id: created.id, payload })
    const main = files.find((file) => file.roles.some((role) => role.type === 'default'))
    const original = files.find((file) => file.roles.some((role) => role.type === 'original'))

    expect(crop.status).toBe(200)
    expect(cropped.filename).toBe('image.png')
    expect(cropped.original?.filename).toBe('image.png')
    expect(main?.key).not.toBe(original?.key)
    expect(versionedCloudFiles.get(original!.key)).toEqual(sourceBytes)
  })

  test('should keep the uploaded filename for both files when a cloud file is replaced with a crop', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const replaced = await payload.update({
      id: created.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })

    expect(replaced.filename).toBe('image.png')
    expect(replaced.original?.filename).toBe('image.png')
  })

  test('should crop again from the original when the main file shares its filename', async ({
    payload,
    restClient,
  }) => {
    const { width } = await sharp(firstFile).metadata()
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      req: { query: { uploadEdits: halfCrop } },
    })
    const recrop = await restClient.PATCH(`/${versionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: { uploadEdits: halfCrop },
    })
    const recropped = (await recrop.json()).doc as typeof created

    expect(recrop.status).toBe(200)
    expect(recropped.filename).toBe('image.png')
    expect(recropped.width).toBe(Math.round(width! / 2))
  })

  test('should reset a cloud crop to the retained original without another upload', async ({
    payload,
    restClient,
  }) => {
    const sourceBytes = await readFile(firstFile)
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const crop = await restClient.PATCH(`/${versionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
          heightInPixels: 800,
          widthInPixels: 800,
        },
      },
    })
    expect(crop.status).toBe(200)
    const cropped = (await crop.json()).doc as typeof created
    const uploadsAfterCrop = versionedCloudCalls.uploads

    const reset = await restClient.PATCH(`/${versionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 100, unit: '%', width: 100, x: 0, y: 0 },
          heightInPixels: 1600,
          widthInPixels: 1600,
        },
      },
    })
    expect(reset.status).toBe(200)
    const resetDoc = (await reset.json()).doc as typeof created
    const files = await getStoredFiles({ id: created.id, payload })
    const original = files.find((file) => file.roles.some((role) => role.type === 'original'))

    expect(resetDoc.filename).toBe(created.original!.filename)
    expect(resetDoc.url).toBe(created.original!.url)
    expect(original?.roles).toEqual([{ type: 'original' }, { type: 'default' }])
    expect(versionedCloudCalls.uploads).toBe(uploadsAfterCrop)
    expect(versionedCloudFiles.get(original!.key)).toEqual(sourceBytes)

    const { docs: versions } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      where: { parent: { equals: created.id } },
    })
    expect(versions.some(({ version }) => version.filename === cropped.filename)).toBe(true)
  })

  test('should retain the original cloud object when resetting a crop and moving the focal point', async ({
    payload,
    restClient,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const crop = await restClient.PATCH(`/${versionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
          heightInPixels: 800,
          widthInPixels: 800,
        },
      },
    })
    expect(crop.status).toBe(200)
    const uploadsAfterCrop = versionedCloudCalls.uploads

    const reset = await restClient.PATCH(`/${versionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({ focalX: 75, focalY: 25 }),
      query: {
        uploadEdits: {
          crop: { height: 100, unit: '%', width: 100, x: 0, y: 0 },
          heightInPixels: 1600,
          widthInPixels: 1600,
        },
      },
    })
    expect(reset.status).toBe(200)
    const resetDoc = (await reset.json()).doc as typeof created
    const files = await getStoredFiles({ id: created.id, payload })
    const original = files.find((file) => file.roles.some((role) => role.type === 'original'))

    expect(resetDoc.filename).toBe(created.original!.filename)
    expect(resetDoc.focalX).toBe(75)
    expect(resetDoc.focalY).toBe(25)
    expect(original?.roles).toEqual([{ type: 'original' }, { type: 'default' }])
    expect(versionedCloudCalls.uploads).toBe(uploadsAfterCrop)
  })

  test('should remove an unversioned cloud crop after resetting to the original', async ({
    payload,
    restClient,
  }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const crop = await restClient.PATCH(`/${unversionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
          heightInPixels: 800,
          widthInPixels: 800,
        },
      },
    })
    expect(crop.status).toBe(200)
    const croppedFiles = await getStoredFiles({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      payload,
    })
    const croppedKey = croppedFiles.find((file) =>
      file.roles.some((role) => role.type === 'default'),
    )!.key

    const reset = await restClient.PATCH(`/${unversionedCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 100, unit: '%', width: 100, x: 0, y: 0 },
          heightInPixels: 1600,
          widthInPixels: 1600,
        },
      },
    })
    expect(reset.status).toBe(200)
    expect(versionedCloudFiles.has(croppedKey)).toBe(false)
    expect(versionedCloudFiles.size).toBe(1)
  })

  test('should keep a direct public URL on the retained original after crop reset', async ({
    payload,
    restClient,
  }) => {
    const created = await payload.create({
      collection: versionedPublicCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const originalURL = created.original!.url
    const crop = await restClient.PATCH(`/${versionedPublicCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 50, unit: '%', width: 50, x: 0, y: 0 },
          heightInPixels: 800,
          widthInPixels: 800,
        },
      },
    })
    expect(crop.status).toBe(200)

    const reset = await restClient.PATCH(`/${versionedPublicCloudMediaSlug}/${created.id}`, {
      body: JSON.stringify({}),
      query: {
        uploadEdits: {
          crop: { height: 100, unit: '%', width: 100, x: 0, y: 0 },
          heightInPixels: 1600,
          widthInPixels: 1600,
        },
      },
    })
    expect(reset.status).toBe(200)
    const current = await payload.findByID({
      id: created.id,
      collection: versionedPublicCloudMediaSlug,
    })

    expect(current.url).toBe(originalURL)
    expect(current.original?.url).toBe(originalURL)
  })

  test('should read and replace a legacy cloud file through verified storage state', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const currentKey = [...versionedCloudFiles.keys()][0]!
    const legacyKey = 'legacy.png'
    const bytes = versionedCloudFiles.get(currentKey)!
    versionedCloudFiles.delete(currentKey)
    versionedCloudFiles.set(legacyKey, bytes)
    await payload.db.updateOne({
      collection: unversionedCloudMediaSlug,
      data: {
        _objectKey: null,
        filename: legacyKey,
        original: { filename: null, filesize: null, mimeType: null, url: null },
        url: `/api/${unversionedCloudMediaSlug}/file/${legacyKey}`,
      },
      where: { id: { equals: created.id } },
    })

    const read = await payload.findByID({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      overrideAccess: true,
      showHiddenFields: true,
    })
    const stored = await payload.db.findOne({
      collection: unversionedCloudMediaSlug,
      where: { id: { equals: created.id } },
    })

    expect(read.original?.filename).toBe(legacyKey)
    expect(read.original?.url).toBe(read.url)
    expect(stored?.original?.filename).toBeNull()
    expect(versionedCloudFiles.get(legacyKey)).toEqual(await readFile(firstFile))
    expect(versionedCloudCalls.uploads).toBe(1)
    expect(versionedCloudCalls.deletes).toEqual([])

    const replaced = await payload.update({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: secondFile,
      overrideAccess: true,
    })
    const persisted = await payload.db.findOne({
      collection: unversionedCloudMediaSlug,
      where: { id: { equals: created.id } },
    })

    expect(replaced.original?.filename).toBe(replaced.filename)
    expect(persisted?.original?.filename).toBe(persisted?.filename)
    expect(versionedCloudFiles.has(legacyKey)).toBe(false)
    expect(versionedCloudFiles.get(getStoredCloudFiles(persisted)[0]!.key)).toEqual(
      await readFile(secondFile),
    )
    expect(versionedCloudCalls.deletes).toContain(legacyKey)
  })

  test('should preserve a verified legacy cloud file in version history on replacement', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const newKey = [...versionedCloudFiles.keys()][0]!
    const legacyKey = 'legacy-cropped.png'
    const bytes = await readFile(secondFile)
    versionedCloudFiles.delete(newKey)
    versionedCloudFiles.set(legacyKey, bytes)
    const legacyData = {
      _objectKey: null,
      filename: legacyKey,
      original: { filename: null, filesize: null, mimeType: null, url: null },
      url: `/api/${versionedCloudMediaSlug}/file/${legacyKey}`,
    }
    await payload.db.updateOne({
      collection: versionedCloudMediaSlug,
      data: legacyData,
      where: { id: { equals: created.id } },
    })
    const { docs: versions } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      where: { parent: { equals: created.id } },
    })
    for (const row of versions) {
      await payload.db.updateVersion({
        id: row.id,
        collection: versionedCloudMediaSlug,
        versionData: {
          createdAt: row.createdAt,
          latest: row.latest,
          parent: row.parent,
          updatedAt: row.updatedAt,
          version: { ...row.version, ...legacyData },
        },
      })
    }

    await payload.update({
      id: created.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const { docs: retained } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      where: { parent: { equals: created.id } },
    })
    const legacyVersion = retained.find(({ version }) => version.filename === legacyKey)?.version

    expect(versionedCloudFiles.get(legacyKey)?.equals(bytes)).toBe(true)
    expect(legacyVersion?.original?.filename).toBe(legacyKey)
    expect(getStoredCloudFiles(legacyVersion)[0]?.key).toBe(legacyKey)
  })

  test('should clean up the outgoing unversioned file after replacement', async ({ payload }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const firstFiles = await getStoredFiles({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      payload,
    })
    const firstKey = firstFiles[0]!.key
    const replaced = await payload.update({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: secondFile,
      overrideAccess: true,
    })
    const secondFiles = await getStoredFiles({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      payload,
    })

    expect(secondFiles[0]!.key).not.toBe(firstKey)
    expect(replaced.original?.filename).toBe(replaced.filename)
    expect(versionedCloudFiles.get(secondFiles[0]!.key)).toEqual(await readFile(secondFile))
    expect(versionedCloudFiles.has(firstKey)).toBe(false)
    expect(versionedCloudCalls.deletes).toContain(firstKey)
  })

  test('should compensate a staged unversioned upload when the document write fails', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const firstFiles = await getStoredFiles({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      payload,
    })
    const firstKey = firstFiles[0]!.key

    const updateOne = payload.db.updateOne.bind(payload.db)
    const spy = vi.spyOn(payload.db, 'updateOne').mockImplementation(async (args) => {
      if (args.collection === unversionedCloudMediaSlug) {
        throw new Error('Cloud test document write failed')
      }
      return updateOne(args)
    })

    try {
      await expect(
        payload.update({
          id: created.id,
          collection: unversionedCloudMediaSlug,
          data: {},
          filePath: secondFile,
          overrideAccess: true,
        }),
      ).rejects.toThrow('Cloud test document write failed')
    } finally {
      spy.mockRestore()
    }

    expect(
      await getStoredFiles({ id: created.id, collection: unversionedCloudMediaSlug, payload }),
    ).toEqual(firstFiles)
    expect([...versionedCloudFiles.keys()]).toEqual([firstKey])
    expect(versionedCloudFiles.get(firstKey)).toEqual(await readFile(firstFile))
    expect(versionedCloudCalls.deletes).toEqual([expect.stringMatching(/small\.png$/)])
  })

  test('should delete an unversioned cloud file after removing it from the document', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const key = (
      await getStoredFiles({
        id: created.id,
        collection: unversionedCloudMediaSlug,
        payload,
      })
    )[0]!.key

    await payload.update({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      data: {
        filename: null,
        original: { filename: null, filesize: null, mimeType: null, url: null },
      },
      overrideAccess: true,
    })

    expect(
      await getStoredFiles({ id: created.id, collection: unversionedCloudMediaSlug, payload }),
    ).toEqual([])
    expect(versionedCloudFiles.has(key)).toBe(false)
    expect(versionedCloudCalls.deletes).toContain(key)
  })

  test.options(
    'should keep unversioned cloud sources readable until the rename commits',
    { db: isTransactionalMongoAdapter },
    async ({ payload }) => {
      const created = await payload.create({
        collection: unversionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const oldKey = [...versionedCloudFiles.keys()][0]!
      const bytes = Buffer.from(versionedCloudFiles.get(oldKey)!)
      const newKey = path.posix.join(path.posix.dirname(oldKey), 'moved.png')
      const commitTransaction = payload.db.commitTransaction
      let hasCheckedPendingRename = false

      payload.db.commitTransaction = async (transactionID) => {
        const current = await payload.db.findOne({
          collection: unversionedCloudMediaSlug,
          where: { id: { equals: created.id } },
        })

        expect(current?.filename).toBe(created.filename)
        expect(versionedCloudFiles.get(oldKey)).toEqual(bytes)
        expect(versionedCloudFiles.get(newKey)).toEqual(bytes)
        hasCheckedPendingRename = true
        return commitTransaction.call(payload.db, transactionID)
      }

      try {
        const renamed = await payload.renameFile({
          id: created.id,
          collection: unversionedCloudMediaSlug,
          filename: 'moved.png',
          overrideAccess: true,
        })

        expect(renamed.filename).toBe('moved.png')
        expect(hasCheckedPendingRename).toBe(true)
        expect(versionedCloudCalls.moves).toBe(0)
        expect(versionedCloudFiles.has(oldKey)).toBe(false)
        expect(versionedCloudFiles.get(newKey)).toEqual(bytes)
      } finally {
        payload.db.commitTransaction = commitTransaction
      }
    },
  )

  test.options(
    'should copy an unversioned rename when the database has no transactions',
    { db: (adapter) => adapter === 'sqlite' },
    async ({ payload }) => {
      const created = await payload.create({
        collection: unversionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const oldKey = (
        await getStoredFiles({ id: created.id, collection: unversionedCloudMediaSlug, payload })
      )[0]!.key

      const renamed = await payload.renameFile({
        id: created.id,
        collection: unversionedCloudMediaSlug,
        filename: 'moved.png',
        overrideAccess: true,
      })
      const newKey = (
        await getStoredFiles({ id: created.id, collection: unversionedCloudMediaSlug, payload })
      )[0]!.key

      expect(renamed.filename).toBe('moved.png')
      expect(versionedCloudCalls.moves).toBe(0)
      expect(versionedCloudFiles.has(oldKey)).toBe(false)
      expect(versionedCloudFiles.get(newKey)).toEqual(await readFile(firstFile))
    },
  )

  test('should retain all cloud sources when a later rename destination is occupied', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const originalKey = [...versionedCloudFiles.keys()][0]!
    const processedKey = originalKey.replace(/\.png$/, '-cropped.png')
    versionedCloudFiles.set(processedKey, Buffer.from('cropped'))
    await payload.db.updateOne({
      collection: unversionedCloudMediaSlug,
      data: {
        filename: path.posix.basename(processedKey),
        url: `/api/${unversionedCloudMediaSlug}/file/${path.posix.basename(processedKey)}`,
      },
      where: { id: { equals: created.id } },
    })
    // The main file takes `later.png`, so the original's counter name is the later destination.
    const collisionKey = path.posix.join(path.posix.dirname(originalKey), 'later-1.png')
    const occupiedBytes = Buffer.from('occupied')
    versionedCloudFiles.set(collisionKey, occupiedBytes)

    await expect(
      payload.renameFile({
        id: created.id,
        collection: unversionedCloudMediaSlug,
        filename: 'later.png',
        overrideAccess: true,
      }),
    ).rejects.toThrow('already exists')

    expect(versionedCloudFiles.get(collisionKey)).toEqual(occupiedBytes)
    expect(versionedCloudFiles.get(originalKey)).toEqual(await readFile(firstFile))
    expect(versionedCloudCalls.moves).toBe(0)
    expect(versionedCloudFiles.has(processedKey)).toBe(true)
    expect([...versionedCloudFiles.keys()].some((key) => key.endsWith('/later.png'))).toBe(false)
    const saved = await payload.db.findOne({
      collection: unversionedCloudMediaSlug,
      where: { id: { equals: created.id } },
    })
    expect(saved?.filename).toBe(path.posix.basename(processedKey))
  })

  test.options(
    'should retain cloud sources and remove new copies when the rename commit fails',
    { db: isTransactionalMongoAdapter },
    async ({ payload }) => {
      const created = await payload.create({
        collection: unversionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const oldKey = [...versionedCloudFiles.keys()][0]!
      const commitTransaction = payload.db.commitTransaction
      payload.db.commitTransaction = async () => {
        expect(versionedCloudFiles.get(oldKey)).toEqual(await readFile(firstFile))
        expect(
          versionedCloudFiles.get(path.posix.join(path.posix.dirname(oldKey), 'uncommitted.png')),
        ).toEqual(await readFile(firstFile))
        throw new Error('Cloud test commit failed')
      }

      try {
        await expect(
          payload.renameFile({
            id: created.id,
            collection: unversionedCloudMediaSlug,
            filename: 'uncommitted.png',
            overrideAccess: true,
          }),
        ).rejects.toThrow('Cloud test commit failed')
      } finally {
        payload.db.commitTransaction = commitTransaction
      }

      expect(versionedCloudFiles.has(oldKey)).toBe(true)
      expect([...versionedCloudFiles.keys()].some((key) => key.endsWith('/uncommitted.png'))).toBe(
        false,
      )
      const saved = await payload.db.findOne({
        collection: unversionedCloudMediaSlug,
        where: { id: { equals: created.id } },
      })
      expect(saved?.filename).toBe(created.filename)
    },
  )

  test('should retain the source when a cloud rename copy fails', async ({ payload }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const oldKey = [...versionedCloudFiles.keys()][0]!
    versionedCloudFailure.beforeCopy = () => Promise.reject(new Error('Cloud copy failed'))

    await expect(
      payload.renameFile({
        id: created.id,
        collection: unversionedCloudMediaSlug,
        filename: 'failed.png',
        overrideAccess: true,
      }),
    ).rejects.toThrow('Cloud copy failed')

    expect(versionedCloudFiles.get(oldKey)).toEqual(await readFile(firstFile))
    expect(versionedCloudCalls.moves).toBe(0)
    expect(versionedCloudCalls.deletes).not.toContain(oldKey)
  })

  test('should not treat a custom legacy URL as an owned cloud object', async ({ payload }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const oldKey = [...versionedCloudFiles.keys()][0]!
    await payload.db.updateOne({
      collection: unversionedCloudMediaSlug,
      data: {
        original: { filename: null, filesize: null, mimeType: null, url: null },
        url: 'https://external.example.test/image.png',
      },
      where: { id: { equals: created.id } },
    })

    const read = await payload.findByID({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      overrideAccess: true,
      showHiddenFields: true,
    })

    expect(read.original?.filename).toBeNull()

    await expect(
      payload.renameFile({
        id: created.id,
        collection: unversionedCloudMediaSlug,
        filename: 'untrusted.png',
        overrideAccess: true,
      }),
    ).rejects.toThrow('no managed files')

    expect(versionedCloudFiles.has(oldKey)).toBe(true)
    expect(versionedCloudCalls.moves).toBe(0)
  })

  test('should pass the saved document when deleting a legacy cloud upload', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: unversionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const uploadedKey = [...versionedCloudFiles.keys()][0]!
    const legacyKey = 'legacy.png'

    versionedCloudFiles.set(legacyKey, versionedCloudFiles.get(uploadedKey)!)
    versionedCloudFiles.delete(uploadedKey)

    await payload.db.updateOne({
      collection: unversionedCloudMediaSlug,
      data: {
        _objectKey: null,
        filename: legacyKey,
        original: {
          _objectKey: null,
          filename: null,
          filesize: null,
          height: null,
          mimeType: null,
          prefix: null,
          url: null,
          width: null,
        },
        url: 'https://external.example.test/legacy.png',
      },
      where: { id: { equals: created.id } },
    })

    await payload.delete({
      id: created.id,
      collection: unversionedCloudMediaSlug,
      overrideAccess: true,
    })

    expect(versionedCloudFiles.has(legacyKey)).toBe(false)
    expect(versionedCloudCalls.deletes).toEqual([legacyKey])
  })

  test('should reject rename when the configured adapter lacks safe copy', async ({ payload }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const operations = payload.collections[versionedCloudMediaSlug].config.upload.fileOperations!
    const copy = operations.copy
    operations.copy = undefined as never

    try {
      await expect(
        payload.renameFile({
          id: created.id,
          collection: versionedCloudMediaSlug,
          filename: 'renamed.png',
          overrideAccess: true,
        }),
      ).rejects.toThrow('No safe copy operation')
    } finally {
      operations.copy = copy
    }
  })

  test('should reject a cloud destination collision without changing either object', async ({
    payload,
  }) => {
    const created = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const current = (await getStoredFiles({ id: created.id, payload }))[0]!.key
    const destination = current.replace(/[^/]+$/, 'occupied.png')
    const occupiedBytes = Buffer.from('another file')
    versionedCloudFiles.set(destination, occupiedBytes)

    await expect(
      payload.renameFile({
        id: created.id,
        collection: versionedCloudMediaSlug,
        filename: 'occupied.png',
        overrideAccess: true,
      }),
    ).rejects.toMatchObject({ status: 409 })

    expect(versionedCloudFiles.get(destination)).toEqual(occupiedBytes)
    expect((await getStoredFiles({ id: created.id, payload }))[0]?.key).toBe(current)
  })

  test('should retain the original object and earlier bytes across a replacement', async ({
    payload,
  }) => {
    const first = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const firstFiles = await getStoredFiles({ id: first.id, payload })
    const firstKey = firstFiles[0]!.key
    const firstBytes = Buffer.from(versionedCloudFiles.get(firstKey)!)

    expect(firstFiles[0]?.roles).toEqual(
      expect.arrayContaining([{ type: 'original' }, { type: 'default' }]),
    )
    expect(versionedCloudCalls.uploads).toBe(1)
    expect(versionedCloudCalls.afterChanges).toBe(2)

    const second = await payload.update({
      id: first.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: secondFile,
      overrideAccess: true,
    })

    const secondFiles = await getStoredFiles({ id: second.id, payload })

    expect(secondFiles[0]?.key).not.toBe(firstKey)
    expect(versionedCloudFiles.get(firstKey)).toEqual(firstBytes)
    expect(versionedCloudFiles.get(secondFiles[0]!.key)).toBeTruthy()
    expect(versionedCloudCalls.deletes).toEqual([])
    expect(versionedCloudCalls.uploads).toBe(2)
    expect(versionedCloudCalls.afterChanges).toBe(4)
    expect(second.storageMarker).toBe(secondFiles[0]!.key)
    const saved = await payload.db.findOne({
      collection: versionedCloudMediaSlug,
      where: { id: { equals: first.id } },
    })
    expect(saved?.storageMarker).toBe(secondFiles[0]!.key)

    const { docs } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      limit: 10,
      where: { parent: { equals: first.id } },
    })
    expect(
      docs.some(({ version }) => getStoredCloudFiles(version).some(({ key }) => key === firstKey)),
    ).toBe(true)
  })

  test('should delete a cloud object after its last version is pruned', async ({ payload }) => {
    const collection = payload.collections[versionedCloudMediaSlug].config
    const previousVersions = collection.versions
    collection.versions = { ...previousVersions, maxPerDoc: 3 }

    try {
      const first = await payload.create({
        collection: versionedCloudMediaSlug,
        data: { storageMarker: 'first' },
        filePath: firstFile,
        overrideAccess: true,
      })
      const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key

      await payload.update({
        id: first.id,
        collection: versionedCloudMediaSlug,
        data: { storageMarker: 'second' },
        filePath: secondFile,
        overrideAccess: true,
      })

      for (let revision = 3; revision <= 5; revision++) {
        await payload.update({
          id: first.id,
          collection: versionedCloudMediaSlug,
          data: { storageMarker: `revision-${revision}` },
          overrideAccess: true,
        })
      }

      const { docs: retained } = await payload.db.findVersions({
        collection: versionedCloudMediaSlug,
        pagination: false,
        where: { parent: { equals: first.id } },
      })

      expect(retained).toHaveLength(3)
      expect(
        retained.some(({ version }) =>
          getStoredCloudFiles(version).some(({ key }) => key === firstKey),
        ),
      ).toBe(false)
      expect(versionedCloudCalls.deletes).toContain(firstKey)
      expect(versionedCloudFiles.has(firstKey)).toBe(false)
      expect((await getStoredFiles({ id: first.id, payload }))[0]?.key).toBeTruthy()
    } finally {
      collection.versions = previousVersions
    }
  })

  test('should restore a prior cloud object into a new current key', async ({
    payload,
    restClient,
  }) => {
    const first = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const firstFiles = await getStoredFiles({ id: first.id, payload })
    const firstBytes = Buffer.from(versionedCloudFiles.get(firstFiles[0]!.key)!)

    await payload.update({
      id: first.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: secondFile,
    })
    const { docs: before } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      pagination: false,
      where: { parent: { equals: first.id } },
    })
    const selected = before.find(({ version }) =>
      getStoredCloudFiles(version).some(({ key }) => key === firstFiles[0]!.key),
    )!
    const selectedRead = await payload.findVersionByID({
      id: selected.id,
      collection: versionedCloudMediaSlug,
      overrideAccess: false,
    })
    const historicalURL = new URL(selectedRead.version.original!.url!, 'http://localhost')
    const historicalResponse = await restClient.GET(
      `${historicalURL.pathname.replace(/^\/api/, '')}${historicalURL.search}`,
    )

    expect(historicalURL.searchParams.get('version')).toBe(String(selected.id))
    expect(historicalResponse.status).toBe(200)
    expect(Buffer.from(await historicalResponse.arrayBuffer()).equals(firstBytes)).toBe(true)

    const bareResponse = await restClient.GET(historicalURL.pathname.replace(/^\/api/, ''))
    const wrongPrefix = new URL(historicalURL)
    wrongPrefix.searchParams.set('prefix', 'another-folder')
    const wrongPrefixResponse = await restClient.GET(
      `${wrongPrefix.pathname.replace(/^\/api/, '')}${wrongPrefix.search}`,
    )

    expect(bareResponse.status).toBe(404)
    expect(wrongPrefixResponse.status).toBe(404)

    const access = payload.collections[versionedCloudMediaSlug].config.access
    const read = access.read
    const readVersions = access.readVersions

    try {
      access.read = () => false
      const parentDenied = await restClient.GET(
        `${historicalURL.pathname.replace(/^\/api/, '')}${historicalURL.search}`,
      )

      expect(parentDenied.status).toBe(403)
      access.read = read
      access.readVersions = () => false
      const versionDenied = await restClient.GET(
        `${historicalURL.pathname.replace(/^\/api/, '')}${historicalURL.search}`,
      )

      expect(versionDenied.status).toBe(403)
    } finally {
      access.read = read
      access.readVersions = readVersions
    }

    await payload.restoreVersion({
      id: selected.id,
      collection: versionedCloudMediaSlug,
      overrideAccess: false,
    })

    const currentFiles = await getStoredFiles({ id: first.id, payload })
    const { docs: after } = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      pagination: false,
      where: { parent: { equals: first.id } },
    })

    expect(currentFiles[0]!.key).not.toBe(firstFiles[0]!.key)
    expect(versionedCloudFiles.get(currentFiles[0]!.key)).toEqual(firstBytes)
    expect(after.find(({ id }) => id === selected.id)?.version).toEqual(selected.version)

    const currentRead = await payload.findByID({
      id: first.id,
      collection: versionedCloudMediaSlug,
      overrideAccess: false,
    })
    const currentURL = new URL(currentRead.url!, 'http://localhost')
    const currentResponse = await restClient.GET(
      `${currentURL.pathname.replace(/^\/api/, '')}${currentURL.search}`,
    )
    const historicalAfterRestore = await restClient.GET(
      `${historicalURL.pathname.replace(/^\/api/, '')}${historicalURL.search}`,
    )

    expect(currentURL.searchParams.has('version')).toBe(false)
    expect(currentResponse.status).toBe(200)
    expect(Buffer.from(await currentResponse.arrayBuffer())).toEqual(firstBytes)
    expect(historicalAfterRestore.status).toBe(200)
    expect(Buffer.from(await historicalAfterRestore.arrayBuffer())).toEqual(firstBytes)
  })

  test('should retain exact cloud references across documents and non-latest versions', async ({
    payload,
  }) => {
    const collection = payload.collections[versionedCloudMediaSlug].config
    const source = { _objectKey: 'source', filename: 'source.png', prefix: 'originals' }
    const history = { _objectKey: 'old', filename: 'history.png', prefix: 'history' }
    const doc = await payload.db.create({
      collection: versionedCloudMediaSlug,
      data: { _objectKey: 'active', filename: 'current.png', original: source, prefix: 'current' },
    })
    await payload.db.create({
      collection: versionedCloudMediaSlug,
      data: { _objectKey: 'active', filename: 'shared.png', original: source, prefix: 'shared' },
    })
    const oldVersion = await payload.db.createVersion({
      autosave: false,
      collectionSlug: versionedCloudMediaSlug,
      parent: doc.id,
      updatedAt: '2026-01-01T00:00:00.000Z',
      versionData: { filename: 'history-main.png', original: history },
    })
    await payload.db.createVersion({
      autosave: false,
      collectionSlug: versionedCloudMediaSlug,
      parent: doc.id,
      updatedAt: '2026-01-02T00:00:00.000Z',
      versionData: { filename: 'current.png', original: source },
    })
    const versions = await payload.db.findVersions({
      collection: versionedCloudMediaSlug,
      where: { id: { equals: oldVersion.id } },
    })
    await Promise.all(
      Array.from({ length: 101 }, (_, index) =>
        payload.db.create({
          collection: versionedCloudMediaSlug,
          data: {
            filename: `other-${index}.png`,
            original: { ...source, _objectKey: `other-${index}` },
          },
        }),
      ),
    )
    const retained = [
      'originals/source/source.png',
      'originals/other-100/source.png',
      'history/old/history.png',
    ]
    const unreferenced = [
      'different-prefix/source/source.png',
      'originals/different-object/source.png',
    ]
    const bytes = await readFile(firstFile)
    for (const key of [...retained, ...unreferenced]) {
      versionedCloudFiles.set(key, bytes)
    }
    const req = await createPayloadRequest({ payload })

    expect(versions.docs[0]!.latest).toBeFalsy()
    await scheduleUnreferencedFileCleanup({
      candidates: [...retained, ...unreferenced].map((key) => ({
        key,
        roles: [{ type: 'original' }],
      })),
      collection,
      req,
    })

    expect([...versionedCloudFiles.keys()].sort()).toEqual(retained.sort())
    expect(versionedCloudCalls.deletes.sort()).toEqual(unreferenced.sort())
    expect(versionedCloudCalls.uploads).toBe(0)
  })

  test('should log failed cleanup without masking a nontransactional delete hook error', async ({
    payload,
  }) => {
    const first = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key

    await payload.update({
      id: first.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: secondFile,
    })
    const currentKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key
    const logged = vi.spyOn(payload.logger, 'error')
    versionedCloudFailure.deleteKey = firstKey
    const hooks = payload.collections[versionedCloudMediaSlug].config.hooks
    const afterDelete = hooks.afterDelete

    hooks.afterDelete = [
      ...afterDelete,
      () => {
        throw new Error('Cloud delete hook failed')
      },
    ]

    try {
      await expect(
        payload.delete({
          id: first.id,
          collection: versionedCloudMediaSlug,
          disableTransaction: true,
        }),
      ).rejects.toThrow('Cloud delete hook failed')

      expect(
        await payload.db.findOne({
          collection: versionedCloudMediaSlug,
          where: { id: { equals: first.id } },
        }),
      ).toBeNull()
      const versions = await payload.db.findVersions({
        collection: versionedCloudMediaSlug,
        where: { parent: { equals: first.id } },
      })

      expect(versions.docs).toEqual([])
      expect(versionedCloudFiles.has(firstKey)).toBe(true)
      expect(versionedCloudFiles.has(currentKey)).toBe(false)
      expect(versionedCloudCalls.deletes).toContain(firstKey)
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: expect.stringContaining(firstKey),
        }),
      )
    } finally {
      hooks.afterDelete = afterDelete
      logged.mockRestore()
    }
  })

  test('should give identical transformed uploads different original filenames', async ({
    payload,
  }) => {
    const first = await payload.create({
      collection: versionedConvertedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const second = await payload.create({
      collection: versionedConvertedCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })

    expect(first.original?.filename).toBeTruthy()
    expect(second.original?.filename).not.toBe(first.original?.filename)
    expect(second.original?.url).not.toBe(first.original?.url)
  })

  test('should regenerate provider URLs on every read', async ({ payload }) => {
    publicVersionedCloudURL.signature = 'first'

    const created = await payload.create({
      collection: versionedPublicCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })

    publicVersionedCloudURL.signature = 'second'

    const read = await payload.findByID({
      id: created.id,
      collection: versionedPublicCloudMediaSlug,
    })

    for (const url of [read.url, read.original?.url]) {
      expect(new URL(url!).searchParams.get('signature')).toBe('second')
    }
  })

  test('should keep the stored object folder in regenerated provider URLs', async ({ payload }) => {
    const created = await payload.create({
      collection: versionedPublicCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const read = await payload.findByID({
      id: created.id,
      collection: versionedPublicCloudMediaSlug,
    })
    const stored = await payload.db.findOne({
      collection: versionedPublicCloudMediaSlug,
      where: { id: { equals: created.id } },
    })
    const storedKeys = getStoredCloudFiles(stored).map(({ key }) => `/${key}`)

    expect(stored?._objectKey).toBeTruthy()
    for (const url of [created.url, created.original?.url, read.url, read.original?.url]) {
      expect(storedKeys).toContain(new URL(url!).pathname)
    }
  })

  test('should keep the stored object folder in selected provider URLs', async ({ payload }) => {
    const created = await payload.create({
      collection: versionedPublicCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const stored = await payload.db.findOne({
      collection: versionedPublicCloudMediaSlug,
      where: { id: { equals: created.id } },
    })
    const storedKeys = getStoredCloudFiles(stored).map(({ key }) => `/${key}`)
    const {
      docs: [selected],
    } = await payload.find({
      collection: versionedPublicCloudMediaSlug,
      select: { filename: true, original: { filename: true, url: true }, url: true },
      where: { id: { equals: created.id } },
    })

    for (const url of [selected?.url, selected?.original?.url]) {
      expect(storedKeys).toContain(new URL(url!).pathname)
    }
  })

  for (const reference of [
    { filename: 'notes.txt', mimeType: 'text/plain', readBytes: () => Buffer.from('provider') },
    { filename: 'photo.png', mimeType: 'image/png', readBytes: () => readFile(firstFile) },
  ]) {
    test(`should save the provider filename for a ${reference.mimeType} upload reference without a receipt`, async ({
      payload,
      restClient,
    }) => {
      const bytes = await reference.readBytes()
      const formData = new FormData()

      versionedCloudFiles.set(reference.filename, bytes)
      formData.append('_payload', JSON.stringify({}))
      formData.append(
        'file',
        JSON.stringify({
          filename: reference.filename,
          mimeType: reference.mimeType,
          size: bytes.length,
          uploadReference: {},
        }),
      )

      const response = await restClient.POST(`/${referencedCloudMediaSlug}`, { body: formData })
      const { doc } = await response.json<{ doc: { id: number | string } }>()
      const stored = await payload.db.findOne({
        collection: referencedCloudMediaSlug,
        where: { id: { equals: doc.id } },
      })

      expect(response.status).toBe(201)
      expect(stored?.filename).toBe(reference.filename)
      expect(getStoredCloudFiles(stored).map(({ key }) => key)).toEqual([
        ...versionedCloudFiles.keys(),
      ])
    })
  }

  test('should recognise a legacy direct file after its URL signature changes', async ({
    payload,
  }) => {
    publicVersionedCloudURL.signature = 'first'

    const created = await payload.create({
      collection: versionedPublicVariantCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const legacyKey = 'legacy-signed.png'
    const legacySmallKey = 'legacy-signed-100x100.png'
    const bytes = await readFile(secondFile)
    const legacyData = {
      _objectKey: null,
      filename: legacyKey,
      original: { filename: null, filesize: null, mimeType: null, url: null },
      url: `https://files.example.test/${legacyKey}?signature=first`,
      variants: {
        small: {
          _objectKey: null,
          filename: legacySmallKey,
          filesize: bytes.length,
          height: 100,
          mimeType: 'image/png',
          prefix: null,
          url: `https://files.example.test/${legacySmallKey}?signature=first`,
          width: 100,
        },
      },
    }

    versionedCloudFiles.clear()
    versionedCloudFiles.set(legacyKey, bytes)
    versionedCloudFiles.set(legacySmallKey, bytes)
    await payload.db.updateOne({
      collection: versionedPublicVariantCloudMediaSlug,
      data: legacyData,
      where: { id: { equals: created.id } },
    })
    const { docs: versions } = await payload.db.findVersions({
      collection: versionedPublicVariantCloudMediaSlug,
      where: { parent: { equals: created.id } },
    })
    for (const row of versions) {
      await payload.db.updateVersion({
        id: row.id,
        collection: versionedPublicVariantCloudMediaSlug,
        versionData: {
          createdAt: row.createdAt,
          latest: row.latest,
          parent: row.parent,
          updatedAt: row.updatedAt,
          version: { ...row.version, ...legacyData },
        },
      })
    }

    publicVersionedCloudURL.signature = 'second'
    await payload.update({
      id: created.id,
      collection: versionedPublicVariantCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const { docs: retained } = await payload.db.findVersions({
      collection: versionedPublicVariantCloudMediaSlug,
      where: { parent: { equals: created.id } },
    })
    const legacyVersion = retained.find(({ version }) => version.filename === legacyKey)?.version

    expect(versionedCloudFiles.get(legacyKey)?.equals(bytes)).toBe(true)
    expect(legacyVersion?.original?.filename).toBe(legacyKey)
  })

  test('should keep authorized public provider URLs direct across history and restore', async ({
    payload,
  }) => {
    const first = await payload.create({
      collection: versionedPublicCloudMediaSlug,
      data: {},
      filePath: firstFile,
    })
    const firstStored = await payload.db.findOne({
      collection: versionedPublicCloudMediaSlug,
      where: { id: { equals: first.id } },
    })
    const firstKey = getStoredCloudFiles(firstStored)[0]?.key

    await payload.update({
      id: first.id,
      collection: versionedPublicCloudMediaSlug,
      data: {},
      filePath: secondFile,
    })
    const { docs } = await payload.db.findVersions({
      collection: versionedPublicCloudMediaSlug,
      pagination: false,
      where: { parent: { equals: first.id } },
    })
    const selected = docs.find(({ version }) =>
      getStoredCloudFiles(version).some(({ key }) => key === firstKey),
    )!
    const historical = await payload.findVersionByID({
      id: selected.id,
      collection: versionedPublicCloudMediaSlug,
      overrideAccess: false,
    })

    expect(historical.version.original?.url).toMatch(/^https:\/\/files\.example\.test\//)
    for (const url of [historical.version.url, historical.version.original!.url]) {
      expect(new URL(url!).searchParams.has('version')).toBe(false)
    }

    await payload.restoreVersion({
      id: selected.id,
      collection: versionedPublicCloudMediaSlug,
      overrideAccess: false,
    })
    const current = await payload.findByID({
      id: first.id,
      collection: versionedPublicCloudMediaSlug,
    })

    expect(current.original?.url).toMatch(/^https:\/\/files\.example\.test\//)
    expect(current.url).toMatch(/^https:\/\/files\.example\.test\//)
  })

  test('should remove staged cloud bytes when an upload fails', async ({ payload }) => {
    const first = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key
    const originalKeys = [...versionedCloudFiles.keys()]

    versionedCloudFailure.uploadNumber = versionedCloudCalls.uploads + 1
    await expect(
      payload.update({
        id: first.id,
        collection: versionedCloudMediaSlug,
        data: {},
        filePath: secondFile,
        overrideAccess: true,
      }),
    ).rejects.toThrow('Cloud test upload failed')

    expect((await getStoredFiles({ id: first.id, payload }))[0]?.key).toBe(firstKey)
    expect([...versionedCloudFiles.keys()]).toEqual(originalKeys)
  })

  test.options(
    'should remove staged cloud bytes when a later hook fails with a transaction',
    { db: isTransactionalMongoAdapter },
    async ({ payload }) => {
      const first = await payload.create({
        collection: versionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key
      const originalKeys = [...versionedCloudFiles.keys()]

      const req = await createPayloadRequest({ payload })
      versionedCloudFailure.afterChange = true
      await expect(
        payload.update({
          id: first.id,
          collection: versionedCloudMediaSlug,
          data: {},
          filePath: secondFile,
          overrideAccess: true,
          req,
        }),
      ).rejects.toThrow('Cloud test afterChange failed')

      expect(Object.hasOwn(req.context, '_payloadManagedCloudStorage')).toBe(false)
      expect(Object.hasOwn(req.context, '_payloadManagedCloudMetadata')).toBe(false)
      const current = await payload.findByID({
        id: first.id,
        collection: versionedCloudMediaSlug,
        overrideAccess: true,
      })
      expect((await getStoredFiles({ id: current.id, payload }))[0]?.key).toBe(firstKey)
      expect([...versionedCloudFiles.keys()]).toEqual(originalKeys)
      expect(versionedCloudCalls.deletes).not.toContain(firstKey)
    },
  )

  test.options(
    'should retain the saved cloud file when a hook fails without a transaction',
    { db: (adapter) => adapter === 'sqlite' },
    async ({ payload }) => {
      const first = await payload.create({
        collection: versionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key
      versionedCloudFailure.afterChange = true

      await expect(
        payload.update({
          id: first.id,
          collection: versionedCloudMediaSlug,
          data: {},
          filePath: secondFile,
          overrideAccess: true,
        }),
      ).rejects.toThrow('Cloud test afterChange failed')

      const currentKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key

      expect(currentKey).not.toBe(firstKey)
      expect(versionedCloudFiles.get(currentKey)).toEqual(await readFile(secondFile))
      expect(versionedCloudFiles.get(firstKey)).toEqual(await readFile(firstFile))
    },
  )

  test('should keep published bytes when saving a draft replacement', async ({ payload }) => {
    const published = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const publishedKey = (await getStoredFiles({ id: published.id, payload }))[0]!.key

    const draft = await payload.update({
      id: published.id,
      collection: versionedCloudMediaSlug,
      data: {},
      draft: true,
      filePath: secondFile,
      overrideAccess: true,
    })

    const draftWithHidden = await payload.findByID({
      id: draft.id,
      collection: versionedCloudMediaSlug,
      draft: true,
      overrideAccess: true,
      showHiddenFields: true,
    })
    expect(getStoredCloudFiles(draftWithHidden)[0]?.key).not.toBe(publishedKey)
    expect(versionedCloudFiles.has(publishedKey)).toBe(true)
    expect(versionedCloudCalls.deletes).toEqual([])

    const current = await payload.findByID({
      id: published.id,
      collection: versionedCloudMediaSlug,
      overrideAccess: true,
    })
    expect((await getStoredFiles({ id: current.id, payload }))[0]?.key).toBe(publishedKey)
  })

  test.options(
    'should remove staged cloud bytes when the document write fails',
    { db: isTransactionalMongoAdapter },
    async ({ payload }) => {
      const first = await payload.create({
        collection: versionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key
      const originalKeys = [...versionedCloudFiles.keys()]
      const updateOne = payload.db.updateOne.bind(payload.db)
      const spy = vi.spyOn(payload.db, 'updateOne').mockImplementation(async (args) => {
        if (args.collection === versionedCloudMediaSlug && 'filename' in args.data) {
          throw new Error('Cloud test document write failed')
        }
        return updateOne(args)
      })

      try {
        await expect(
          payload.update({
            id: first.id,
            collection: versionedCloudMediaSlug,
            data: {},
            filePath: secondFile,
            overrideAccess: true,
          }),
        ).rejects.toThrow('Cloud test document write failed')
      } finally {
        spy.mockRestore()
      }

      expect((await getStoredFiles({ id: first.id, payload }))[0]?.key).toBe(firstKey)
      expect([...versionedCloudFiles.keys()]).toEqual(originalKeys)
      expect(versionedCloudCalls.deletes).not.toContain(firstKey)
    },
  )

  test.options(
    'should retain the current cloud file when a document write fails without a transaction',
    { db: (adapter) => adapter === 'sqlite' },
    async ({ payload }) => {
      const first = await payload.create({
        collection: versionedCloudMediaSlug,
        data: {},
        filePath: firstFile,
        overrideAccess: true,
      })
      const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key
      const updateOne = payload.db.updateOne.bind(payload.db)
      const spy = vi.spyOn(payload.db, 'updateOne').mockImplementation(async (args) => {
        if (args.collection === versionedCloudMediaSlug && 'filename' in args.data) {
          throw new Error('Cloud test document write failed')
        }
        return updateOne(args)
      })

      try {
        await expect(
          payload.update({
            id: first.id,
            collection: versionedCloudMediaSlug,
            data: {},
            filePath: secondFile,
            overrideAccess: true,
          }),
        ).rejects.toThrow('Cloud test document write failed')
      } finally {
        spy.mockRestore()
      }

      expect((await getStoredFiles({ id: first.id, payload }))[0]?.key).toBe(firstKey)
      expect(versionedCloudFiles.get(firstKey)).toEqual(await readFile(firstFile))
      expect(versionedCloudCalls.deletes).not.toContain(firstKey)
    },
  )

  test('should give repeated writes with the same filename distinct objects', async ({
    payload,
  }) => {
    const first = await payload.create({
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
    })
    const firstKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key

    await payload.update({
      id: first.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
      overwriteExistingFiles: true,
    })
    const secondKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key

    await payload.update({
      id: first.id,
      collection: versionedCloudMediaSlug,
      data: {},
      filePath: firstFile,
      overrideAccess: true,
      overwriteExistingFiles: true,
    })
    const thirdKey = (await getStoredFiles({ id: first.id, payload }))[0]!.key

    expect(new Set([firstKey, secondKey, thirdKey]).size).toBe(3)
    expect([firstKey, secondKey, thirdKey].every((key) => versionedCloudFiles.has(key))).toBe(true)
    expect(versionedCloudCalls.uploads).toBe(3)
    expect(versionedCloudCalls.deletes).toEqual([])
  })

  for (const reference of ['current', 'version'] as const) {
    test(`should retain a cloud object referenced by an untouched legacy ${reference}`, async ({
      payload,
    }) => {
      const bytes = await readFile(firstFile)
      const filename = 'legacy-shared.png'
      versionedCloudFiles.set(filename, bytes)
      const data = {
        filename,
        filesize: bytes.length,
        mimeType: 'image/png',
        url: `/api/${versionedCloudMediaSlug}/file/${filename}`,
      }
      const owner = await payload.db.create({ collection: versionedCloudMediaSlug, data })
      if (reference === 'version') {
        await payload.db.createVersion({
          collectionSlug: versionedCloudMediaSlug,
          parent: owner.id,
          versionData: data,
        })
        await payload.db.updateOne({
          collection: versionedCloudMediaSlug,
          data: { filename: 'other.png', url: `/api/${versionedCloudMediaSlug}/file/other.png` },
          where: { id: { equals: owner.id } },
        })
      }
      const req = await createPayloadRequest({ payload })
      const candidates = [{ key: filename, roles: [{ type: 'original' as const }] }]
      const collection = payload.collections[versionedCloudMediaSlug].config

      await scheduleUnreferencedFileCleanup({ candidates, collection, req })

      expect(versionedCloudFiles.get(filename)).toEqual(bytes)
      await payload.delete({
        id: owner.id,
        collection: versionedCloudMediaSlug,
        overrideAccess: true,
      })
      expect(versionedCloudFiles.has(filename)).toBe(false)
    })
  }

  test('should read and restore an untouched legacy cloud version', async ({
    payload,
    restClient,
  }) => {
    const bytes = await readFile(firstFile)
    const filename = 'legacy-history.png'
    versionedCloudFiles.set(filename, bytes)
    const data = {
      filename,
      filesize: bytes.length,
      mimeType: 'image/png',
      url: `/api/${versionedCloudMediaSlug}/file/${filename}`,
    }
    const owner = await payload.db.create({ collection: versionedCloudMediaSlug, data })
    const selected = await payload.db.createVersion({
      collectionSlug: versionedCloudMediaSlug,
      parent: owner.id,
      versionData: data,
    })
    versionedCloudFiles.set('other.png', await readFile(secondFile))
    await payload.db.updateOne({
      collection: versionedCloudMediaSlug,
      data: { filename: 'other.png', url: `/api/${versionedCloudMediaSlug}/file/other.png` },
      where: { id: { equals: owner.id } },
    })

    await payload.db.updateVersion({
      id: selected.id,
      collection: versionedCloudMediaSlug,
      versionData: { ...selected, latest: false },
    })
    await payload.db.createVersion({
      collectionSlug: versionedCloudMediaSlug,
      parent: owner.id,
      versionData: {
        ...data,
        filename: 'other.png',
        url: `/api/${versionedCloudMediaSlug}/file/other.png`,
      },
    })

    const response = await restClient.GET(
      `/${versionedCloudMediaSlug}/file/${filename}?version=${selected.id}`,
    )

    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
    await payload.restoreVersion({
      id: selected.id,
      collection: versionedCloudMediaSlug,
      overrideAccess: true,
    })
    const current = await payload.db.findOne({
      collection: versionedCloudMediaSlug,
      where: { id: { equals: owner.id } },
    })
    expect(current?.filename).not.toBe(filename)
    expect(versionedCloudFiles.get(getStoredCloudFiles(current)[0]!.key)).toEqual(bytes)
    expect(versionedCloudFiles.get(filename)).toEqual(bytes)
  })
})
