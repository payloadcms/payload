import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { isolateTestStorage } from './isolateTestStorage.js'

test.suite('Uploads without project localization', { config: './shared.config.ts' }, () => {
  isolateTestStorage()

  test('rejects a user collection with the upload reservation slug', async () => {
    await expect(
      buildConfigWithDefaults({
        suite: 'upload-localization-reserved-slug',
        config: {
          localization: { defaultLocale: 'en', locales: ['en', 'fr'] },
          collections: [
            { slug: 'localized-media', fields: [], upload: { localized: true } },
            { slug: 'payload-upload-reservations', fields: [] },
          ],
        },
      }),
    ).rejects.toThrow('Collection slug already in use: "payload-upload-reservations"')
  })
  test('keeps scalar storage and restores the saved bytes', async ({ payload }) => {
    const collection = 'shared-media'
    const image = path.resolve(import.meta.dirname, '../uploads/image.png')
    const pdf = path.resolve(import.meta.dirname, '../uploads/test-pdf.pdf')
    const created = await payload.create({
      collection,
      data: {},
      filePath: image,
      overrideAccess: true,
    })
    try {
      expect(typeof created.filename).toBe('string')
      const version = (
        await payload.findVersions({
          collection,
          limit: 1,
          overrideAccess: true,
          where: { parent: { equals: created.id } },
        })
      ).docs[0]!
      await payload.update({
        id: created.id,
        collection,
        data: {},
        filePath: pdf,
        overrideAccess: true,
      })
      const restored = await payload.restoreVersion({
        collection,
        id: version.id,
        overrideAccess: true,
      })
      expect(restored.mimeType).toBe('image/png')
      expect(
        await readFile(
          path.join(payload.collections[collection].config.upload.staticDir!, restored.filename!),
        ),
      ).toEqual(await readFile(image))
      expect(
        payload.config.collections.find(({ slug }) => String(slug) === 'plain')?.upload.localized,
      ).toBeFalsy()
    } finally {
      await payload.delete({ collection, id: created.id, overrideAccess: true })
    }
  })

  test('reports an invalid localized upload when the project has no locales', async () => {
    await expect(
      buildConfigWithDefaults({
        config: {
          collections: [{ slug: 'invalid', fields: [], upload: { localized: true } }],
          localization: false,
        },
        suite: 'upload-localization-invalid',
      }),
    ).rejects.toThrow(/upload.localized requires project localization/)
  })
})
