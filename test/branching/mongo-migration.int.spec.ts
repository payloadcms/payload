import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload, User } from 'payload'

import { assert, expect } from 'vitest'

import { migrateBranching } from '../../packages/db-mongodb/src/predefinedMigrations/migrateBranching.js'
import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import {
  branchChangesSlug,
  branchesSlug,
  homepageGlobalSlug,
  pagesSlug,
  uniqueSlug,
} from './shared.js'

let payload: Payload
let editor: User

test.suite(
  'Branching: mongo-migration',
  { config: './config.ts', resetBetweenTests: false },
  () => {
    test.beforeAll(async ({ payloadInstance }) => {
      payload = payloadInstance

      const login = await payload.login({ collection: 'users', data: devUser })
      assert(login.user, 'Expected the seeded user to sign in.')
      editor = login.user
    })

    test.options.describe('Existing MongoDB data migration', { db: 'mongo' }, () => {
      test('should backfill main data and replace a stale unrestricted unique index', async () => {
        const adapter = payload.db as MongooseAdapter
        const branch = await payload.create({
          collection: branchesSlug,
          data: { name: 'migrated-index' },
          user: editor,
        })
        const page = await payload.create({
          user: editor,
          collection: pagesSlug,
          data: { _status: 'published', title: 'legacy page' },
        })
        const unique = await payload.create({
          user: editor,
          collection: uniqueSlug,
          data: { slug: 'legacy-unique' },
        })

        await payload.updateGlobal({
          user: editor,
          slug: homepageGlobalSlug,
          data: { heroTitle: 'legacy global' },
        })

        await adapter.collections[pagesSlug].updateOne({ _id: page.id }, { $unset: { _branch: 1 } })
        await adapter.versions[pagesSlug].updateMany(
          { parent: page.id },
          { $unset: { _branch: 1 } },
        )
        await adapter.globals.updateOne(
          { globalType: homepageGlobalSlug },
          { $set: { _branch: null } },
        )
        await adapter.versions[homepageGlobalSlug].updateMany(
          { 'version.heroTitle': 'legacy global' },
          { $set: { _branch: null } },
        )
        await adapter.collections[uniqueSlug].collection.createIndex(
          { slug: 1 },
          { name: 'legacy_slug_unique', sparse: true, unique: true },
        )

        await expect(
          payload.create({
            user: editor,
            branch: branch.name,
            collection: uniqueSlug,
            data: { slug: 'legacy-unique' },
          }),
        ).rejects.toThrow()

        await migrateBranching({ payload })

        const migratedPage = await adapter.collections[pagesSlug]
          .findById(page.id)
          .lean<Record<string, unknown>>()
        const migratedVersions = await adapter.versions[pagesSlug]
          .find({ parent: page.id })
          .lean<Record<string, unknown>[]>()
        const migratedGlobal = await adapter.globals
          .findOne({ globalType: homepageGlobalSlug })
          .lean<Record<string, unknown>>()
        const migratedGlobalVersions = await adapter.versions[homepageGlobalSlug]
          .find({ 'version.heroTitle': 'legacy global' })
          .lean<Record<string, unknown>[]>()

        expect(migratedPage?._branch).toBe('main')
        expect(migratedVersions.every((version) => version._branch === 'main')).toBe(true)
        expect(migratedGlobal?._branch).toBe('main')
        expect(migratedGlobalVersions.every((version) => version._branch === 'main')).toBe(true)

        const indexes = await adapter.collections[uniqueSlug].collection.indexes()

        expect(indexes.some((index) => index.name === 'legacy_slug_unique')).toBe(false)

        const onBranch = await payload.create({
          user: editor,
          branch: branch.name,
          collection: uniqueSlug,
          data: { slug: 'legacy-unique' },
        })

        expect(onBranch.slug).toBe('legacy-unique')

        await payload.delete({
          user: editor,
          id: onBranch.id,
          branch: false,
          collection: uniqueSlug,
        })
        await payload.delete({ user: editor, id: unique.id, branch: false, collection: uniqueSlug })
        await payload.delete({ user: editor, id: page.id, branch: false, collection: pagesSlug })

        const changes = await payload.find({
          overrideAccess: true,
          collection: branchChangesSlug,
          pagination: false,
          where: { collectionSlug: { equals: uniqueSlug } },
        })

        for (const change of changes.docs) {
          await payload.delete({
            overrideAccess: true,
            id: change.id,
            collection: branchChangesSlug,
          })
        }
      })

      test('should report a conflict before replacing indexes', async () => {
        const adapter = payload.db as MongooseAdapter
        const existing = await payload.create({
          user: editor,
          collection: uniqueSlug,
          data: { slug: 'migration-conflict' },
        })
        const legacy = await adapter.collections[uniqueSlug].collection.insertOne({
          slug: 'migration-conflict',
        })

        await expect(migrateBranching({ payload })).rejects.toThrow()

        const legacyAfterFailure = await adapter.collections[uniqueSlug].collection.findOne({
          _id: legacy.insertedId,
        })

        expect(legacyAfterFailure?._branch).toBeUndefined()

        await adapter.collections[uniqueSlug].collection.deleteOne({ _id: legacy.insertedId })
        await payload.delete({
          user: editor,
          id: existing.id,
          branch: false,
          collection: uniqueSlug,
        })
      })
    })
  },
)
