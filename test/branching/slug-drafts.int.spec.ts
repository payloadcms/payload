import type { MongooseAdapter } from '@payloadcms/db-mongodb'

import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { slugDraftsSlug } from './shared.js'

test.suite('Branching: unique fields in drafts', { config: './config.ts' }, () => {
  for (const branch of ['main', 'Halloween Updates']) {
    test(`should create an empty draft after renaming a draft slug on ${branch}`, async ({
      payload,
    }) => {
      const original = await payload.create({
        branch,
        collection: slugDraftsSlug,
        data: {},
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      await payload.update({
        id: original.id,
        branch,
        collection: slugDraftsSlug,
        data: { slug: 'renamed-draft' },
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      const created = await payload.create({
        branch,
        collection: slugDraftsSlug,
        data: {},
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      expect(created.slug).not.toBe(original.slug)
    })

    test(`should allow multiple documents with an untranslated required slug on ${branch}`, async ({
      payload,
    }) => {
      for (const title of ['First English page', 'Second English page']) {
        const created = await payload.create({
          branch,
          collection: slugDraftsSlug,
          data: { title },
          locale: 'en',
          overrideAccess: true,
        })

        const untranslated = await payload.findByID({
          id: created.id,
          branch,
          collection: slugDraftsSlug,
          fallbackLocale: false,
          locale: 'es',
          overrideAccess: true,
        })

        expect(created.slug).toBeTruthy()
        expect(untranslated.slug ?? null).toBeNull()
      }
    })
  }

  for (const indexPath of ['slug', 'slug.en']) {
    const isCustomIndex = indexPath === 'slug'
    test.options(
      isCustomIndex
        ? 'should preserve a custom whole-slug constraint until the owner removes it'
        : 'should replace the generated localized slug index before autosaving on a branch',
      { db: 'mongo' },
      async ({ payload }) => {
        const doc = await payload.create({
          collection: slugDraftsSlug,
          data: { _status: 'published', slug: 'legacy-published-page', title: 'Published page' },
          locale: 'en',
          overrideAccess: true,
        })
        const adapter = payload.db as MongooseAdapter
        const model = adapter.collections[slugDraftsSlug]!
        const indexName = isCustomIndex ? 'legacy_slug_unique' : `${indexPath}_1`
        const originalMigrationDir = adapter.migrationDir
        const migrationDir = await mkdtemp(
          path.resolve(process.cwd(), 'packages/db-mongodb/.tmp-branching-migration-'),
        )

        const autosave = () =>
          payload.update({
            id: doc.id,
            autosave: true,
            branch: 'Halloween Updates',
            collection: slugDraftsSlug,
            data: { slug: 'legacy-published-page', title: 'Branch edit' },
            draft: true,
            locale: 'en',
            overrideAccess: true,
          })

        try {
          // The new non-unique lookup reuses the pre-branch unique index's name.
          if (!isCustomIndex) {
            await model.collection.dropIndex(indexName)
          }
          await model.collection.createIndex(
            { [indexPath]: 1 },
            { name: indexName, sparse: true, unique: true },
          )

          await expect(autosave()).rejects.toMatchObject({
            data: {
              collection: slugDraftsSlug,
              errors: [{ message: 'Value must be unique', path: 'slug' }],
            },
          })

          adapter.migrationDir = migrationDir

          await adapter.createMigration({
            file: '@payloadcms/db-mongodb/branching',
            migrationName: 'sync_native_slug_indexes',
            payload,
          })
          await adapter.migrate()

          const index = (await model.collection.indexes()).find(({ name }) => name === indexName)
          expect(index).toBeDefined()
          expect(Boolean(index?.unique)).toBe(isCustomIndex)

          if (isCustomIndex) {
            await expect(autosave()).rejects.toMatchObject({
              data: { errors: [{ path: 'slug' }] },
            })
            await model.collection.dropIndex(indexName)
          }

          const updated = await autosave()

          expect(updated).toMatchObject({
            id: doc.id,
            slug: 'legacy-published-page',
            title: 'Branch edit',
          })

          const main = await payload.findByID({
            id: doc.id,
            branch: 'main',
            collection: slugDraftsSlug,
            locale: 'en',
            overrideAccess: true,
          })

          expect(main).toMatchObject({ _status: 'published', title: 'Published page' })
        } finally {
          adapter.migrationDir = originalMigrationDir
          await rm(migrationDir, { force: true, recursive: true })

          const indexes = await model.collection.indexes()

          if (indexes.some(({ name, unique }) => name === indexName && unique)) {
            await model.collection.dropIndex(indexName)
          }
          if (!isCustomIndex) {
            await model.createIndexes()
          }
        }
      },
    )
  }

  for (const locale of ['en', 'es'] as const) {
    test(`should publish a branch edit in ${locale} when the other locale is untranslated`, async ({
      payload,
    }) => {
      const branch = 'Halloween Updates'
      const collection = slugDraftsSlug
      const page = await payload.create({
        branch: 'main',
        collection,
        data: { _status: 'published', title: 'Original page' },
        locale,
        overrideAccess: true,
      })
      const localizedPage = { id: page.id, collection, locale, overrideAccess: true } as const

      await payload.update({
        ...localizedPage,
        branch,
        data: { slug: page.slug, title: 'Revised page' },
        draft: true,
      })
      await payload.update({ ...localizedPage, branch, data: { _status: 'published' } })

      const read = { ...localizedPage, locale: 'all', fallbackLocale: false } as const
      const source = await payload.findByID({ ...read, branch, draft: true })
      const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true })
      expect(preview).toMatchObject({ canMerge: true, validationErrors: [] })

      const result = await payload.branches.merge({ branch, overrideAccess: true })
      expect(result.merged).toHaveLength(1)

      const published = await payload.findByID({
        ...localizedPage,
        branch: 'main',
        fallbackLocale: false,
      })
      expect(published).toMatchObject({
        _status: 'published',
        slug: 'original-page',
        title: 'Revised page',
      })
      const merged = await payload.findByID({ ...read, branch: 'main', draft: true })
      expect(merged.slug).toEqual(source.slug)
      expect(merged.title).toEqual(source.title)
      expect(merged._status).toEqual(source._status)
    })
  }

  for (const origin of ['main', 'Halloween Updates']) {
    test(`should merge sequential localized publishes and drafts for a page created on ${origin}`, async ({
      payload,
    }) => {
      const branch = 'Halloween Updates'
      const collection = slugDraftsSlug
      const options = { collection, overrideAccess: true } as const
      const { id } = await payload.create({
        ...options,
        branch: origin,
        data: { _status: 'published', title: 'Original English' },
        locale: 'en',
      })
      const edit = { ...options, id, branch }

      await payload.update({
        ...edit,
        data: { _status: 'published', slug: 'spanish-live', title: 'Spanish publication' },
        locale: 'es',
      })
      await payload.update({
        ...edit,
        data: { slug: 'spanish-draft', title: '' },
        draft: true,
        locale: 'es',
      })
      await payload.update({
        ...edit,
        data: { _status: 'published', slug: 'english-live', title: 'Revised English' },
        locale: 'en',
      })

      const read = { ...options, id, fallbackLocale: false, locale: 'all' } as const
      const latest = await payload.findByID({ ...read, branch, draft: true })
      expect(latest).toMatchObject({
        _status: { en: 'published', es: 'draft' },
        slug: { en: 'english-live', es: 'spanish-draft' },
        title: { en: 'Revised English', es: '' },
      })

      const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true })
      expect(preview).toMatchObject({ canMerge: true, validationErrors: [] })
      const merged = await payload.branches.merge({ branch, overrideAccess: true })
      expect(merged.merged).toHaveLength(1)

      const main = await payload.findByID({ ...read, branch: 'main', draft: true })
      expect(main._status).toEqual(latest._status)
      expect(main.title).toEqual(latest.title)
      expect(main.slug).toEqual(latest.slug)
    })
  }

  test('should reject a localized slug claimed by a different page on main', async ({
    payload,
  }) => {
    const branch = 'Halloween Updates'
    const options = { collection: slugDraftsSlug, locale: 'es', overrideAccess: true } as const
    const source = await payload.create({
      ...options,
      branch,
      data: { _status: 'published', slug: 'compartido', title: 'Branch page' },
    })
    const other = await payload.create({
      ...options,
      branch: 'main',
      data: { _status: 'published', slug: 'compartido', title: 'Main page' },
    })

    const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true })
    expect(preview).toMatchObject({
      canMerge: false,
      validationErrors: [
        { docID: source.id, locale: 'es', message: 'Value must be unique', path: 'data.slug' },
      ],
    })

    // Projects can supply their own preflight. The database must still enforce the slug on main.
    const validate = vi
      .spyOn(payload.config.branching, 'validate')
      .mockReturnValue({ errors: [], valid: true })
    try {
      await expect(payload.branches.merge({ branch, overrideAccess: true })).rejects.toMatchObject({
        data: {
          errors: expect.arrayContaining([
            expect.objectContaining({
              message: 'Value must be unique',
              path: 'slug',
            }),
          ]),
        },
      })
    } finally {
      validate.mockRestore()
    }
    const retained = await payload.findByID({ ...options, id: source.id, branch, draft: true })
    expect(retained).toMatchObject({
      _status: 'published',
      slug: 'compartido',
      title: 'Branch page',
    })
    const main = await payload.findByID({ ...options, id: other.id, branch: 'main' })
    expect(main).toMatchObject({ slug: 'compartido', title: 'Main page' })

    await payload.update({
      ...options,
      id: other.id,
      branch: 'main',
      data: { _status: 'published', slug: 'otra-pagina' },
    })
    const retry = await payload.branches.merge({ branch, overrideAccess: true })
    expect(retry.merged).toHaveLength(1)
    const promoted = await payload.findByID({ ...options, id: source.id, branch: 'main' })
    expect(promoted).toMatchObject({
      _status: 'published',
      slug: 'compartido',
      title: 'Branch page',
    })
  })

  test('should autosave a published main page on a branch without conflicting with its slug', async ({
    payload,
  }) => {
    const doc = await payload.create({
      branch: 'main',
      collection: slugDraftsSlug,
      data: { _status: 'published', slug: 'published-page', title: 'Published page' },
      locale: 'en',
      overrideAccess: true,
    })

    for (const title of ['First branch edit', 'Second branch edit']) {
      const updated = await payload.update({
        id: doc.id,
        autosave: true,
        branch: 'Halloween Updates',
        collection: slugDraftsSlug,
        data: { _status: 'draft', slug: 'published-page', title },
        draft: true,
        locale: 'en',
        overrideAccess: true,
      })

      expect(updated).toMatchObject({ id: doc.id, slug: 'published-page', title })
    }

    const main = await payload.findByID({
      id: doc.id,
      branch: 'main',
      collection: slugDraftsSlug,
      draft: false,
      locale: 'en',
      overrideAccess: true,
    })

    expect(main).toMatchObject({
      _status: 'published',
      slug: 'published-page',
      title: 'Published page',
    })
  })

  for (const field of ['slug', 'code'] as const) {
    test(`should reject another document with the same unique ${field} on a branch`, async ({
      payload,
    }) => {
      await payload.create({
        branch: 'Halloween Updates',
        collection: slugDraftsSlug,
        data: { [field]: 'taken', title: 'First document' },
        overrideAccess: true,
      })

      await expect(
        payload.create({
          branch: 'Halloween Updates',
          collection: slugDraftsSlug,
          data: { [field]: 'taken', title: 'Second document' },
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({
        data: { errors: expect.arrayContaining([expect.objectContaining({ path: field })]) },
      })
    })
  }

  test('should validate both locales of a branch-only draft with a native slug', async ({
    payload,
  }) => {
    const doc = await payload.create({
      branch: 'Halloween Updates',
      collection: slugDraftsSlug,
      data: { slug: 'branch-only-slug', title: 'English title' },
      draft: true,
      locale: 'en',
      overrideAccess: true,
    })

    await payload.update({
      id: doc.id,
      branch: 'Halloween Updates',
      collection: slugDraftsSlug,
      data: { title: 'Spanish title' },
      draft: true,
      locale: 'es',
      overrideAccess: true,
    })

    const result = await payload.validate({
      id: doc.id,
      collection: slugDraftsSlug,
      data: { _status: 'published', slug: 'branch-only-slug' },
      draft: true,
      locale: ['en', 'es'],
      overrideAccess: true,
      req: { branch: 'Halloween Updates' },
    })

    expect(result).toMatchObject({ errors: [], valid: true })
  })

  test('should publish an existing main document without conflicting with its own slug', async ({
    payload,
  }) => {
    const doc = await payload.create({
      branch: 'main',
      collection: slugDraftsSlug,
      data: { _status: 'published', code: 'main-code', slug: 'main-slug', title: 'Original title' },
      overrideAccess: true,
    })

    const updated = await payload.update({
      id: doc.id,
      branch: 'main',
      collection: slugDraftsSlug,
      data: { _status: 'published', code: 'main-code', slug: 'main-slug', title: 'Updated title' },
      overrideAccess: true,
    })

    expect(updated).toMatchObject({ code: 'main-code', slug: 'main-slug', title: 'Updated title' })
  })

  test('should save a new main draft version without conflicting with its own unique fields', async ({
    payload,
  }) => {
    const doc = await payload.create({
      branch: 'main',
      collection: slugDraftsSlug,
      data: { code: 'main-code', slug: 'main-slug', title: 'Original title' },
      overrideAccess: true,
    })

    const updated = await payload.update({
      id: doc.id,
      branch: 'main',
      collection: slugDraftsSlug,
      data: { title: 'Updated title' },
      autosave: true,
      draft: true,
      overrideAccess: true,
    })

    expect(updated).toMatchObject({ code: 'main-code', slug: 'main-slug', title: 'Updated title' })
  })

  test('should fork a versioned document with a native slug onto a branch', async ({ payload }) => {
    const doc = await payload.create({
      collection: slugDraftsSlug,
      data: { slug: 'shared-slug', title: 'Original title' },
      overrideAccess: true,
    })

    const updated = await payload.update({
      id: doc.id,
      branch: 'Halloween Updates',
      collection: slugDraftsSlug,
      data: { title: 'Branch title' },
      draft: true,
      overrideAccess: true,
    })

    expect(updated).toMatchObject({ id: doc.id, slug: 'shared-slug', title: 'Branch title' })
  })
})
