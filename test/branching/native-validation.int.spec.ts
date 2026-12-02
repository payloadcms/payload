/* eslint-disable payload/no-relative-monorepo-imports -- Exercises internal merge planning without adding a public simulation API. */
import type { BranchMergeValidationCandidate, Payload, PayloadRequest } from 'payload'

import { createPayloadRequest, defaultBranchMergeValidation } from 'payload'
import { expect, vi } from 'vitest'

import type { MergeValidationSources } from '../../packages/payload/src/branching/mergeValidationSources.js'

import { resolveEffectiveOperations } from '../../packages/payload/src/branching/effectiveOperations.js'
import { runMergePreflight } from '../../packages/payload/src/branching/preflight.js'
import { prepareBranchMergeValidationCandidates } from '../../packages/payload/src/branching/validation.js'
import { test } from '../__helpers/int/vitest.js'
import {
  nativeDraftValidationSlug,
  nativeLifecycleEvents,
  nativeValidationGlobalSlug,
  nativeValidationSlug,
} from './native-validation.config.js'
import { branchChangesSlug, branchesSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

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
    const trusted = createTrustedPayload(payload)
    const doc = await trusted.create({
      collection: nativeValidationSlug,
      data: validData,
      locale: 'en',
    })
    const data = { ...validData, items: null, layout: null }

    await trusted.update({ id: doc.id, collection: nativeValidationSlug, data, locale: 'fr' })

    const result = await validate({
      candidate: { docID: doc.id, operation: 'update', data, locale: 'fr' },
      payload,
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
    const trusted = createTrustedPayload(payload)
    const main = await trusted.create({
      collection: nativeValidationSlug,
      data: { ...validData, uniqueKey: 'reserved' },
    })
    const req = await createPayloadRequest({ payload })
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
    const req = await createPayloadRequest({ payload })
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
    expect(
      (await payload.find({ collection: nativeValidationSlug, overrideAccess: true })).totalDocs,
    ).toBe(0)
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
    const trusted = createTrustedPayload(payload)
    const main = await trusted.create({
      collection: nativeValidationSlug,
      data: { ...validData, uniqueKey: 'reserved' },
    })

    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    await trusted.create({
      branch,
      collection: nativeValidationSlug,
      data: { ...validData, uniqueKey: 'branch-only' },
    })

    const conflict = await validate({
      candidate: { data: { ...validData, uniqueKey: 'reserved' } },
      payload,
    })
    const self = await validate({
      candidate: {
        docID: main.id,
        operation: 'update',
        data: { ...validData, uniqueKey: 'reserved' },
      },
      payload,
    })
    const branchOnly = await validate({
      candidate: { data: { ...validData, uniqueKey: 'branch-only' } },
      payload,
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
    const req = await createPayloadRequest({ payload, context: { transformValidationCopy: true } })

    req.operation = 'update'
    const result = await validate({ candidate: { data }, payload, req })

    expect(result.valid).toBe(true)
    expect(data).toEqual(validData)
    expect(req.context.changedByValidation).toBeUndefined()
    expect(req.operation).toBe('update')
    expect(
      (await payload.find({ collection: nativeValidationSlug, overrideAccess: true })).totalDocs,
    ).toBe(0)
  })

  test('should reject nested writes using the validation request', async ({ payload }) => {
    const req = await createPayloadRequest({ payload, context: { tryValidationWrite: true } })

    await expect(validate({ candidate: {}, payload, req })).rejects.toThrow(/validation/i)
    expect(
      (await payload.find({ collection: nativeValidationSlug, overrideAccess: true })).totalDocs,
    ).toBe(0)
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
    const trusted = createTrustedPayload(payload)

    await trusted.create({ collection: branchesSlug, data: { name: branch } })

    const created = await trusted.create({
      branch,
      collection: nativeValidationSlug,
      data: validData,
    })
    const req = await createPayloadRequest({ payload })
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

  test('should reuse authorized target sources during prepared-candidate validation', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const main = await trusted.create({ collection: nativeValidationSlug, data: validData })

    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const shadow = await trusted.update({
      id: main.id,
      branch,
      collection: nativeValidationSlug,
      data: { title: 'Branch title' },
    })
    const pending = [
      {
        change: { id: 'change', branch },
        collectionSlug: nativeValidationSlug,
        docID: main.id,
        writes: [{ operation: 'update', draft: false, data: shadow }],
      },
    ] as never
    const req = await createPayloadRequest({ payload })
    const originalLocale = req.locale
    const validationSources: MergeValidationSources = new Map()
    const blocked = await runMergePreflight({ payload, pending, req, validationSources })
    const candidates = await prepareBranchMergeValidationCandidates({
      payload,
      pending,
      pendingGlobals: [],
      req,
      validationSources,
    })
    const findOne = vi.spyOn(payload.db, 'findOne')

    try {
      const result = await defaultBranchMergeValidation({ branch, candidates, req, target: 'main' })

      expect(blocked).toEqual([])
      expect(req.locale).toBe(originalLocale)
      expect(result).toEqual({ valid: true, errors: [] })
      expect(findOne).not.toHaveBeenCalled()
      expect(candidates[0]).not.toHaveProperty('sourceData')
    } finally {
      findOne.mockRestore()
    }
  })

  test('should keep validation write guards active during operation-scoped access callbacks', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)

    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const created = await trusted.create({
      branch,
      collection: nativeValidationSlug,
      data: validData,
    })
    const req = await createPayloadRequest({ payload, context: { tryAccessWrite: true } })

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
    const trusted = createTrustedPayload(payload)

    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    await trusted.create({ branch, collection: nativeValidationSlug, data: validData })
    const req = await createPayloadRequest({
      payload,
      context: { recordNativeLifecycle: true, decorateOriginalTitle: true },
    })
    const changes = await trusted.find({
      collection: branchChangesSlug,
      pagination: false,
      where: { branch: { equals: branch } },
    })
    const pending = await resolveEffectiveOperations({
      branch,
      changes: changes.docs,
      payload,
      req,
    })
    const candidates = await prepareBranchMergeValidationCandidates({
      payload,
      pending,
      pendingGlobals: [],
      req,
    })
    const result = await defaultBranchMergeValidation({ branch, candidates, req, target: 'main' })

    expect(result.valid).toBe(true)
    expect(nativeLifecycleEvents).toEqual([
      expect.objectContaining({
        operation: 'validate',
        requestOperation: 'validate',
        originalTitle: 'Read: English',
      }),
    ])
  })

  test('should reject changed protected fields but permit unchanged values', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const main = await trusted.create({
      collection: nativeValidationSlug,
      data: { ...validData, protectedValue: 'original' },
    })
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    await trusted.update({
      id: main.id,
      branch,
      collection: nativeValidationSlug,
      data: { protectedValue: 'changed' },
    })

    const req = await createPayloadRequest({ payload })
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
    ).toHaveLength(1)
    await trusted.update({
      id: main.id,
      branch,
      collection: nativeValidationSlug,
      data: { protectedValue: 'original' },
    })

    expect(
      await runMergePreflight({ payload, req, pending: pending('original') as never }),
    ).toEqual([])
  })
})
