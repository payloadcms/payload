import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import type { Payload, TypedLocale } from 'payload'

import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import type { FrenchIndexSubmission } from './merge-index-validation.config.js'

import { test } from '../__helpers/int/vitest.js'
import { branchesSlug, pagesSlug, slugDraftsSlug, uniqueSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Indexed translations'
// This suite loads its own config with French as the secondary locale.
const frenchLocale = 'fr' as TypedLocale

async function previewFrenchTranslation({
  payload,
  submission,
  keepPublishedSiteCode = false,
}: {
  keepPublishedSiteCode?: boolean
  payload: Payload
  submission: FrenchIndexSubmission
}) {
  const req = await createPayloadRequest({
    payload,
    context: { frenchIndexSubmission: submission, keepPublishedSiteCode },
  })

  return payload.branches.merge({ branch, dryRun: true, overrideAccess: true, req })
}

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
  await trusted.create({
    collection,
    data: {
      _branch: 'main',
      localizedSlug: 'taken',
      site: 'same',
      customSlug: 'main',
      metadata: { code: 'present' },
    },
    locale: frenchLocale,
  })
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
}

test.suite(
  'Branch merge compound indexes',
  { config: './merge-index-validation.config.ts' },
  () => {
    test.beforeEach(async ({ payload }) => {
      await payload.create({
        collection: branchesSlug,
        data: { name: branch },
        overrideAccess: true,
      })
    })

    test('should report one error per field when indexes overlap in a stored translation', async ({
      payload,
    }) => {
      await prepareTranslations({
        payload,
        storedSlug: 'taken',
        customSlug: 'main',
      })

      const { validationErrors } = await payload.branches.merge({
        branch,
        dryRun: true,
        overrideAccess: true,
      })

      expect(validationErrors.map(({ locale, path }) => [locale, path]).sort()).toEqual([
        ['fr', 'data.customSlug'],
        ['fr', 'data.localizedSlug'],
        ['fr', 'data.site'],
      ])
    })

    for (const { name, data, expectedErrors } of [
      { name: 'omitted', data: { title: 'Taken' }, expectedErrors: [['fr', 'data.title']] },
      { name: 'draft', data: { title: 'Taken', _status: 'draft' }, expectedErrors: [] },
      { name: 'null', data: { title: 'Taken', _status: null }, expectedErrors: [] },
    ] as const) {
      test(`should validate a published translation with ${name} status in a partial draft`, async ({
        payload,
      }) => {
        const trusted = createTrustedPayload(payload)
        const collection = pagesSlug
        await trusted.create({
          collection,
          locale: frenchLocale,
          data: { _branch: 'main', title: 'Taken', _status: 'published' },
        })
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

        const { canMerge, validationErrors } = await previewFrenchTranslation({
          payload,
          submission: { data },
        })

        expect(canMerge).toBe(expectedErrors.length === 0)
        expect(validationErrors.map(({ locale, path }) => [locale, path])).toEqual(expectedErrors)
      })
    }

    for (const { mainCode, keepPublishedSiteCode, shouldConflict } of [
      { mainCode: 'new', keepPublishedSiteCode: false, shouldConflict: true },
      { mainCode: 'new', keepPublishedSiteCode: true, shouldConflict: false },
      { mainCode: 'old', keepPublishedSiteCode: true, shouldConflict: true },
    ]) {
      const codeSource = keepPublishedSiteCode
        ? 'published code from the field hook'
        : 'latest draft code'
      test.options(
        `should ${shouldConflict ? 'reject' : 'allow'} the submitted slug using the ${codeSource} when main has code "${mainCode}"`,
        { db: 'mongo' },
        async ({ payload }) => {
          const trusted = createTrustedPayload(payload)
          const collection = slugDraftsSlug
          await trusted.create({
            collection,
            locale: frenchLocale,
            data: {
              _branch: 'main',
              title: 'Main',
              slug: 'taken',
              code: mainCode,
              _status: 'published',
            },
          })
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
          const { canMerge, validationErrors } = await previewFrenchTranslation({
            payload,
            keepPublishedSiteCode,
            submission: { data: { slug: 'taken', _status: 'draft' } },
          })

          expect(canMerge).toBe(!shouldConflict)
          expect(validationErrors.map(({ path }) => path).sort()).toEqual(
            shouldConflict ? ['data.code', 'data.slug'] : [],
          )
        },
      )
    }

    for (const { storedSlug, submittedSlug, valid } of [
      { storedSlug: 'taken', submittedSlug: 'available', valid: true },
      { storedSlug: 'available', submittedSlug: 'taken', valid: false },
    ]) {
      test.options(
        `should validate the submitted ${submittedSlug} key of a partial index using the stored site`,
        { db: 'mongo' },
        async ({ payload }) => {
          await prepareTranslations({ payload, storedSlug })

          const { canMerge, validationErrors } = await previewFrenchTranslation({
            payload,
            submission: { data: { localizedSlug: submittedSlug } },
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
          await prepareTranslations({
            payload,
            storedSlug: 'available',
            customSlug: 'main',
          })
          // Simulate a document stored before the group was added to the collection.
          const model = (payload.db as Pick<MongooseAdapter, 'collections'>).collections[
            uniqueSlug
          ]!
          const { modifiedCount } = await model.updateOne(
            { _branch: branch },
            { $unset: { metadata: 1 } },
          )
          expect(modifiedCount).toBe(1)

          const { canMerge, validationErrors } = await previewFrenchTranslation({
            payload,
            submission: { copyStoredData: true, metadataCode: editGroup ? 'present' : undefined },
          })

          expect(canMerge).toBe(!editGroup)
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
        await prepareTranslations({ payload, storedSlug: 'taken', metadata: {} })

        const { canMerge, validationErrors } = await previewFrenchTranslation({
          payload,
          submission: { data: { metadata: { code: null } } },
        })

        expect(canMerge).toBe(false)
        expect(validationErrors.map(({ path }) => path).sort()).toEqual([
          'data.localizedSlug',
          'data.site',
        ])
      },
    )
  },
)
