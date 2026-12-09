import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload, TextField, TypedLocale } from 'payload'

import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { branchesSlug, pagesSlug, slugDraftsSlug, uniqueSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Indexed translations'
// This suite loads its own config with French as the secondary locale.
const frenchLocale = 'fr' as TypedLocale

async function prepareTranslations({
  payload,
  storedSlug,
  customSlug = 'branch',
  metadata = { code: 'present' },
}: {
  customSlug?: string
  metadata?: { code?: null | string }
  payload: Payload
  storedSlug: string
}) {
  const trusted = createTrustedPayload(payload)
  const collection = uniqueSlug
  const main = await trusted.create({
    collection,
    data: { _branch: 'main', localizedSlug: 'main English', site: 'main English' },
  })
  await trusted.update({
    id: main.id,
    collection,
    data: {
      localizedSlug: 'taken',
      site: 'same',
      customSlug: 'main',
      metadata: { code: 'present' },
    },
    locale: frenchLocale,
  })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const owner = await trusted.create({
    branch,
    collection,
    data: { _branch: branch, localizedSlug: 'branch English', site: 'branch English' },
  })
  await trusted.update({
    id: owner.id,
    branch,
    collection,
    data: { localizedSlug: storedSlug, site: 'same', customSlug, metadata },
    locale: frenchLocale,
  })

  return trusted
}

test.suite(
  'Branch merge compound indexes',
  { config: './merge-index-validation.config.ts' },
  () => {
    test.afterEach(() => vi.restoreAllMocks())

    test('should report one error per field when indexes overlap in a stored translation', async ({
      payload,
    }) => {
      const trusted = await prepareTranslations({
        payload,
        storedSlug: 'taken',
        customSlug: 'main',
      })

      const { validationErrors } = await trusted.branches.merge({ branch, dryRun: true })

      expect(validationErrors.map(({ locale, path }) => [locale, path]).sort()).toEqual([
        ['fr', 'data.customSlug'],
        ['fr', 'data.localizedSlug'],
        ['fr', 'data.site'],
      ])
    })

    test('should validate a published translation when a partial draft candidate omits status', async ({
      payload,
    }) => {
      const trusted = createTrustedPayload(payload)
      const collection = pagesSlug
      const main = await trusted.create({
        collection,
        data: { _branch: 'main', title: 'Main', _status: 'published' },
      })
      await trusted.update({
        id: main.id,
        collection,
        locale: frenchLocale,
        data: { title: 'Taken', _status: 'published' },
      })
      await trusted.create({ collection: branchesSlug, data: { name: branch } })
      const page = await trusted.create({
        branch,
        collection,
        data: { _branch: branch, title: 'English', _status: 'published' },
      })
      await trusted.update({
        id: page.id,
        branch,
        collection,
        locale: frenchLocale,
        data: { title: 'French', _status: 'published' },
      })
      await trusted.update({
        id: page.id,
        branch,
        collection,
        draft: true,
        data: { title: 'New English draft', _status: 'draft' },
      })

      const validate = payload.config.branching.validate
      vi.spyOn(payload.config.branching, 'validate').mockImplementation(async (args) => {
        const translation = args.candidates.find(
          ({ draft, locale }) => draft && locale === frenchLocale,
        )!
        expect(translation.data?._status).toBe('published')
        for (const status of ['draft', null]) {
          const explicit = await validate({
            ...args,
            candidates: [{ ...translation, data: { title: 'Taken', _status: status } }],
          })
          expect(explicit.valid).toBe(true)
        }
        return validate({ ...args, candidates: [{ ...translation, data: { title: 'Taken' } }] })
      })

      const { validationErrors } = await trusted.branches.merge({ branch, dryRun: true })

      expect(validationErrors.map(({ locale, path }) => [locale, path])).toEqual([
        ['fr', 'data.title'],
      ])
    })

    test.options(
      'should check the submitted slug using the site code from the latest translated draft',
      { db: 'mongo' },
      async ({ payload }) => {
        const trusted = createTrustedPayload(payload)
        const collection = slugDraftsSlug
        const main = await trusted.create({
          collection,
          data: {
            _branch: 'main',
            title: 'Main',
            slug: 'main English',
            code: 'main',
            _status: 'published',
          },
        })
        await trusted.update({
          id: main.id,
          collection,
          locale: frenchLocale,
          data: { code: 'new', slug: 'taken', _status: 'published' },
        })
        await trusted.create({ collection: branchesSlug, data: { name: branch } })
        const owner = await trusted.create({
          branch,
          collection,
          data: {
            _branch: branch,
            title: 'Branch',
            slug: 'branch English',
            code: 'branch',
            _status: 'published',
          },
        })
        await trusted.update({
          id: owner.id,
          branch,
          collection,
          locale: frenchLocale,
          data: { code: 'old', slug: 'available', _status: 'published' },
        })
        await trusted.update({
          id: owner.id,
          branch,
          collection,
          draft: true,
          locale: frenchLocale,
          data: { code: 'new', _status: 'draft' },
        })
        const validate = payload.config.branching.validate
        vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) => {
          const candidates = args.candidates.filter(({ draft, locale }) => draft && locale === 'fr')
          expect(candidates).toHaveLength(1)
          expect(candidates[0]!.data!.code).toBe('new')
          return validate({
            ...args,
            candidates: candidates.map((candidate) => ({
              ...candidate,
              data: { slug: 'taken', _status: 'draft' },
            })),
          })
        })
        const { validationErrors } = await trusted.branches.merge({ branch, dryRun: true })

        expect(validationErrors.map(({ path }) => path).sort()).toEqual(['data.code', 'data.slug'])

        const siteCode = payload.collections[collection]!.config.fields.find(
          (field): field is TextField => field.type === 'text' && field.name === 'code',
        )!
        const hooks = siteCode.hooks!
        const beforeValidate = hooks.beforeValidate
        try {
          hooks.beforeValidate = [
            ...(beforeValidate ?? []),
            ({ originalDoc, previousValue, siblingData, value }) => {
              expect(siblingData.code).toBeUndefined()
              expect(value).toBe('new')
              expect(previousValue).toBe('old')
              expect(originalDoc.code).toBe('old')
              return previousValue
            },
          ]

          const overridden = await trusted.branches.merge({ branch, dryRun: true })
          expect(overridden.validationErrors).toEqual([])
        } finally {
          hooks.beforeValidate = beforeValidate
        }
      },
    )

    for (const { storedSlug, submittedSlug, valid } of [
      { storedSlug: 'taken', submittedSlug: 'available', valid: true },
      { storedSlug: 'available', submittedSlug: 'taken', valid: false },
    ]) {
      test.options(
        `should validate the submitted ${submittedSlug} key of a partial index using the stored site`,
        { db: 'mongo' },
        async ({ payload }) => {
          const trusted = await prepareTranslations({ payload, storedSlug })
          const validate = payload.config.branching.validate

          vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) =>
            validate({
              ...args,
              candidates: args.candidates
                .filter(({ locale }) => locale === 'fr')
                .map((candidate) => ({ ...candidate, data: { localizedSlug: submittedSlug } })),
            }),
          )

          const { canMerge, validationErrors } = await trusted.branches.merge({
            branch,
            dryRun: true,
          })

          expect(canMerge).toBe(valid)
          expect(validationErrors.map(({ path }) => path).sort()).toEqual(
            valid ? [] : ['data.localizedSlug', 'data.site'],
          )
        },
      )
    }

    for (const editGroup of [false, true]) {
      test.options(
        editGroup
          ? 'should check index membership after an in-place edit to a missing group'
          : 'should preserve a missing group when a copied candidate exposes an empty group',
        { db: 'mongo' },
        async ({ payload }) => {
          const trusted = await prepareTranslations({
            payload,
            storedSlug: 'available',
            customSlug: 'main',
          })
          // Simulate a document stored before the group was added to the collection.
          const model = (payload.db as Pick<MongooseAdapter, 'collections'>).collections[
            uniqueSlug
          ]!
          await model.updateOne({ _branch: branch }, { $unset: { metadata: 1 } })
          const validate = payload.config.branching.validate

          vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) => {
            const candidates = args.candidates.filter(({ locale }) => locale === 'fr')
            const group = candidates[0]!.data!.metadata as { code?: string }

            expect(group).toEqual({})
            if (editGroup) {
              group.code = 'present'
            }
            return validate({
              ...args,
              candidates: candidates.map((candidate) => ({
                ...candidate,
                data: { ...candidate.data },
              })),
            })
          })

          const { validationErrors } = await trusted.branches.merge({ branch, dryRun: true })

          expect(validationErrors.map(({ path }) => path).sort()).toEqual(
            editGroup ? ['data.customSlug', 'data.site'] : [],
          )
        },
      )
    }

    test.options(
      'should include an explicitly null filter field in the submitted partial index',
      { db: 'mongo' },
      async ({ payload }) => {
        const trusted = await prepareTranslations({ payload, storedSlug: 'taken', metadata: {} })
        const validate = payload.config.branching.validate

        vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) =>
          validate({
            ...args,
            candidates: args.candidates
              .filter(({ locale }) => locale === 'fr')
              .map((candidate) => ({ ...candidate, data: { metadata: { code: null } } })),
          }),
        )

        const { validationErrors } = await trusted.branches.merge({ branch, dryRun: true })

        expect(validationErrors.map(({ path }) => path).sort()).toEqual([
          'data.localizedSlug',
          'data.site',
        ])
      },
    )
  },
)
