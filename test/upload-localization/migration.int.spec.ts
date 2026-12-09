import type { SQLiteAdapter } from '@payloadcms/db-sqlite'
import type { ClientUploadSession, JsonObject } from 'payload'

import { sql } from '@payloadcms/db-sqlite/drizzle'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { uploadSessionsCollectionSlug } from 'payload/internal'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { isolateTestStorage } from './isolateTestStorage.js'

function isSQLiteAdapter(adapter: unknown): adapter is SQLiteAdapter {
  return (
    typeof adapter === 'object' &&
    adapter !== null &&
    'name' in adapter &&
    adapter.name === 'sqlite'
  )
}

test.suite('Migrating shared files to one locale', { config: './config.ts' }, () => {
  isolateTestStorage()

  test('requires a new segmented session after enabling file localization', async ({
    payload,
    restClient,
  }) => {
    const collectionSlug = 'localized-cloud-variants'
    const upload = payload.collections[collectionSlug].config.upload
    const localized = upload.localized
    const sessions = `/${uploadSessionsCollectionSlug}` as const
    try {
      upload.localized = false
      const created = await restClient.POST(sessions, {
        body: JSON.stringify({
          collectionSlug,
          file: { filename: 'migration.png', mimeType: 'image/png', size: 4 },
          operation: 'create',
        }),
      })
      expect(created.status).toBe(201)
      const session: ClientUploadSession = await created.json()
      const resume = `${sessions}/${session.id}/instructions?locale=fr` as const
      expect((await restClient.POST(resume)).status).toBe(200)
      upload.localized = true
      const response = await restClient.POST(resume)
      expect(response.status).toBe(400)
      expect((await response.json()).errors[0].message).toBe('Invalid upload reference.')
    } finally {
      upload.localized = localized
    }
  })

  test.options(
    'upgrades scalar SQLite document and version tables and rolls back to a chosen locale',
    { db: (adapter) => adapter === 'sqlite' },
    async ({ payload, restClient }) => {
      const collection = 'localized-media'
      const image = path.resolve(import.meta.dirname, '../uploads/image.png')
      const source = await payload.create({
        collection,
        data: { caption: 'existing' },
        filePath: image,
        locale: 'en',
      })
      const [version] = (
        await payload.findVersions({
          collection,
          limit: 1,
          overrideAccess: true,
          where: { parent: { equals: source.id } },
        })
      ).docs
      // The fixture generated these tables and indexes from this collection's actual transformer configuration.
      const adapter: unknown = payload.db
      if (!isSQLiteAdapter(adapter)) {
        throw new Error('Expected the SQLite integration adapter')
      }
      const db = adapter.drizzle
      const tables = await Promise.all(
        ['localized_media', '_localized_media_v'].map(async (parent) => {
          const locales = parent + '_locales'
          const schema = await db.all<{ sql: string }>(
            sql`SELECT sql FROM sqlite_schema WHERE tbl_name = ${locales} AND sql IS NOT NULL ORDER BY type DESC`,
          )
          const columns = (
            await db.all<{ name: string; type: string }>(
              sql`SELECT name, type FROM pragma_table_info(${locales})`,
            )
          ).filter(({ name }) => !['_locale', '_parent_id', 'id'].includes(name))
          const names = columns.map(({ name }) => sql.identifier(name))
          return {
            columns,
            locales: sql.identifier(locales),
            names: sql.join(names, sql`, `),
            parent: sql.identifier(parent),
            schema,
          }
        }),
      )

      const downgrade = async (locale: string) =>
        db.transaction(async (tx) => {
          for (const table of tables) {
            for (const { name, type } of table.columns) {
              await tx.run(
                sql`ALTER TABLE ${table.parent} ADD COLUMN ${sql.identifier(name)} ${sql.raw(type)}`,
              )
            }
            await tx.run(
              sql`UPDATE ${table.parent} SET (${table.names}) = (SELECT ${table.names} FROM ${table.locales} WHERE _parent_id = ${table.parent}.id AND _locale = ${locale})`,
            )
            await tx.run(sql`DROP TABLE ${table.locales}`)
          }
        })
      const upgrade = async (locale: string) =>
        db.transaction(async (tx) => {
          for (const table of tables) {
            for (const row of table.schema) {
              await tx.run(sql.raw(row.sql))
            }
            await tx.run(
              sql`INSERT INTO ${table.locales} (_parent_id, _locale, ${table.names}) SELECT id, ${locale}, ${table.names} FROM ${table.parent}`,
            )
            for (const { name } of table.columns) {
              await tx.run(sql`ALTER TABLE ${table.parent} DROP COLUMN ${sql.identifier(name)}`)
            }
          }
        })

      try {
        await downgrade('en')
        for (const locale of ['fr', 'de'] as const) {
          expect(
            await db.all(sql`SELECT filename FROM localized_media WHERE id = ${source.id}`),
          ).toMatchObject([{ filename: source.filename }])
          expect(
            await db.all(
              sql`SELECT version_filename FROM _localized_media_v WHERE id = ${version!.id}`,
            ),
          ).toMatchObject([{ version_filename: source.filename }])
          await upgrade(locale)
          const migrated = await payload.findByID({
            id: source.id,
            collection,
            fallbackLocale: false,
            locale,
          })
          expect(migrated).toMatchObject({
            caption: 'existing',
            filename: source.filename,
            variants: { card: { filename: source.variants?.card?.filename } },
          })
          expect(
            (
              await payload.findByID({
                id: source.id,
                collection,
                fallbackLocale: false,
                locale: 'en',
              })
            ).filename,
          ).toBeFalsy()
          const historical = await restClient.GET(
            `/${collection}/file/${source.filename}?version=${version!.id}`,
          )
          expect(historical.status).toBe(200)
          expect(Buffer.from(await historical.arrayBuffer())).toEqual(await readFile(image))
          if (locale === 'fr') {
            await downgrade(locale)
          }
        }
      } finally {
        // A failed migration stays in its original schema because all DDL and row changes share a transaction.
        const [table] = await db.all(
          sql`SELECT name FROM sqlite_schema WHERE name = 'localized_media_locales'`,
        )
        if (!table) {
          await upgrade('en')
        }
        await payload.delete({ id: source.id, collection })
      }
    },
  )

  test('moves legacy current and historical file data without copying or renaming stored bytes', async ({
    payload,
    restClient,
  }) => {
    const { localizeUploadFields } = await import('payload/migrations')
    const collection = 'localized-media'
    const image = path.resolve(import.meta.dirname, '../uploads/image.png')
    const current = await payload.create({
      collection,
      data: { caption: 'retain me' },
      filePath: image,
      locale: 'en',
    })
    try {
      const {
        docs: [version],
      } = await payload.db.findVersions<JsonObject>({
        collection,
        limit: 1,
        where: { parent: { equals: current.id } },
      })
      // These are the scalar columns or BSON values that existed before enabling the option.
      const legacy: JsonObject = {
        filename: current.filename,
        mimeType: current.mimeType,
        url: current.url,
        filesize: current.filesize,
        width: current.width,
        height: current.height,
        variants: current.variants,
        original: current.original,
      }
      const legacyHistory = { ...legacy }
      delete legacyHistory.original
      const migrate = (document: JsonObject) =>
        localizeUploadFields({ collection, document, locale: 'fr', payload })
      expect(() =>
        localizeUploadFields({ collection, document: legacy, locale: 'unknown', payload }),
      ).toThrow(/configured destination locale/)
      const patch = migrate({ ...legacy, caption: 'retain me', prefix: 'shared-prefix' })
      expect(patch).not.toHaveProperty('caption')
      expect(patch).not.toHaveProperty('prefix')
      expect(patch).toMatchObject({
        filename: { fr: current.filename },
        variants: { fr: current.variants },
      })
      expect(migrate({ ...legacy, ...patch })).toEqual({})
      await payload.db.updateOne({ id: current.id, collection, data: patch })
      await payload.db.updateVersion({
        id: version!.id,
        collection,
        versionData: {
          ...version!,
          version: { caption: 'old caption', ...migrate(legacyHistory) },
        },
      })
      const migrated = await payload.findByID({
        id: current.id,
        collection,
        locale: 'fr',
        fallbackLocale: false,
      })
      expect(migrated).toMatchObject({ caption: 'retain me', filename: current.filename })
      const historical = await payload.findVersionByID({
        id: version!.id,
        collection,
        locale: 'fr',
        fallbackLocale: false,
        overrideAccess: true,
      })
      expect(historical.version).toMatchObject({
        caption: 'old caption',
        filename: current.filename,
      })
      const restoredBytes = await restClient.GET(
        `/${collection}/file/${current.filename}?version=${version!.id}`,
      )
      expect(restoredBytes.status).toBe(200)
      expect(Buffer.from(await restoredBytes.arrayBuffer())).toEqual(await readFile(image))
    } finally {
      await payload.delete({ id: current.id, collection })
    }
  })
})
