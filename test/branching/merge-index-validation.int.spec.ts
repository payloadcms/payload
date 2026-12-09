import type { Payload } from 'payload'

import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { branchesSlug, uniqueSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Indexed translations'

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
  const main = await trusted.create({ collection, data: { localizedSlug: 'main English' } })
  await trusted.update({
    id: main.id,
    collection,
    data: {
      localizedSlug: 'taken',
      site: 'same',
      customSlug: 'main',
      metadata: { code: 'present' },
    },
    locale: 'fr',
  })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const owner = await trusted.create({
    branch,
    collection,
    data: { localizedSlug: 'branch English' },
  })
  await trusted.update({
    id: owner.id,
    branch,
    collection,
    data: { localizedSlug: storedSlug, site: 'same', customSlug, metadata },
    locale: 'fr',
  })

  return trusted
}

test.suite(
  'Branch merge compound indexes',
  { config: './merge-index-validation.config.ts' },
  () => {
    test.afterEach(() => vi.restoreAllMocks())

    test('should report one error per field when two indexes conflict in a stored translation', async ({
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
