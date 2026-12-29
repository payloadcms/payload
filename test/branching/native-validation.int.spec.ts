/* eslint-disable payload/no-relative-monorepo-imports -- Exercises internal merge planning without adding a public simulation API. */
import type { BranchMergeValidationCandidate, Payload, PayloadRequest } from 'payload'

import { createPayloadRequest, defaultBranchMergeValidation } from 'payload'
import { expect, vi } from 'vitest'

import { MergeValidationSources } from '../../packages/payload/src/branching/mergeValidationSources.js'
import { runMergePreflight } from '../../packages/payload/src/branching/preflight.js'
import { validatePendingMerge } from '../../packages/payload/src/branching/validation.js'
import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import {
  nativeDraftValidationSlug,
  nativeLifecycleEvents,
  nativeValidationGlobalSlug,
  nativeValidationSlug,
} from './native-validation.config.js'
import { branchesSlug } from './shared.js'

const branch = 'Native validation'
const validData = {
  title: 'English',
  link: {
    type: 'custom' as const,
    url: 'https://example.com',
    reference: { relationTo: nativeValidationSlug, value: null },
  },
  items: [{ label: 'Item' }],
  layout: [{ blockType: 'text', label: 'Block' }],
}

const validate = async ({
  candidate,
  payload,
  req,
}: {
  candidate: Partial<BranchMergeValidationCandidate>
  payload: Payload
  req?: PayloadRequest
}) =>
  defaultBranchMergeValidation({
    branch,
    candidates: [
      {
        changeID: 'change',
        collectionSlug: nativeValidationSlug,
        data: validData,
        draft: false,
        entityType: 'collection',
        operation: 'create',
        ...candidate,
      },
    ],
    req: req ?? (await createPayloadRequest({ payload, locale: 'en' })),
    target: 'main',
  })

test.suite('Branching: native merge preflight', { config: './native-validation.config.ts' }, () => {
  test.afterEach(() => {
    nativeLifecycleEvents.length = 0
  })

  test('should validate inactive link alternatives using native conditions', async ({
    payload,
  }) => {
    const result = await validate({ candidate: {}, payload })

    expect(result).toEqual({ errors: [], valid: true })

    const invalid = await validate({
      candidate: { data: { ...validData, link: { type: 'internal', reference: null } } },
      payload,
    })

    expect(invalid.errors).toContainEqual(expect.objectContaining({ path: 'data.link.reference' }))
  })

  test('should accept untranslated rows that a secondary-locale save accepts', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const req = await createPayloadRequest({ payload, user })
    const doc = await payload.create({
      collection: nativeValidationSlug,
      data: validData,
      locale: 'en',
      overrideAccess: true,
    })
    const data = { ...validData, items: null, layout: null }

    await payload.update({
      id: doc.id,
      collection: nativeValidationSlug,
      data,
      locale: 'fr',
      overrideAccess: true,
    })

    const result = await validate({
      candidate: { docID: doc.id, operation: 'update', data, locale: 'fr' },
      payload,
      req,
    })
    const publicResult = await payload.validate({
      id: doc.id,
      collection: nativeValidationSlug,
      data,
      locale: 'fr',
      overrideAccess: true,
    })

    expect(result).toEqual({ errors: [], valid: true })
    expect(publicResult.valid).toBe(false)

    const defaultLocale = await validate({
      candidate: { docID: doc.id, operation: 'update', data, locale: 'en' },
      payload,
      req,
    })

    expect(defaultLocale.valid).toBe(false)
  })

  test('should validate globals without requiring a stored main global', async ({ payload }) => {
    const result = await validate({
      candidate: {
        collectionSlug: undefined,
        globalSlug: nativeValidationGlobalSlug,
        entityType: 'global',
        operation: 'update',
      },
      payload,
    })

    expect(result).toEqual({ errors: [], valid: true })
  })

  test('should require missing fields on a new canonical create', async ({ payload }) => {
    const result = await validate({ candidate: { data: { link: validData.link } }, payload })

    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'data.title' }))
  })

  test('should check current main even when a selected delete would release a unique value', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const main = await payload.create({
      collection: nativeValidationSlug,
      data: { ...validData, uniqueKey: 'reserved' },
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user })
    const result = await defaultBranchMergeValidation({
      branch,
      req,
      target: 'main',
      candidates: [
        {
          changeID: 'delete',
          collectionSlug: nativeValidationSlug,
          docID: main.id,
          draft: false,
          entityType: 'collection',
          operation: 'delete',
        },
        {
          changeID: 'create',
          collectionSlug: nativeValidationSlug,
          data: { ...validData, uniqueKey: 'reserved' },
          draft: false,
          entityType: 'collection',
          operation: 'create',
        },
      ],
    })

    expect(result.errors).toContainEqual(
      expect.objectContaining({ changeID: 'create', path: 'data.uniqueKey' }),
    )
  })

  test('should document independently valid candidates without simulating their combined state', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const req = await createPayloadRequest({ payload, user })
    const result = await defaultBranchMergeValidation({
      branch,
      req,
      target: 'main',
      candidates: ['first', 'second'].map((changeID) => ({
        changeID,
        collectionSlug: nativeValidationSlug,
        data: { ...validData, uniqueKey: 'same-new-value' },
        draft: false,
        entityType: 'collection',
        operation: 'create',
      })),
    })

    expect(result).toEqual({ valid: true, errors: [] })
    expect((await payload.find({ collection: nativeValidationSlug, req })).totalDocs).toBe(0)
  })

  test('should report native custom validation errors with merge identity', async ({ payload }) => {
    const result = await validate({
      candidate: { data: { ...validData, custom: 'invalid' } },
      payload,
    })

    expect(result.errors).toContainEqual(
      expect.objectContaining({
        changeID: 'change',
        collectionSlug: nativeValidationSlug,
        path: 'data.custom',
        message: 'Rejected by native validator',
      }),
    )
  })

  test('should check main uniqueness while excluding the canonical target and source branch', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const req = await createPayloadRequest({ payload, user })
    const main = await payload.create({
      collection: nativeValidationSlug,
      data: { ...validData, uniqueKey: 'reserved' },
      overrideAccess: true,
    })

    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    await payload.create({
      branch,
      collection: nativeValidationSlug,
      data: { ...validData, uniqueKey: 'branch-only' },
      overrideAccess: true,
    })

    const conflict = await validate({
      candidate: { data: { ...validData, uniqueKey: 'reserved' } },
      payload,
      req,
    })
    const self = await validate({
      candidate: {
        docID: main.id,
        operation: 'update',
        data: { ...validData, uniqueKey: 'reserved' },
      },
      payload,
      req,
    })
    const branchOnly = await validate({
      candidate: { data: { ...validData, uniqueKey: 'branch-only' } },
      payload,
      req,
    })

    expect(conflict.errors).toContainEqual(expect.objectContaining({ path: 'data.uniqueKey' }))
    expect(conflict.errors.some(({ path }) => path === 'data._branch')).toBe(false)
    expect(self.valid).toBe(true)
    expect(branchOnly.valid).toBe(true)
  })

  test('should keep hook transformations and request mutations confined to validation copies', async ({
    payload,
  }) => {
    const data = structuredClone(validData)
    const user = await createBranchEditor({ payload })
    const req = await createPayloadRequest({
      payload,
      context: { transformValidationCopy: true },
      user,
    })

    req.operation = 'update'
    const result = await validate({ candidate: { data }, payload, req })

    expect(result.valid).toBe(true)
    expect(data).toEqual(validData)
    expect(req.context.changedByValidation).toBeUndefined()
    expect(req.operation).toBe('update')
    expect((await payload.find({ collection: nativeValidationSlug, req })).totalDocs).toBe(0)
  })

  test('should validate in the candidate locale without evaluating unused request context', async ({
    payload,
  }) => {
    const req = await createPayloadRequest({
      context: {
        recordNativeLifecycle: true,
        get unused() {
          throw new Error('Unused validation context was evaluated')
        },
      },
      locale: 'en',
      payload,
    })

    const result = await validate({ candidate: { locale: 'fr' }, payload, req })

    expect(result.valid).toBe(true)
    expect(nativeLifecycleEvents).toContainEqual(expect.objectContaining({ locale: 'fr' }))
    expect(req.locale).toBe('en')
  })

  test('should reject nested writes using the validation request', async ({ payload }) => {
    const user = await createBranchEditor({ payload })
    const req = await createPayloadRequest({ payload, context: { tryValidationWrite: true }, user })

    await expect(validate({ candidate: {}, payload, req })).rejects.toThrow(/validation/i)
    expect((await payload.find({ collection: nativeValidationSlug, req })).totalDocs).toBe(0)
  })

  test('should retain unvalidated draft-save allowances', async ({ payload }) => {
    const result = await validate({
      candidate: {
        collectionSlug: nativeDraftValidationSlug,
        draft: true,
        data: { title: null, custom: 'invalid', link: { type: 'internal', reference: null } },
      },
      payload,
    })

    expect(result).toEqual({ errors: [], valid: true })
  })

  test('should authorize creates with create access even when validation permission is denied', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })

    await payload.create({ collection: branchesSlug, data: { name: branch }, user })

    const created = await payload.create({
      branch,
      collection: nativeValidationSlug,
      data: validData,
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, user })
    const blocked = await runMergePreflight({
      payload,
      req,
      pending: [
        {
          change: { id: 'create', branch },
          collectionSlug: nativeValidationSlug,
          docID: created.id,
          writes: [{ operation: 'create', draft: false, data: { title: 'Create' } }],
        },
      ] as never,
    })

    expect(blocked).toEqual([])
    expect(req.operation).toBeUndefined()
    expect((await validate({ candidate: {}, payload, req })).valid).toBe(true)
  })

  test('should validate the first change before loading the next change after access checks', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const data = { ...validData, link: { type: 'custom' as const, url: 'https://example.com' } }
    await payload.create({ branch, collection: nativeValidationSlug, data, overrideAccess: true })
    const second = await payload.create({
      branch,
      collection: nativeValidationSlug,
      data,
      overrideAccess: true,
    })
    const findOne = vi.spyOn(payload.db, 'findOne')
    const config = payload.collections[nativeValidationSlug]!.config
    const createAccess = vi.spyOn(config.access, 'create')
    const hooks = config.hooks.beforeValidate
    const readsBeforeValidation: boolean[] = []
    const previousHooks = [...hooks]
    hooks.push(({ operation }) => {
      if (operation === 'validate') {
        const lastAccessCheck = createAccess.mock.invocationCallOrder.at(-1)!
        readsBeforeValidation.push(
          findOne.mock.calls.some(
            ([args], index) =>
              findOne.mock.invocationCallOrder[index]! > lastAccessCheck &&
              args.branch === branch &&
              !Array.isArray(args.where?.id) &&
              args.where?.id?.equals === second.id,
          ),
        )
      }
    })
    try {
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      expect(preview.canMerge).toBe(true)
      expect(createAccess).toHaveBeenCalled()
      expect(readsBeforeValidation[0]).toBe(false)
      expect(readsBeforeValidation).toContain(true)
    } finally {
      hooks.splice(0, hooks.length, ...previousHooks)
      createAccess.mockRestore()
      findOne.mockRestore()
    }
  })

  test('should reuse authorized target sources during prepared-candidate validation', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const main = await payload.create({
      collection: nativeValidationSlug,
      data: validData,
      overrideAccess: true,
    })

    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const shadow = await payload.update({
      id: main.id,
      branch,
      collection: nativeValidationSlug,
      data: { title: 'Branch title' },
      overrideAccess: true,
    })
    const pending = [
      {
        change: { id: 'change', branch },
        collectionSlug: nativeValidationSlug,
        docID: main.id,
        writes: [{ operation: 'update', draft: false, data: shadow }],
      },
    ] as never
    const req = await createPayloadRequest({ payload, user })
    const originalLocale = req.locale
    const validationSources = new MergeValidationSources({ cacheDocuments: true })
    const blocked = await runMergePreflight({ payload, pending, req, validationSources })
    const findOne = vi.spyOn(payload.db, 'findOne')

    try {
      const result = await validatePendingMerge({
        branch,
        overrideAccess: false,
        payload,
        pending,
        pendingGlobals: [],
        req,
        validationSources,
      })

      expect(blocked).toEqual([])
      expect(req.locale).toBe(originalLocale)
      expect(result).toEqual({ valid: true, errors: [] })
      expect(
        findOne.mock.calls.filter(
          ([args]) => args.branch === false && args.collection === nativeValidationSlug,
        ),
      ).toHaveLength(0)
    } finally {
      findOne.mockRestore()
    }
  })

  test('should keep validation write guards active during operation-scoped access callbacks', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })

    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const created = await payload.create({
      branch,
      collection: nativeValidationSlug,
      data: validData,
      overrideAccess: true,
    })
    const req = await createPayloadRequest({ payload, context: { tryAccessWrite: true }, user })

    await expect(
      runMergePreflight({
        payload,
        req,
        pending: [
          {
            change: { id: 'change', branch },
            collectionSlug: nativeValidationSlug,
            docID: created.id,
            writes: [{ operation: 'create', draft: false, data: created }],
          },
        ] as never,
      }),
    ).rejects.toThrow(/validation/i)
    expect(req.operation).toBeUndefined()
  })

  test('should prepare a branch-created document using its stored source and afterRead hooks', async ({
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
      context: { recordNativeLifecycle: true, decorateOriginalTitle: true },
      user,
    })
    const originalValidate = payload.config.branching.validate
    payload.config.branching.validate = (args) =>
      defaultBranchMergeValidation({
        ...args,
        candidates: args.candidates.map((candidate) => ({ ...candidate })),
      })
    try {
      const result = await payload.branches.merge({ branch, dryRun: true, req })
      expect(result.canMerge).toBe(true)
    } finally {
      payload.config.branching.validate = originalValidate
    }
    expect(nativeLifecycleEvents).toEqual([
      expect.objectContaining({
        operation: 'validate',
        requestOperation: 'validate',
        originalTitle: 'Read: English',
      }),
    ])
  })

  test('should authorize the document independently of protected field changes', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const main = await payload.create({
      collection: nativeValidationSlug,
      data: { ...validData, protectedValue: 'original' },
      overrideAccess: true,
    })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    await payload.update({
      id: main.id,
      branch,
      collection: nativeValidationSlug,
      data: { protectedValue: 'changed' },
      overrideAccess: true,
    })

    const req = await createPayloadRequest({ payload, user })
    const pending = (protectedValue: string) => [
      {
        change: { id: 'update', branch },
        collectionSlug: nativeValidationSlug,
        docID: main.id,
        writes: [{ operation: 'update', draft: false, data: { ...main, protectedValue } }],
      },
    ]

    expect(
      await runMergePreflight({ payload, req, pending: pending('changed') as never }),
    ).toHaveLength(0)
    await payload.update({
      id: main.id,
      branch,
      collection: nativeValidationSlug,
      data: { protectedValue: 'original' },
      overrideAccess: true,
    })

    expect(
      await runMergePreflight({ payload, req, pending: pending('original') as never }),
    ).toEqual([])
  })
})
