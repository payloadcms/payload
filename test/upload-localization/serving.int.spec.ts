import type { Where } from 'payload'

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createPayloadRequest } from 'payload'
import sharp from 'sharp'
import { expect, vi } from 'vitest'

// eslint-disable-next-line payload/no-relative-monorepo-imports -- Exercise the server action used by the Admin drawer.
import { copyDataFromLocale } from '../../packages/ui/src/utilities/copyDataFromLocale.js'
import { test } from '../__helpers/int/vitest.js'
import { versionedCloudFiles } from '../plugin-cloud-storage/versionedCloudStorage.js'
import { isolateTestStorage } from './isolateTestStorage.js'

const collection = 'localized-media'
const image = path.resolve(import.meta.dirname, '../uploads/image.png')
const secondImage = path.resolve(import.meta.dirname, '../uploads/test-image.png')

test.suite('Localized upload file endpoints', { config: './config.ts' }, () => {
  isolateTestStorage()

  test('serves a legacy cloud variant with the prefix inherited from its historical file', async ({
    payload,
    restClient,
  }) => {
    const collection = 'localized-cloud-variants'
    const filename = 'legacy-main.png',
      prefix = 'photos',
      small = 'legacy-card.png'
    const url = (name: string) => '/api/' + collection + '/file/' + name
    const bytes = await readFile(image)
    const data = {
      prefix,
      filename: { fr: filename },
      filesize: { fr: bytes.length },
      mimeType: { fr: 'image/png' },
      url: { fr: url(filename) },
      variants: {
        fr: {
          card: {
            filename: small,
            filesize: bytes.length,
            mimeType: 'image/png',
            height: 32,
            width: 32,
            url: url(small),
          },
        },
      },
    }
    const doc = await payload.db.create({ collection, data })
    const now = new Date().toISOString()
    const version = await payload.db.createVersion({
      autosave: false,
      createdAt: now,
      updatedAt: now,
      collectionSlug: collection,
      parent: doc.id,
      versionData: data,
    })
    versionedCloudFiles.set(prefix + '/' + small, bytes)
    try {
      const response = await restClient.GET(
        `/${collection}/file/${small}?version=${version.id}&prefix=${prefix}`,
      )
      expect(response.status).toBe(200)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
    } finally {
      versionedCloudFiles.delete(prefix + '/' + small)
    }
  })

  test('serves the current public metadata after planning a stored variant', async ({
    payload,
    restClient,
  }) => {
    const doc = await payload.create({
      collection,
      data: { caption: 'first' },
      filePath: image,
      locale: 'en',
    })
    const config = payload.collections[collection].config
    const originalRead = config.access.read
    const handlers = config.upload.handlers
    const transformers = payload.config.upload.transformers
    try {
      config.access.read = () => ({ id: { equals: doc.id } })
      config.upload.handlers = [
        (_req, { doc }) => new Response(String('caption' in doc ? doc.caption : '')),
      ]
      let updated = false
      payload.config.upload.transformers = [
        {
          slug: 'observe-public-caption',
          mimeTypes: ['image/png'],
          canTransform: async () => {
            if (!updated) {
              updated = true
              await payload.db.updateOne({ id: doc.id, collection, data: { caption: 'second' } })
            }
            return false
          },
          handleRequest: () => Promise.resolve({ status: 'continue' }),
        },
      ]
      const response = await restClient.GET(`/${collection}/file/${doc.variants!.card!.filename!}`)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('second')
    } finally {
      config.access.read = originalRead
      config.upload.handlers = handlers
      payload.config.upload.transformers = transformers
    }
  })

  test('resolves the owning locale before collection access on a bare URL', async ({
    payload,
    restClient,
  }) => {
    const name = 'served-french-only.txt'
    const config = payload.collections[collection].config
    const directory = config.upload.staticDir!
    const bytes = 'French file bytes'
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, name), bytes)
    const previousAccess = config.access.read
    const transformers = payload.config.upload.transformers
    try {
      await payload.db.create({
        collection,
        data: {
          filename: { fr: name },
          mimeType: { fr: 'text/plain' },
          filesize: { fr: bytes.length },
        },
      })
      config.access.read = ({ isReadingStaticFile, req }) =>
        !isReadingStaticFile || req.locale === 'fr'
      for (const configured of [transformers, []]) {
        payload.config.upload.transformers = configured
        const response = await restClient.GET(`/${collection}/file/${name}?locale=en`)
        expect(response.status).toBe(200)
        expect(await response.text()).toBe(bytes)
      }
    } finally {
      config.access.read = previousAccess
      payload.config.upload.transformers = transformers
      await rm(path.join(directory, name), { force: true })
    }
  })

  test('checks the file owner locale for current and historical main, original and variant URLs', async ({
    payload,
    restClient,
  }) => {
    const originalBytes = await readFile(image)
    const fr = await payload.create({ collection, data: {}, filePath: image, locale: 'fr' })
    const config = payload.collections[collection].config
    const originalAccess = config.access
    try {
      const {
        docs: [revision],
      } = await payload.findVersions({ collection, where: { parent: { equals: fr.id } } })
      const version = await payload.findVersionByID({ collection, id: revision!.id, locale: 'fr' })
      config.access = {
        ...originalAccess,
        read: ({ id, isReadingStaticFile, req }) =>
          !isReadingStaticFile ||
          (id === fr.id && req.headers.get('x-allowed-file-locale') === req.locale),
        readVersions: ({ req }) => req.headers.get('x-allowed-version-locale') === req.locale,
      }
      for (const [file, historical] of [
        [fr, false],
        [version.version, true],
      ] as const) {
        const files = [file.url, file.original?.url, file.variants?.card?.url]
        for (const [index, value] of files.entries()) {
          expect(value).toBeTruthy()
          const url = new URL(value!, 'http://localhost')
          expect(url.searchParams.has('version')).toBe(historical)
          expect(url.searchParams.has('locale')).toBe(false)
          url.searchParams.set('locale', 'en')
          const route = `/${url.pathname.split('/api/')[1]}${url.search}` as const
          const response = await restClient.GET(route, {
            headers: { 'x-allowed-file-locale': 'fr', 'x-allowed-version-locale': 'fr' },
          })
          expect(response.status).toBe(200)
          expect(response.headers.get('cache-control')).toMatch(/private|no-store/)
          expect(response.headers.get('content-type')).toMatch(/image\/png/)
          const bytes = Buffer.from(await response.arrayBuffer())
          expect(bytes.length).toBeGreaterThan(0)
          expect(bytes.equals(originalBytes)).toBe(index < 2)
          const denied = await restClient.GET(route, {
            headers: { 'x-allowed-file-locale': 'en', 'x-allowed-version-locale': 'fr' },
          })
          expect(denied.status).toBe(403)
          const versionAccess = await restClient.GET(route, {
            headers: { 'x-allowed-file-locale': 'fr', 'x-allowed-version-locale': 'en' },
          })
          expect(versionAccess.status).toBe(historical ? 403 : 200)
          await versionAccess.arrayBuffer()
        }
      }
    } finally {
      config.access = originalAccess
      await payload.delete({ id: fr.id, collection })
    }
  })

  test('marks historical URLs inside all-locale maps and serves the corresponding bytes', async ({
    payload,
    restClient,
  }) => {
    const en = await payload.create({ collection, data: {}, filePath: image, locale: 'en' })
    try {
      await payload.update({ collection, id: en.id, data: {}, filePath: secondImage, locale: 'fr' })
      const {
        docs: [revision],
      } = await payload.findVersions({
        collection,
        limit: 1,
        sort: '-updatedAt',
        where: { parent: { equals: en.id } },
      })
      const res = await restClient.GET(`/${collection}/versions/${revision!.id}?locale=all`)
      const { version } = await res.json()
      for (const [locale, fixture] of [
        ['en', image],
        ['fr', secondImage],
      ] as const) {
        const card = version.variants?.[locale]?.card
        expect(card?.filename).toEqual(expect.any(String))
        const cardPath = path.join(
          payload.collections[collection].config.upload.staticDir!,
          card.filename,
        )
        for (const [value, expectedPath] of [
          [version.url?.[locale], fixture],
          [version.original?.[locale]?.url, fixture],
          [card.url, cardPath],
        ]) {
          expect(value).toEqual(expect.any(String))
          const url = new URL(value, 'http://localhost')
          expect(url.searchParams.get('version')).toBe(String(revision!.id))
          const result = await restClient.GET(`/${url.pathname.split('/api/')[1]}${url.search}`)
          expect(result.status).toBe(200)
          expect(Buffer.from(await result.arrayBuffer()).equals(await readFile(expectedPath))).toBe(
            true,
          )
        }
      }
    } finally {
      await payload.delete({ id: en.id, collection })
    }
  })

  test('serves a French draft file and then requires its version URL after replacement', async ({
    payload,
    restClient,
  }) => {
    const slug = 'localized-drafts'
    const created = await payload.create({
      collection: slug,
      data: { _status: 'published' },
      filePath: image,
      locale: 'en',
    })
    try {
      const draft = await payload.update({
        collection: slug,
        id: created.id,
        data: {},
        draft: true,
        filePath: secondImage,
        locale: 'fr',
      })
      const pathToFile = `/${slug}/file/${draft.filename}` as const
      const liveDraft = await restClient.GET(pathToFile)
      expect(liveDraft.status).toBe(200)
      const bytes = await readFile(secondImage)
      expect(Buffer.from(await liveDraft.arrayBuffer()).equals(bytes)).toBe(true)
      const version = (
        await payload.findVersions({
          collection: slug,
          where: { parent: { equals: created.id } },
          limit: 1,
          sort: '-updatedAt',
        })
      ).docs[0]!
      await payload.update({
        collection: slug,
        id: created.id,
        data: {},
        draft: true,
        filePath: image,
        locale: 'fr',
      })
      expect((await restClient.GET(pathToFile)).status).toBe(404)
      const archived = await payload.findVersionByID({
        collection: slug,
        id: version.id,
        locale: 'fr',
      })
      const historicalURL = new URL(archived.version.url!, 'http://localhost')
      historicalURL.searchParams.set('locale', 'en')
      const historical = await restClient.GET(
        `/${historicalURL.pathname.split('/api/')[1]}${historicalURL.search}`,
      )
      expect(historical.status).toBe(200)
      expect(Buffer.from(await historical.arrayBuffer()).equals(bytes)).toBe(true)
    } finally {
      await payload.delete({ collection: slug, id: created.id })
    }
  })

  test('runs request-time variants and access queries under their owning locale', async ({
    payload,
    restClient,
  }) => {
    const config = payload.collections[collection].config
    const en = await payload.create({
      collection,
      data: { caption: 'Allowed' },
      filePath: image,
      locale: 'en',
    })
    const transforms = payload.config.upload.transformers
    const originalRead = config.access.read
    try {
      const fr = await payload.update({
        collection,
        id: en.id,
        data: {},
        filePath: secondImage,
        locale: 'fr',
      })
      const checks: { filename: unknown; locale: unknown }[] = []
      payload.config.upload.transformers = [
        {
          slug: 'resize-on-request',
          mimeTypes: ['image/png'],
          canTransform: ({ purpose, req }) =>
            purpose === 'request-override' && req.searchParams.has('width'),
          handleRequest: async ({ doc, getSourceFile, req }) => {
            checks.push({ filename: doc.filename, locale: req.locale })
            const input = Buffer.from(await (await getSourceFile()).arrayBuffer())
            const output = await sharp(input).resize(8, 8).png().toBuffer()
            return {
              response: new Response(new Uint8Array(output), {
                headers: { 'content-type': 'image/png' },
              }),
              status: 'complete',
            }
          },
        },
      ]
      const owner: Where = {
        and: [{ id: { equals: fr.id } }, { filename: { equals: fr.filename! } }],
      }
      config.access.read = ({ isReadingStaticFile, req }) =>
        !isReadingStaticFile || (req.locale === 'fr' && owner)
      const result = await restClient.GET(
        `/${collection}/file/${fr.variants!.card!.filename}?locale=en&width=8`,
      )
      expect(result.status).toBe(200)
      const output = Buffer.from(await result.arrayBuffer())
      expect(await sharp(output).metadata()).toMatchObject({ height: 8, width: 8 })
      expect(checks).toEqual([{ filename: fr.filename, locale: 'fr' }])
      const english = await restClient.GET(`/${collection}/file/${en.filename}?locale=fr&width=8`)
      expect(english.status).toBe(403)
      expect(checks).toHaveLength(1)
    } finally {
      payload.config.upload.transformers = transforms
      config.access.read = originalRead
      await payload.delete({ collection, id: en.id })
    }
  })

  test('bounds missing-file lookups as unrelated locale maps and history grow', async ({
    payload,
    restClient,
  }) => {
    const find = vi.spyOn(payload.db, 'findOne')
    const versions = vi.spyOn(payload.db, 'findVersions')
    const findMany = vi.spyOn(payload.db, 'find')
    let seeded = 0
    const counts: number[] = []
    try {
      for (const total of [0, 100, 500]) {
        while (seeded < total) {
          const size = Math.min(25, total - seeded)
          await Promise.all(
            Array.from({ length: size }, async (_, offset) => {
              const filename = {
                en: `lookup-en-${seeded + offset}.png`,
                fr: `lookup-fr-${seeded + offset}.png`,
              }
              const doc = await payload.db.create({ collection, data: { filename } })
              const timestamp = new Date().toISOString()
              await payload.db.createVersion({
                createdAt: timestamp,
                updatedAt: timestamp,
                autosave: false,
                collectionSlug: collection,
                parent: doc.id,
                versionData: { filename },
              })
            }),
          )
          seeded += size
        }
        find.mockClear()
        versions.mockClear()
        findMany.mockClear()
        expect((await restClient.GET(`/${collection}/file/missing-asset.png`)).status).toBe(404)
        const queries = find.mock.calls.flatMap(([args], index) =>
          args.collection === collection ? [{ args, index }] : [],
        )
        counts.push(queries.length)
        expect(
          queries.every(({ args }) => JSON.stringify(args.where).includes('missing-asset.png')),
        ).toBe(true)
        expect(
          await Promise.all(queries.map(({ index }) => find.mock.results[index]!.value)),
        ).toEqual(queries.map(() => null))
        expect(versions.mock.calls.filter(([args]) => args.collection === collection)).toHaveLength(
          0,
        )
        expect(findMany.mock.calls.filter(([args]) => args.collection === collection)).toHaveLength(
          0,
        )
      }
      expect(counts).toEqual([3, 3, 3])
    } finally {
      find.mockRestore()
      versions.mockRestore()
      findMany.mockRestore()
    }
  }, 60000)

  test('copies the exact source file once and respects overwrite in Copy data to locale', async ({
    payload,
  }) => {
    const fr = await payload.create({ collection, data: {}, filePath: image, locale: 'fr' })
    try {
      const user = (await payload.find({ collection: 'users', limit: 1, overrideAccess: true }))
        .docs[0]!
      const req = await createPayloadRequest({ payload, user: { ...user, collection: 'users' } })
      const copy = async (overrideData: boolean) => {
        await copyDataFromLocale({
          collectionSlug: collection,
          docID: fr.id,
          fromLocale: 'fr',
          toLocale: 'de',
          overrideData,
          req,
        })
        return payload.findByID({ collection, id: fr.id, locale: 'de', fallbackLocale: false })
      }
      const first = await copy(false)
      expect(first.filename).toBeTruthy()
      expect(first.filename).not.toBe(fr.filename)
      expect(first.variants?.card?.filename).toBeTruthy()
      expect(first.variants?.card?.filename).not.toBe(fr.variants?.card?.filename)
      await payload.update({ collection, id: fr.id, data: {}, locale: 'fr', filePath: secondImage })
      expect((await copy(false)).filename).toBe(first.filename)
      const replaced = await copy(true)
      expect(replaced.filename).not.toBe(first.filename)
      await copyDataFromLocale({
        collectionSlug: collection,
        docID: fr.id,
        fromLocale: 'en',
        toLocale: 'de',
        overrideData: true,
        req,
      })
      const preserved = await payload.findByID({
        collection,
        id: fr.id,
        locale: 'de',
        fallbackLocale: false,
      })
      expect(preserved.filename).toBe(replaced.filename)
    } finally {
      await payload.delete({ id: fr.id, collection })
    }
  })

  test('copies a caption from a locale without a file', async ({ payload }) => {
    const collection = 'localized-unversioned'
    const english = await payload.create({
      collection,
      data: { caption: 'English guide' },
      filePath: image,
      locale: 'en',
    })
    await payload.update({
      collection,
      id: english.id,
      data: { caption: 'Guide français' },
      locale: 'fr',
    })
    const user = (await payload.find({ collection: 'users', limit: 1, overrideAccess: true }))
      .docs[0]!
    const req = await createPayloadRequest({ payload, user: { ...user, collection: 'users' } })
    const read = { collection, id: english.id, fallbackLocale: false } as const
    expect((await payload.findByID({ ...read, locale: 'fr' })).filename).toBeFalsy()
    await copyDataFromLocale({
      collectionSlug: collection,
      docID: english.id,
      fromLocale: 'fr',
      toLocale: 'de',
      overrideData: true,
      req,
    })
    const german = await payload.findByID({ ...read, locale: 'de' })
    expect(german.caption).toBe('Guide français')
    expect(german.filename).toBeFalsy()
    expect((await payload.findByID({ ...read, locale: 'en' })).filename).toBe(english.filename)
  })

  test('copies an ordinary caption through fallback and the exact French file', async ({
    payload,
  }) => {
    const slug = 'localized-unversioned'
    const en = await payload.create({
      collection: slug,
      data: { caption: 'Shared guide' },
      filePath: image,
      locale: 'en',
    })
    try {
      const fr = await payload.update({
        id: en.id,
        collection: slug,
        data: {},
        filePath: secondImage,
        locale: 'fr',
      })
      const source = await payload.findByID({
        id: en.id,
        collection: slug,
        fallbackLocale: false,
        locale: 'fr',
      })
      expect(source.caption).toBeFalsy()
      const user = (await payload.find({ collection: 'users', limit: 1, overrideAccess: true }))
        .docs[0]!
      const req = await createPayloadRequest({ payload, user: { ...user, collection: 'users' } })
      await copyDataFromLocale({
        collectionSlug: slug,
        docID: en.id,
        fromLocale: 'fr',
        toLocale: 'de',
        overrideData: true,
        req,
      })
      const de = await payload.findByID({
        id: en.id,
        collection: slug,
        fallbackLocale: false,
        locale: 'de',
      })
      expect(de.caption).toBe('Shared guide')
      expect(de.filesize).toBe(fr.filesize)
      expect(de.filename).not.toBe(fr.filename)
      await payload.update({
        id: en.id,
        collection: slug,
        data: { caption: 'German guide' },
        locale: 'de',
      })
      await copyDataFromLocale({
        collectionSlug: slug,
        docID: en.id,
        fromLocale: 'de',
        toLocale: 'fr',
        overrideData: false,
        req,
      })
      const preserved = await payload.findByID({
        id: en.id,
        collection: slug,
        fallbackLocale: false,
        locale: 'fr',
      })
      expect(preserved.caption).toBe('Shared guide')
      expect(preserved.filename).toBe(fr.filename)
    } finally {
      await payload.delete({ id: en.id, collection: slug })
    }
  })

  for (const { action, scenario, name, expectedPrefix } of [
    {
      action: 'copy',
      scenario: 'a Unicode stem',
      name: 'guide-' + '資料🧭'.repeat(24) + '.txt',
      expectedPrefix: /^guide-資料/,
    },
    { action: 'restore', scenario: 'a short stem', name: 'guide.txt', expectedPrefix: /^guide-/ },
    {
      action: 'copy',
      scenario: 'a long extension',
      name: 'guide.' + 'x'.repeat(230),
      expectedPrefix: /^[\w-]+\./,
    },
  ] as const) {
    test(`keeps filenames within 255 UTF-8 bytes during repeated ${action} with ${scenario}`, async ({
      payload,
    }) => {
      const content = Buffer.from('French guide')
      const doc = await payload.create({
        collection,
        locale: 'fr',
        data: {},
        file: { name, data: content, mimetype: 'text/plain', size: content.length },
      })
      const directory = payload.collections[collection].config.upload.staticDir!
      try {
        const user = (await payload.find({ collection: 'users', limit: 1, overrideAccess: true }))
          .docs[0]!
        const req = await createPayloadRequest({
          payload,
          user: { ...user, collection: 'users' },
        })
        let fromLocale: 'de' | 'fr' = 'fr'
        const names = new Set([doc.filename!])
        for (let index = 0; index < 8; index++) {
          if (action === 'copy') {
            const toLocale: 'de' | 'fr' = fromLocale === 'fr' ? 'de' : 'fr'
            await copyDataFromLocale({
              collectionSlug: collection,
              docID: doc.id,
              fromLocale,
              toLocale,
              overrideData: true,
              req,
            })
            fromLocale = toLocale
          } else {
            const versions = await payload.findVersions({
              collection,
              limit: 1,
              sort: '-updatedAt',
              where: { parent: { equals: doc.id } },
            })
            await payload.restoreFileVersion({
              id: versions.docs[0]!.id,
              collection,
              locale: fromLocale,
            })
          }
          const current = await payload.findByID({
            collection,
            id: doc.id,
            fallbackLocale: false,
            locale: fromLocale,
          })
          const filename = current.filename!
          expect(Buffer.byteLength(filename)).toBeLessThanOrEqual(255)
          expect(path.extname(filename)).toBe(path.extname(name))
          expect(filename).toMatch(expectedPrefix)
          expect(filename).not.toContain('\uFFFD')
          expect(Buffer.from(filename).toString()).toBe(filename)
          expect(names.has(filename)).toBe(false)
          names.add(filename)
          expect(await readFile(path.join(directory, filename))).toEqual(content)
        }
      } finally {
        await payload.delete({ collection, id: doc.id })
      }
    })
  }
})
