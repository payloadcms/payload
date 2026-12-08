import { createPayloadRequest } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
  nativeDraftValidationSlug,
  nativeLifecycleEvents,
  nativeValidationGlobalSlug,
  nativeValidationSlug,
} from './native-validation.config.js'
import { branchesSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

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

    for (const delegated of [false, true]) {
      test(`should pass the merge's overrideAccess to ${delegated ? 'delegated' : 'native'} field validation`, async ({
        payload,
      }) => {
        const trusted = createTrustedPayload(payload)
        const user = await trusted.create({
          collection: 'users',
          data: { email: 'import@example.com', password: 'test' },
        })
        await trusted.create({ collection: branchesSlug, data: { name: branch } })
        const doc = await trusted.create({
          branch,
          collection: nativeValidationSlug,
          data: { ...validData, custom: 'batch-import' },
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
          user: { ...user, collection: 'users' },
        })
        expect(preview.validationErrors).toContainEqual(
          expect.objectContaining({
            path: 'data.custom',
            message: 'Batch imports require overrideAccess',
          }),
        )

        const options = { branch, overrideAccess: true }
        const trustedPreview = await payload.branches.merge({ ...options, dryRun: true })
        expect(trustedPreview.validationErrors).toEqual([])
        expect(trustedPreview.canMerge).toBe(true)

        const result = await payload.branches.merge(options)
        expect(result.merged.map(({ docID }) => docID)).toEqual([doc.id])
        const merged = await trusted.findByID({ id: doc.id, collection: nativeValidationSlug })
        expect(merged.custom).toBe('batch-import')
      })

      const scenario = delegated
        ? 'when a replacement delegates validation'
        : 'after the source cache fills'

      test(`should use the original document that passed update access ${scenario}`, async ({
        payload: instance,
      }) => {
        const payload = createTrustedPayload(instance)
        const user = await payload.create({
          collection: 'users',
          data: { email: 'merge-access@example.com', password: 'test' },
        })
        await payload.create({ collection: branchesSlug, data: { name: branch } })

        // Each document has two locales. Seventeen documents exceed the 32-source cache.
        const documentCount = delegated ? 1 : 17
        for (let index = 0; index < documentCount; index++) {
          const doc = await payload.create({
            collection: nativeDraftValidationSlug,
            data: { ...validData, _status: 'published', custom: 'eligible' },
            locale: 'en',
          })
          await payload.update({
            id: doc.id,
            branch,
            collection: nativeDraftValidationSlug,
            data: { _status: 'draft', title: 'Branch draft' },
            draft: true,
            locale: 'en',
          })
          await payload.update({
            id: doc.id,
            collection: nativeDraftValidationSlug,
            data: { _status: 'draft', custom: 'ineligible' },
            draft: true,
            locale: 'en',
          })
        }

        const config = instance.collections[nativeDraftValidationSlug]!.config
        const originalUpdateAccess = config.access.update
        const originalBeforeChange = config.hooks.beforeChange
        const originalValidate = instance.config.branching.validate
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
          instance.config.branching.validate = (args) =>
            originalValidate({
              ...args,
              candidates: args.candidates.map((candidate) => ({ ...candidate })),
            })
        }

        try {
          const result = await instance.branches.merge({
            branch,
            dryRun: true,
            user: { ...user, collection: 'users' },
          })

          expect(result.blocked).toEqual([])
          expect(result.canMerge).toBe(true)
          expect(originalValues).toEqual(Array(documentCount).fill('eligible'))
        } finally {
          config.access.update = originalUpdateAccess
          config.hooks.beforeChange = originalBeforeChange
          instance.config.branching.validate = originalValidate
        }
      })
    }

    test('should let a replacement validator reject a translation of a branch-created collection document', async ({
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)

      await payload.create({ collection: branchesSlug, data: { name: branch } })
      const doc = await payload.create({
        branch,
        collection: nativeValidationSlug,
        data: validData,
        locale: 'en',
      })
      const originalValidate = instance.config.branching.validate
      instance.config.branching.validate = (args) => {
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
        const untranslated = await payload.branches.merge({ branch, dryRun: true })

        expect(untranslated.canMerge).toBe(true)
        await payload.update({
          id: doc.id,
          branch,
          collection: nativeValidationSlug,
          data: { items: [{ label: 'Pending review' }] },
          locale: 'fr',
        })
        const preview = await payload.branches.merge({ branch, dryRun: true })

        expect(preview.validationErrors).toEqual([
          expect.objectContaining({ locale: 'fr', message: 'Translation needs review' }),
        ])
        expect(preview.canMerge).toBe(false)
      } finally {
        instance.config.branching.validate = originalValidate
      }
    })

    test('should pass the stored row as the original document when merging a newer draft of a branch-created document', async ({
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)

      await payload.create({ collection: branchesSlug, data: { name: branch } })
      const doc = await payload.create({
        branch,
        collection: nativeDraftValidationSlug,
        data: { ...validData, _status: 'published', title: 'Published title' },
        locale: 'en',
      })
      await payload.update({
        id: doc.id,
        branch,
        collection: nativeDraftValidationSlug,
        data: { _status: 'draft', title: 'Newer draft' },
        draft: true,
        locale: 'en',
      })

      const hooks = instance.collections[nativeDraftValidationSlug]!.config.hooks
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
        const result = await payload.branches.merge({ branch })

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
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)

      await payload.create({ collection: branchesSlug, data: { name: branch } })
      const doc = await payload.create({
        branch,
        collection: nativeValidationSlug,
        data: validData,
      })
      const req = await createPayloadRequest({
        payload: instance,
        context: { recordNativeLifecycle: true, decorateOriginalTitle: true },
      })
      const preview = await payload.branches.merge({ branch, dryRun: true, req })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)
      nativeLifecycleEvents.length = 0

      const result = await payload.branches.merge({ branch, req })
      const merged = await payload.findByID({
        id: doc.id,
        collection: nativeValidationSlug,
        locale: 'en',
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
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)
      const doc = await payload.create({
        collection: nativeValidationSlug,
        data: validData,
        locale: 'en',
      })

      await payload.create({ collection: branchesSlug, data: { name: branch } })
      await payload.update({
        id: doc.id,
        branch,
        collection: nativeValidationSlug,
        data: { title: 'Branch title' },
        locale: 'en',
      })
      const preview = await payload.branches.merge({ branch, dryRun: true })
      const result = await payload.branches.merge({ branch })
      const merged = await payload.findByID({
        id: doc.id,
        collection: nativeValidationSlug,
        locale: 'en',
      })

      expect(preview.validationErrors).toEqual([])
      expect(result.merged).toHaveLength(1)
      expect(merged.title).toBe('Branch title')
    })

    test('should preview and merge a global with untranslated localized rows', async ({
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)

      await payload.updateGlobal({
        slug: nativeValidationGlobalSlug,
        data: validData,
        locale: 'en',
      })
      await payload.create({ collection: branchesSlug, data: { name: branch } })
      await payload.updateGlobal({
        branch,
        slug: nativeValidationGlobalSlug,
        data: { title: 'Branch global' },
        locale: 'en',
      })
      const preview = await payload.branches.merge({ branch, dryRun: true })
      const result = await payload.branches.merge({ branch })
      const merged = await payload.findGlobal({ slug: nativeValidationGlobalSlug, locale: 'en' })

      expect(preview.validationErrors).toEqual([])
      expect(result.merged).toHaveLength(1)
      expect(merged.title).toBe('Branch global')
    })

    test('should authorize create-only preflight using the create request operation', async ({
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)
      const user = await payload.create({
        collection: 'users',
        data: { email: 'create-only@example.com', password: 'test' },
      })

      await payload.create({ collection: branchesSlug, data: { name: branch } })
      await payload.create({
        branch,
        collection: nativeValidationSlug,
        data: validData,
      })
      const req = await createPayloadRequest({
        payload: instance,
        user: { ...user, collection: 'users' },
        context: { denyUpdate: true, recordNativeLifecycle: true },
      })
      const result = await instance.branches.merge({ branch, dryRun: true, req })

      expect(result.canMerge).toBe(true)
      expect(result.blocked).toEqual([])
      expect(
        nativeLifecycleEvents.map(({ operation, requestOperation }) => [
          operation,
          requestOperation,
        ]),
      ).toEqual([['validate', 'validate']])
    })

    test('should exclude denied changes from native validation hooks', async ({
      payload: instance,
    }) => {
      const payload = createTrustedPayload(instance)
      const doc = await payload.create({
        collection: nativeValidationSlug,
        data: validData,
        locale: 'en',
      })

      await payload.create({ collection: branchesSlug, data: { name: branch } })
      await payload.update({
        id: doc.id,
        branch,
        collection: nativeValidationSlug,
        data: { title: 'Branch title' },
        locale: 'en',
      })
      const user = await payload.create({
        collection: 'users',
        data: { email: 'native-merge@example.com', password: 'test' },
      })
      const req = await createPayloadRequest({
        payload: instance,
        user: { ...user, collection: 'users' },
        context: { denyUpdate: true, recordNativeLifecycle: true },
      })
      const result = await instance.branches.merge({ branch, dryRun: true, req })

      expect(result.canMerge).toBe(false)
      expect(result.blocked).toContainEqual(expect.objectContaining({ reason: 'access' }))
      expect(nativeLifecycleEvents).toEqual([])
    })
  },
)
