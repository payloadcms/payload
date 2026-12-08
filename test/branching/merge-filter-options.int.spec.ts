import type { GroupField, Payload, RelationshipField } from 'payload'

import { createPayloadRequest } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './native-validation.config.js'
import { branchChangesSlug, branchesSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Filtered relationship merge'
const validData = {
  title: 'English',
  link: { type: 'custom' as const, url: 'https://example.com', reference: null },
  items: [{ label: 'Item' }],
  layout: [{ blockType: 'text', label: 'Block' }],
}

const prepareRelatedDocuments = async ({
  payload,
  targetOnMain = false,
}: {
  payload: Payload
  targetOnMain?: boolean
}) => {
  const trusted = createTrustedPayload(payload)

  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const target = await trusted.create({
    collection: nativeValidationSlug,
    branch: targetOnMain ? false : branch,
    data: validData,
  })
  const dependent = await trusted.create({
    collection: nativeValidationSlug,
    branch,
    data: {
      ...validData,
      title: 'Dependent',
      link: { type: 'internal', reference: { relationTo: nativeValidationSlug, value: target.id } },
    },
  })
  const user = await trusted.create({
    collection: 'users',
    data: { email: 'relationship-merge@example.com', password: 'test' },
  })
  const req = await createPayloadRequest({ payload, user: { ...user, collection: 'users' } })

  return { dependent, req, target, trusted }
}

test.suite('Branch merge relationship filters', { config: './native-validation.config.ts' }, () => {
  let reference: RelationshipField
  let previousFilter: RelationshipField['filterOptions']

  test.beforeEach(({ payload }) => {
    const collection = payload.collections[nativeValidationSlug]!.config
    const link = collection.fields.find(
      (field) => 'name' in field && field.name === 'link',
    ) as GroupField

    reference = link.fields.find(
      (field) => 'name' in field && field.name === 'reference',
    ) as RelationshipField
    previousFilter = reference.filterOptions
    reference.filterOptions = () => true
    // This suite isolates filter membership from the fixture's request-operation access probes.
    vi.spyOn(collection.access, 'create').mockReturnValue(true)
    vi.spyOn(collection.access, 'update').mockReturnValue(true)
  })

  test.afterEach(() => {
    reference.filterOptions = previousFilter
    vi.restoreAllMocks()
  })

  test('should preview and merge a filtered relationship to a selected create', async ({
    payload,
  }) => {
    const { dependent, req, target, trusted } = await prepareRelatedDocuments({ payload })
    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.blocked).toEqual([])
    expect(preview.validationErrors).toEqual([])
    expect(preview.canMerge).toBe(true)

    const result = await trusted.branches.merge({ branch, overrideAccess: false, req })
    const merged = await trusted.findByID({ collection: nativeValidationSlug, id: dependent.id })

    expect(result.merged).toHaveLength(2)
    expect(merged.link.reference.value.id).toBe(target.id)
  })

  test('should merge a filtered relationship when a replacement delegates with copied candidates', async ({
    payload,
  }) => {
    const originalValidate = payload.config.branching.validate

    vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) =>
      originalValidate({
        ...args,
        candidates: args.candidates.map((candidate) => ({ ...candidate })),
      }),
    )
    const { dependent, req, target, trusted } = await prepareRelatedDocuments({ payload })
    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(true)
    expect(preview.validationErrors).toEqual([])

    const result = await trusted.branches.merge({ branch, overrideAccess: false, req })
    const merged = await trusted.findByID({ collection: nativeValidationSlug, id: dependent.id })

    expect(result.merged).toHaveLength(2)
    expect(merged.link.reference.value.id).toBe(target.id)
  })

  test('should keep rejecting a dependency whose create is not selected', async ({ payload }) => {
    const { dependent, req, trusted } = await prepareRelatedDocuments({ payload })
    const changes = await trusted.find({
      collection: branchChangesSlug,
      depth: 0,
      pagination: false,
      where: { branch: { equals: branch } },
    })
    const change = changes.docs.find(
      (change) => String((change.doc as { value: number | string }).value) === String(dependent.id),
    )!
    const preview = await trusted.branches.merge({
      branch,
      changes: [change.id],
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.blocked).toContainEqual(
      expect.objectContaining({ docID: dependent.id, reason: 'dependency' }),
    )
  })

  test('should reject an explicit false filter even for a selected create', async ({ payload }) => {
    const { dependent, req, trusted } = await prepareRelatedDocuments({ payload })

    reference.filterOptions = () => false
    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.validationErrors).toContainEqual(
      expect.objectContaining({ docID: dependent.id, path: 'data.link.reference' }),
    )
  })

  test('should keep validating filter membership for existing main targets', async ({
    payload,
  }) => {
    const { dependent, req, trusted } = await prepareRelatedDocuments({
      payload,
      targetOnMain: true,
    })

    reference.filterOptions = { title: { equals: 'Not the target title' } }
    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.validationErrors).toContainEqual(
      expect.objectContaining({ docID: dependent.id, path: 'data.link.reference' }),
    )
  })

  test('should enforce a deferred filter when the dependent document is written', async ({
    payload,
  }) => {
    const { req, trusted } = await prepareRelatedDocuments({ payload })

    reference.filterOptions = { title: { equals: 'Not the target title' } }
    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(true)
    await expect(
      trusted.branches.merge({ branch, overrideAccess: false, req }),
    ).rejects.toMatchObject({ name: 'ValidationError' })
  })
})
