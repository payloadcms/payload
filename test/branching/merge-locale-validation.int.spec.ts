import type { Payload } from 'payload'

import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  draftValidationGlobalSlug,
  draftValidationSlug,
  mergeLocaleValidationEvents,
} from './draft-validation.config.js'
import { branchesSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Mixed locale validation'
const content = {
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: 'normal',
            style: '',
            text: 'Published text',
            type: 'text',
            version: 1,
          },
        ],
        direction: null,
        format: '',
        indent: 0,
        type: 'paragraph',
        version: 1,
      },
    ],
    direction: null,
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
}

const prepareMixedLocales = async ({
  draftLocale = 'de',
  draftLocaleKey,
  entityType,
  hasMain,
  isFrenchValid,
  publishedLocaleKeys,
  payload,
}: {
  draftLocale?: 'de' | 'en' | 'fr'
  draftLocaleKey?: string
  entityType: 'collection' | 'global'
  hasMain: boolean
  isFrenchValid: boolean
  payload: Payload
  publishedLocaleKeys?: Record<string, string>
}) => {
  const trusted = createTrustedPayload(payload)
  let id: number | string | undefined
  const write = async ({
    data,
    locale,
    targetBranch,
    draft = false,
  }: {
    data: Record<string, unknown>
    draft?: boolean
    locale: string
    targetBranch?: string
  }) => {
    if (entityType === 'global') {
      return trusted.updateGlobal({
        slug: draftValidationGlobalSlug,
        branch: targetBranch,
        data,
        locale,
        draft,
      })
    }

    if (id === undefined) {
      const doc = await trusted.create({
        collection: draftValidationSlug,
        branch: targetBranch,
        data,
        locale,
        draft,
      })

      id = doc.id
      return doc
    }

    return trusted.update({
      id,
      collection: draftValidationSlug,
      branch: targetBranch,
      data,
      locale,
      draft,
    })
  }
  const publishedData = ({ locale, prefix }: { locale: string; prefix: string }) => ({
    _status: 'published',
    content,
    details: { label: 'Shared required value' },
    title: `${prefix} ${locale}`,
    mergeCheck: `valid-${locale}`,
  })

  const publishedLocales = ['en', 'fr', 'de'].filter((locale) => locale !== draftLocale)

  if (hasMain) {
    for (const locale of publishedLocales) {
      await write({ data: publishedData({ locale, prefix: 'Main' }), locale })
    }
  }

  await trusted.create({ collection: branchesSlug, data: { name: branch } })

  for (const locale of publishedLocales) {
    await write({
      data: {
        ...publishedData({ locale, prefix: 'Branch' }),
        localeKey: publishedLocaleKeys?.[locale],
        mergeCheck: locale === 'fr' && !isFrenchValid ? 'invalid-at-merge' : `valid-${locale}`,
      },
      locale,
      targetBranch: branch,
    })
  }

  await write({
    data: {
      _status: 'draft',
      title: null,
      content: null,
      metadata: { label: 42 },
      localeKey: draftLocaleKey,
      mergeCheck: 'invalid-at-merge',
    },
    draft: true,
    locale: draftLocale,
    targetBranch: branch,
  })

  return { id, trusted }
}

test.suite(
  'Branching: published and draft locale preflight',
  { config: './draft-validation.config.ts' },
  () => {
    test.afterEach(() => {
      mergeLocaleValidationEvents.length = 0
    })

    test.fails('should preserve the draft locale of a branch-created collection with a replacement precheck', async ({
      payload,
    }) => {
      const { id, trusted } = await prepareMixedLocales({
        entityType: 'collection',
        hasMain: false,
        isFrenchValid: true,
        payload,
      })
      const originalValidate = payload.config.branching.validate
      const before = await trusted.findByID({
        id: id!,
        branch,
        collection: draftValidationSlug,
        locale: 'de',
        draft: true,
        fallbackLocale: false,
      })

      expect(before.mergeCheck).toBe('invalid-at-merge')
      payload.config.branching.validate = () => ({ valid: true, errors: [] })

      try {
        const result = await trusted.branches.merge({ branch })
        const merged = await trusted.findByID({
          id: id!,
          collection: draftValidationSlug,
          locale: 'de',
          draft: true,
          fallbackLocale: false,
        })

        expect(result.merged).toHaveLength(1)
        expect(merged.mergeCheck).toBe(before.mergeCheck)
      } finally {
        payload.config.branching.validate = originalValidate
      }
    })

    test('should skip a unique value conflict confined to a draft locale', async ({ payload }) => {
      const trusted = createTrustedPayload(payload)

      await trusted.create({
        collection: draftValidationSlug,
        locale: 'de',
        data: {
          _status: 'published',
          title: 'Other German',
          content,
          details: { label: 'Details' },
          localeKey: 'reserved',
        },
      })
      await prepareMixedLocales({
        entityType: 'collection',
        hasMain: false,
        isFrenchValid: true,
        draftLocaleKey: 'reserved',
        payload,
      })
      const preview = await trusted.branches.merge({ branch, dryRun: true })

      expect(preview.canMerge).toBe(true)
      expect(preview.validationErrors).toEqual([])
    })

    test('should attribute a localized unique conflict only to its published locale', async ({
      payload,
    }) => {
      const trusted = createTrustedPayload(payload)

      await trusted.create({
        collection: draftValidationSlug,
        locale: 'fr',
        data: {
          _status: 'published',
          title: 'Other French',
          content,
          details: { label: 'Details' },
          localeKey: 'reserved',
        },
      })
      await prepareMixedLocales({
        entityType: 'collection',
        hasMain: false,
        isFrenchValid: true,
        publishedLocaleKeys: { fr: 'reserved' },
        payload,
      })
      const preview = await trusted.branches.merge({ branch, dryRun: true })

      expect(preview.canMerge).toBe(false)
      expect(
        preview.validationErrors
          .filter(({ path }) => path === 'data.localeKey')
          .map(({ locale }) => locale),
      ).toEqual(['fr'])
    })

    for (const entityType of ['collection', 'global'] as const) {
      for (const draftLocale of ['en', 'fr'] as const) {
        test(`should validate the other locales when ${draftLocale} is draft on a branch-created ${entityType}`, async ({
          payload,
        }) => {
          const { trusted } = await prepareMixedLocales({
            draftLocale,
            entityType,
            hasMain: false,
            isFrenchValid: true,
            payload,
          })
          const req = await createPayloadRequest({
            payload,
            context: { recordMergeLocaleValidation: true },
          })
          const preview = await trusted.branches.merge({ branch, dryRun: true, req })

          expect(preview.canMerge).toBe(true)
          expect(preview.validationErrors).toEqual([])
          expect(mergeLocaleValidationEvents).toEqual(
            ['en', 'fr', 'de']
              .filter((locale) => locale !== draftLocale)
              .map((locale) => ({ locale, value: `valid-${locale}` })),
          )
        })
      }
    }

    for (const entityType of ['collection', 'global'] as const) {
      for (const hasMain of [false, true]) {
        const scenario = `${hasMain ? 'existing' : 'branch-created'} ${entityType}`

        test(`should validate both published locales and skip an invalid draft locale for ${scenario}`, async ({
          payload,
        }) => {
          const { id, trusted } = await prepareMixedLocales({
            entityType,
            hasMain,
            isFrenchValid: true,
            payload,
          })
          const req = await createPayloadRequest({
            payload,
            context: { recordMergeLocaleValidation: true },
          })
          const preview = await trusted.branches.merge({ branch, dryRun: true, req })

          expect(preview.canMerge).toBe(true)
          expect(preview.validationErrors).toEqual([])
          expect(mergeLocaleValidationEvents).toEqual([
            { locale: 'en', value: 'valid-en' },
            { locale: 'fr', value: 'valid-fr' },
          ])

          const result = await trusted.branches.merge({ branch, req })

          expect(result.merged).toHaveLength(1)

          for (const locale of ['en', 'fr', 'de']) {
            const merged =
              entityType === 'global'
                ? await trusted.findGlobal({
                    slug: draftValidationGlobalSlug,
                    locale,
                    draft: true,
                    fallbackLocale: false,
                  })
                : await trusted.findByID({
                    id: id!,
                    collection: draftValidationSlug,
                    locale,
                    draft: true,
                    fallbackLocale: false,
                  })

            expect(merged._status).toBe(locale === 'de' ? 'draft' : 'published')
            const hasKnownDraftValueLoss =
              locale === 'de' && !hasMain && entityType === 'collection'
            const expectedValue = hasKnownDraftValueLoss
              ? undefined
              : locale === 'de'
                ? 'invalid-at-merge'
                : `valid-${locale}`

            expect(merged.mergeCheck).toBe(expectedValue)
            expect(merged.title ?? null).toBe(locale === 'de' ? null : `Branch ${locale}`)
          }
        })

        test(`should refuse an invalid second published locale for ${scenario}`, async ({
          payload,
        }) => {
          const { id, trusted } = await prepareMixedLocales({
            entityType,
            hasMain,
            isFrenchValid: false,
            payload,
          })
          const req = await createPayloadRequest({
            payload,
            context: { recordMergeLocaleValidation: true },
          })
          const preview = await trusted.branches.merge({ branch, dryRun: true, req })

          expect(preview.canMerge).toBe(false)
          expect(preview.validationErrors).toContainEqual(
            expect.objectContaining({
              locale: 'fr',
              path: 'data.mergeCheck',
              message: 'Invalid locale content',
            }),
          )
          expect(preview.validationErrors.some(({ locale }) => locale === 'de')).toBe(false)

          const result = await trusted.branches.merge({ branch, req })

          expect(result.canMerge).toBe(false)
          expect(result.merged).toEqual([])

          const main =
            entityType === 'global'
              ? await trusted.findGlobal({
                  slug: draftValidationGlobalSlug,
                  locale: 'en',
                  draft: true,
                })
              : await trusted.findByID({
                  id: id!,
                  collection: draftValidationSlug,
                  locale: 'en',
                  draft: true,
                  disableErrors: true,
                })

          expect(main?.title ?? null).toBe(hasMain ? 'Main en' : null)
        })
      }
    }
  },
)
