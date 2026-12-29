import { createPayloadRequest } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import {
  nativeDraftValidationSlug,
  nativeLifecycleEvents,
  nativeValidationGlobalSlug,
  nativeValidationSlug,
} from './native-validation.config.js'
import { branchesSlug } from './shared.js'

const branch = 'Native merge'
const validData = {
  title: 'English',
  link: { type: 'custom' as const, url: 'https://example.com', reference: null },
  items: [{ label: 'Item' }],
  layout: [{ blockType: 'text', label: 'Block' }],
}

test.suite(
  'Branching: native validation execution',
  { config: './native-validation.config.ts' },
  () => {
    test.afterEach(() => {
      nativeLifecycleEvents.length = 0
      vi.restoreAllMocks()
    })

    for (const origin of ['main', branch]) {
      test(`should merge both translations with a custom JSON _status on a document created on ${origin}`, async ({
        payload,
      }) => {
        const user = await createBranchEditor({ payload })
        const options = { collection: nativeValidationSlug, overrideAccess: true } as const
        const status = { stage: 'approved' }

        await payload.create({ collection: branchesSlug, data: { name: branch }, user })
        const doc = await payload.create({
          ...options,
          branch: origin,
          data: { ...validData, _status: status, translatedKey: 'English' },
          locale: 'en',
        })
        await payload.update({
          ...options,
          id: doc.id,
          branch,
          data: { ...validData, translatedKey: 'Français' },
          locale: 'fr',
        })

        const validate = vi.spyOn(payload.config.branching, 'validate')
        const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true })

        expect(preview.canMerge).toBe(true)
        expect(
          validate.mock.calls
            .flatMap(([{ candidates }]) => candidates.map(({ locale }) => locale))
            .sort(),
        ).toEqual(['en', 'fr'])
        validate.mockRestore()

        const result = await payload.branches.merge({ branch, overrideAccess: true })
        expect(result.merged).toHaveLength(1)
        const merged = await payload.findByID({
          ...options,
          id: doc.id,
          branch: 'main',
          locale: 'all',
          fallbackLocale: false,
        })
        expect(merged).toMatchObject({
          _status: status,
          translatedKey: { en: 'English', fr: 'Français' },
        })
      })
    }

    for (const delegated of [false, true]) {
      test(`should pass the merge's overrideAccess to ${delegated ? 'delegated' : 'native'} field validation`, async ({
        payload,
      }) => {
        const user = await createBranchEditor({ payload })
        await payload.create({ collection: branchesSlug, data: { name: branch }, user })
        const doc = await payload.create({
          branch,
          collection: nativeValidationSlug,
          data: { ...validData, custom: 'batch-import' },
          overrideAccess: true,
        })

        if (delegated) {
          const defaultValidate = payload.config.branching.validate
          vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) =>
            defaultValidate(args),
          )
        }

        const preview = await payload.branches.merge({
          branch,
          dryRun: true,
          user,
        })
        expect(preview.validationErrors).toContainEqual(
          expect.objectContaining({
            path: 'data.custom',
            message: 'Batch imports require overrideAccess',
          }),
        )

        const options = { branch, overrideAccess: true }
        const importPreview = await payload.branches.merge({ ...options, dryRun: true })
        expect(importPreview.validationErrors).toEqual([])
        expect(importPreview.canMerge).toBe(true)

        const result = await payload.branches.merge(options)
        expect(result.merged.map(({ docID }) => docID)).toEqual([doc.id])
        const merged = await payload.findByID({
          id: doc.id,
          collection: nativeValidationSlug,
          user,
        })
        expect(merged.custom).toBe('batch-import')
      })

      const scenario = delegated
        ? 'when a replacement delegates validation'
        : 'after the source cache fills'

      test(`should use the original document that passed update access ${scenario}`, async ({
        payload,
      }) => {
        const user = await createBranchEditor({ payload })
        await payload.create({ collection: branchesSlug, data: { name: branch }, user })

        // Each document has two locales. Seventeen documents exceed the 32-source cache.
        const documentCount = delegated ? 1 : 17
        for (let index = 0; index < documentCount; index++) {
          const doc = await payload.create({
            collection: nativeDraftValidationSlug,
            data: { ...validData, _status: 'published', custom: 'eligible' },
            locale: 'en',
            user,
          })
          await payload.update({
            id: doc.id,
            branch,
            collection: nativeDraftValidationSlug,
            data: { _status: 'draft', title: 'Branch draft' },
            draft: true,
            locale: 'en',
            user,
          })
          await payload.update({
            id: doc.id,
            collection: nativeDraftValidationSlug,
            data: { _status: 'draft', custom: 'ineligible' },
            draft: true,
            locale: 'en',
            user,
          })
        }

        const config = payload.collections[nativeDraftValidationSlug]!.config
        const originalUpdateAccess = config.access.update
        const originalBeforeChange = config.hooks.beforeChange
        const originalValidate = payload.config.branching.validate
        const originalValues: unknown[] = []
        config.access.update = () => ({ custom: { equals: 'eligible' } })
        config.hooks.beforeChange = [
          ...originalBeforeChange,
          ({ operation, originalDoc, req }) => {
            if (operation === 'validate' && req.locale === 'en') {
              originalValues.push(originalDoc?.custom)
            }
          },
        ]
        if (delegated) {
          payload.config.branching.validate = (args) =>
            originalValidate({
              ...args,
              candidates: args.candidates.map((candidate) => ({ ...candidate })),
            })
        }

        try {
          const result = await payload.branches.merge({
            branch,
            dryRun: true,
            user,
          })

          expect(result.blocked).toEqual([])
          expect(result.canMerge).toBe(true)
          expect(originalValues).toEqual(Array(documentCount).fill('eligible'))
        } finally {
          config.access.update = originalUpdateAccess
          config.hooks.beforeChange = originalBeforeChange
          payload.config.branching.validate = originalValidate
        }
      })
    }

    test('should let a replacement validator reject a translation of a branch-created collection document', async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })

      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      const doc = await payload.create({
        branch,
        collection: nativeValidationSlug,
        data: validData,
        locale: 'en',
        overrideAccess: true,
      })
      const originalValidate = payload.config.branching.validate
      payload.config.branching.validate = (args) => {
        const errors = args.candidates
          .filter(
            ({ data, locale }) =>
              locale === 'fr' &&
              Array.isArray(data?.items) &&
              data.items[0]?.label === 'Pending review',
          )
          .map(({ changeID, locale }) => ({
            changeID,
            locale,
            message: 'Translation needs review',
          }))

        return errors.length ? { errors, valid: false } : originalValidate(args)
      }

      try {
        const untranslated = await payload.branches.merge({ branch, dryRun: true, user })

        expect(untranslated.canMerge).toBe(true)
        await payload.update({
          id: doc.id,
          branch,
          collection: nativeValidationSlug,
          data: { items: [{ label: 'Pending review' }] },
          locale: 'fr',
          overrideAccess: true,
        })
        const preview = await payload.branches.merge({ branch, dryRun: true, user })

        expect(preview.validationErrors).toEqual([
          expect.objectContaining({ locale: 'fr', message: 'Translation needs review' }),
        ])
        expect(preview.canMerge).toBe(false)
      } finally {
        payload.config.branching.validate = originalValidate
      }
    })

    test('should pass the stored row as the original document when merging a newer draft of a branch-created document', async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })

      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      const doc = await payload.create({
        branch,
        collection: nativeDraftValidationSlug,
        data: { ...validData, _status: 'published', title: 'Published title' },
        locale: 'en',
        user,
      })
      await payload.update({
        id: doc.id,
        branch,
        collection: nativeDraftValidationSlug,
        data: { _status: 'draft', title: 'Newer draft' },
        draft: true,
        locale: 'en',
        user,
      })

      const hooks = payload.collections[nativeDraftValidationSlug]!.config.hooks
      const beforeChange = hooks.beforeChange
      const observedTitles: { operation: string; originalTitle: unknown; title: unknown }[] = []
      hooks.beforeChange = [
        ...beforeChange,
        ({ data, operation, originalDoc, req }) => {
          if (req.locale === 'en') {
            observedTitles.push({ operation, originalTitle: originalDoc?.title, title: data.title })
          }
        },
      ]

      try {
        const result = await payload.branches.merge({ branch, user })

        expect(result.merged).toHaveLength(1)
        expect(observedTitles).toEqual([
          { operation: 'validate', originalTitle: 'Published title', title: 'Newer draft' },
          { operation: 'validate', originalTitle: 'Published title', title: 'Newer draft' },
          { operation: 'create', originalTitle: 'Published title', title: 'Newer draft' },
        ])
      } finally {
        hooks.beforeChange = beforeChange
      }
    })

    test('should preview and merge a link with an unused internal reference', async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })

      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      const doc = await payload.create({
        branch,
        collection: nativeValidationSlug,
        data: validData,
        overrideAccess: true,
      })
      const req = await createPayloadRequest({
        payload,
        context: { recordNativeLifecycle: true, decorateOriginalTitle: true },
        user,
      })
      const preview = await payload.branches.merge({ branch, dryRun: true, req })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)
      nativeLifecycleEvents.length = 0

      // The collection allows operation-scoped preflight but denies ordinary writes.
      const result = await payload.branches.merge({ branch, overrideAccess: true, req })
      const merged = await payload.findByID({
        id: doc.id,
        collection: nativeValidationSlug,
        locale: 'en',
        user,
      })

      expect(result.merged).toHaveLength(1)
      expect(merged.link).toEqual(
        expect.objectContaining({ type: 'custom', url: validData.link.url }),
      )
      expect(nativeLifecycleEvents.map(({ operation }) => operation)).toEqual([
        'validate',
        'validate',
        'create',
      ])
      expect(
        nativeLifecycleEvents
          .filter(({ operation }) => operation === 'validate')
          .every(({ requestOperation }) => requestOperation === 'validate'),
      ).toBe(true)
      expect(nativeLifecycleEvents.map(({ originalTitle }) => originalTitle)).toEqual([
        'Read: English',
        'Read: English',
        'Read: English',
      ])
    })

    test('should preview and merge an existing target with untranslated localized rows', async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })
      const doc = await payload.create({
        collection: nativeDraftValidationSlug,
        data: { ...validData, _status: 'published' },
        locale: 'en',
        user,
      })

      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      await payload.update({
        id: doc.id,
        branch,
        collection: nativeDraftValidationSlug,
        data: { _status: 'published', title: 'Branch title' },
        locale: 'en',
        user,
      })
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      const result = await payload.branches.merge({ branch, user })
      const merged = await payload.findByID({
        id: doc.id,
        collection: nativeDraftValidationSlug,
        locale: 'en',
        user,
      })

      expect(preview.validationErrors).toEqual([])
      expect(result.merged).toHaveLength(1)
      expect(merged.title).toBe('Branch title')
    })

    test('should preview and merge a global with untranslated localized rows', async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })

      await payload.updateGlobal({
        slug: nativeValidationGlobalSlug,
        data: validData,
        locale: 'en',
        user,
      })
      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      await payload.updateGlobal({
        branch,
        slug: nativeValidationGlobalSlug,
        data: { protectedValue: 'Stored on branch', title: 'Branch global' },
        overrideAccess: true,
        locale: 'en',
        user,
      })
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      const result = await payload.branches.merge({ branch, user })
      const merged = await payload.findGlobal({
        slug: nativeValidationGlobalSlug,
        locale: 'en',
        user,
      })

      expect(preview.validationErrors).toEqual([])
      expect(result.merged).toHaveLength(1)
      expect(merged.title).toBe('Branch global')
      expect(merged.protectedValue).toBe('Stored on branch')
    })

    test('should authorize create-only preflight using the create request operation', async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })

      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      await payload.create({
        branch,
        collection: nativeValidationSlug,
        data: validData,
        overrideAccess: true,
      })
      const req = await createPayloadRequest({
        payload,
        user,
        context: { denyUpdate: true, recordNativeLifecycle: true },
      })
      const result = await payload.branches.merge({ branch, dryRun: true, req })

      expect(result.canMerge).toBe(true)
      expect(result.blocked).toEqual([])
      expect(
        nativeLifecycleEvents.map(({ operation, requestOperation }) => [
          operation,
          requestOperation,
        ]),
      ).toEqual([['validate', 'validate']])
    })

    test('should exclude denied changes from native validation hooks', async ({ payload }) => {
      const user = await createBranchEditor({ payload })
      const doc = await payload.create({
        collection: nativeValidationSlug,
        data: validData,
        locale: 'en',
        overrideAccess: true,
      })

      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      await payload.update({
        id: doc.id,
        branch,
        collection: nativeValidationSlug,
        data: { title: 'Branch title' },
        locale: 'en',
        overrideAccess: true,
      })
      const req = await createPayloadRequest({
        payload,
        user,
        context: { denyUpdate: true, recordNativeLifecycle: true },
      })
      const result = await payload.branches.merge({ branch, dryRun: true, req })

      expect(result.canMerge).toBe(false)
      expect(result.blocked).toContainEqual(expect.objectContaining({ reason: 'access' }))
      expect(nativeLifecycleEvents).toEqual([])
    })
  },
)
