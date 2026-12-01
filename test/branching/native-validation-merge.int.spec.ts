import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import {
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
