import type {
  GroupField,
  Payload,
  RelationshipField,
  RelationshipFieldSingleValidation,
} from 'payload'

import { createPayloadRequest } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeDraftValidationSlug, nativeValidationSlug } from './native-validation.config.js'
import {
  branchChangesSlug,
  branchesSlug,
  translatedBlockGlobalSlug,
  translatedBlockOwnersSlug,
  translatedLinkBlockSlug,
} from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Filtered relationship merge'
const validData = {
  title: 'English',
  link: { type: 'custom' as const, url: 'https://example.com', reference: null },
  items: [{ label: 'Item' }],
  layout: [{ blockType: 'text' as const, label: 'Block' }],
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

const prepareTranslatedRelationship = async ({
  collection = nativeDraftValidationSlug,
  payload,
}: {
  collection?: typeof nativeDraftValidationSlug | typeof nativeValidationSlug
  payload: Payload
}) => {
  const trusted = createTrustedPayload(payload)
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const target = await trusted.create({
    branch,
    collection: nativeValidationSlug,
    data: { ...validData, title: 'Eligible target' },
  })
  const dependent = await trusted.create({
    branch,
    collection,
    data: { ...validData, _status: 'published' },
    locale: 'en',
  })
  await trusted.update({
    id: dependent.id,
    branch,
    collection,
    data: { ...validData, _status: 'published', items: null, layout: null, related: target.id },
    locale: 'fr',
  })

  return { dependent, target, trusted }
}

async function prepareConflictingTranslation({ payload }: { payload: Payload }) {
  const trusted = createTrustedPayload(payload)
  const collection = nativeValidationSlug
  const main = await trusted.create({ collection, data: { ...validData, translatedKey: 'main' } })
  await trusted.update({ id: main.id, collection, locale: 'fr', data: { translatedKey: 'shared' } })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const created = await trusted.create({
    branch,
    collection,
    data: { ...validData, translatedKey: 'branch' },
  })
  await trusted.update({
    id: created.id,
    branch,
    collection,
    locale: 'fr',
    data: { translatedKey: 'shared' },
  })

  return { created, trusted }
}

async function prepareFilteredTranslation({
  payload,
  richText,
}: {
  payload: Payload
  richText: boolean
}) {
  const trusted = createTrustedPayload(payload)
  const collection = nativeValidationSlug
  const target = await trusted.create({
    collection,
    data: { ...validData, title: 'Eligible target' },
  })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const created = await trusted.create({ branch, collection, data: validData })
  const targets = [target]
  if (richText) {
    targets.push(
      await trusted.create({ collection, data: { ...validData, title: 'Eligible target' } }),
    )
  }
  const data = richText
    ? {
        translatedContent: {
          links: targets.map(({ id }) => ({ id: 'copied-link', target: id })),
        },
      }
    : { related: target.id }
  await trusted.update({ id: created.id, branch, collection, locale: 'fr', data })
  await trusted.update({ id: target.id, collection, data: { title: 'Ineligible target' } })

  return { created, trusted }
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

  test('should preserve the delegated order of ordinary updates across documents', async ({
    payload,
  }) => {
    const collection = nativeValidationSlug
    const trusted = createTrustedPayload(payload)
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    for (const title of ['First', 'Second']) {
      const doc = await trusted.create({ collection, data: { ...validData, title } })
      await trusted.update({ id: doc.id, branch, collection, data: { title } })
    }

    const expected: string[] = []
    const actual: string[] = []
    const validate = payload.config.branching.validate
    vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) => {
      const candidates = [...args.candidates].sort((a, b) => a.locale!.localeCompare(b.locale!))
      expected.push(...candidates.map(({ data, locale }) => `${String(data?.title)}:${locale}`))
      return validate({ ...args, candidates })
    })
    const hooks = payload.collections[collection]!.config.hooks
    const beforeChange = hooks.beforeChange
    hooks.beforeChange = [
      ...beforeChange,
      ({ data, req }) => {
        actual.push(`${data.title}:${req.locale}`)
        return data
      },
    ]
    try {
      await trusted.branches.merge({ branch, dryRun: true })
      expect(expected).toHaveLength(4)
      expect(actual).toEqual(expected)
    } finally {
      hooks.beforeChange = beforeChange
    }
  })

  test('should retain each prepared document when validation is delegated in locale batches', async ({
    payload,
  }) => {
    const collection = nativeValidationSlug
    const trusted = createTrustedPayload(payload)
    const target = await trusted.create({
      collection,
      data: { ...validData, title: 'Eligible target' },
    })
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    for (const title of ['First', 'Second']) {
      const owner = await trusted.create({ branch, collection, data: { ...validData, title } })
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        locale: 'fr',
        data: { related: target.id, translatedKey: title },
      })
    }

    const config = payload.collections[collection]!.config
    const related = config.fields.find(
      (field): field is RelationshipField =>
        field.type === 'relationship' && field.name === 'related',
    )!
    const beforeChange = config.hooks.beforeChange
    const filterOptions = related.filterOptions
    const validate = payload.config.branching.validate
    try {
      config.hooks.beforeChange = [
        ...beforeChange,
        ({ data }) => ({ ...data, title: `Prepared ${data.title}` }),
      ]
      related.filterOptions = ({ data }) => data.title === `Prepared ${data.translatedKey}`
      vi.spyOn(payload.config.branching, 'validate').mockImplementation(async (args) => {
        for (const locale of ['en', 'fr']) {
          const candidates = args.candidates.filter((candidate) => candidate.locale === locale)
          const result = await validate({ ...args, candidates })
          if (!result.valid) {
            return result
          }
        }
        return { errors: [], valid: true }
      })

      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toEqual([])
      expect((await trusted.branches.merge({ branch })).merged).toHaveLength(2)
    } finally {
      related.filterOptions = filterOptions
      config.hooks.beforeChange = beforeChange
    }
  })

  for (const mode of ['native', 'delegated', 'single-candidate'] as const) {
    test(`should use prepared shared values for a stored translation in ${mode} validation`, async ({
      payload,
    }) => {
      const collection = nativeValidationSlug
      const trusted = createTrustedPayload(payload)
      const target = await trusted.create({
        collection,
        data: { ...validData, title: 'Eligible target' },
      })
      await trusted.create({ collection: branchesSlug, data: { name: branch } })
      const owner = await trusted.create({ branch, collection, data: validData })
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        locale: 'fr',
        data: { related: target.id, translatedKey: 'Stored translation' },
      })

      const config = payload.collections[collection]!.config
      const related = config.fields.find(
        (field): field is RelationshipField =>
          field.type === 'relationship' && field.name === 'related',
      )!
      const localization = payload.config.localization
      if (!localization) {
        throw new Error('This test requires localization.')
      }
      const localeCodes = localization.localeCodes
      const beforeChange = config.hooks.beforeChange
      const filterOptions = related.filterOptions
      const previewLocales: string[] = []
      const validate = payload.config.branching.validate
      const delegated = mode !== 'native'
      if (delegated) {
        vi.spyOn(payload.config.branching, 'validate').mockImplementation(async (args) => {
          const candidates = args.candidates.map((candidate) =>
            candidate.locale === 'fr'
              ? {
                  ...candidate,
                  data: { ...candidate.data, translatedKey: 'Delegated translation' },
                }
              : candidate,
          )
          if (mode === 'single-candidate') {
            for (const candidate of candidates) {
              const result = await validate({ ...args, candidates: [candidate] })
              if (!result.valid) {
                return result
              }
            }
            return { errors: [], valid: true }
          }
          return validate({ ...args, candidates: candidates.reverse() })
        })
      }
      try {
        localization.localeCodes = ['fr', 'en']
        config.hooks.beforeChange = [
          ...beforeChange,
          ({ data, operation, req }) => {
            if (req.branch === 'main' && data.title === validData.title) {
              if (operation === 'validate') {
                previewLocales.push(req.locale!)
              }
              return { ...data, title: 'Prepared title' }
            }
            return data
          },
        ]
        related.filterOptions = ({ data, req }) =>
          data.title === 'Prepared title' &&
          data.translatedKey ===
            (delegated && req.operation === 'validate'
              ? 'Delegated translation'
              : 'Stored translation')

        const preview = await trusted.branches.merge({ branch, dryRun: true })

        expect(preview.validationErrors).toEqual([])
        expect(preview.canMerge).toBe(true)
        expect(previewLocales).toEqual(['en'])
        const branchOwner = await trusted.findByID({
          id: owner.id,
          branch,
          collection,
          locale: 'fr',
        })
        expect(branchOwner.title).toBe(validData.title)
        expect(branchOwner.translatedKey).toBe('Stored translation')
        expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
      } finally {
        related.filterOptions = filterOptions
        config.hooks.beforeChange = beforeChange
        localization.localeCodes = localeCodes
      }
    })
  }

  for (const [fieldPath, prepare] of [
    ['translatedKey', prepareConflictingTranslation],
    [
      'related',
      ({ payload }: { payload: Payload }) =>
        prepareFilteredTranslation({ payload, richText: false }),
    ],
    [
      'translatedContent.target',
      ({ payload }: { payload: Payload }) =>
        prepareFilteredTranslation({ payload, richText: true }),
    ],
  ] as const) {
    test(`should report an invalid French ${fieldPath} in merge preview`, async ({ payload }) => {
      const { created, trusted } = await prepare({ payload })
      const result = await trusted.branches.merge({ branch, dryRun: true })

      expect(result.validationErrors).toEqual([
        expect.objectContaining({
          docID: created.id,
          locale: 'fr',
          path: `data.${fieldPath}`,
        }),
      ])
      expect(result.canMerge).toBe(false)
    })

    test(`should reject an invalid French ${fieldPath} when promoting the document`, async ({
      payload,
    }) => {
      const { created, trusted } = await prepare({ payload })
      vi.spyOn(payload.config.branching, 'validate').mockResolvedValue({ valid: true, errors: [] })

      await expect(trusted.branches.merge({ branch })).rejects.toMatchObject({
        name: 'ValidationError',
        data: {
          errors: expect.arrayContaining([
            expect.objectContaining({
              path: fieldPath,
              ...(fieldPath === 'translatedContent.target'
                ? { label: 'Translated Content > Target' }
                : {}),
            }),
          ]),
        },
      })
      expect(
        await trusted.findByID({
          id: created.id,
          collection: nativeValidationSlug,
          branch: 'main',
          disableErrors: true,
        }),
      ).toBeNull()
    })
  }

  test('should prepare both merge locales when a global has a translation in a referenced block', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    await trusted.updateGlobal({
      branch,
      slug: translatedBlockGlobalSlug,
      data: { layout: [{ blockType: translatedLinkBlockSlug }] },
    })

    const locales: (string | undefined)[] = []
    vi.spyOn(payload.config.branching, 'validate').mockImplementation(({ candidates }) => {
      for (const candidate of candidates) {
        if (candidate.globalSlug === translatedBlockGlobalSlug) {
          locales.push(candidate.locale)
        }
      }
      return { errors: [], valid: true }
    })
    await trusted.branches.merge({ branch, dryRun: true })

    expect(locales).toEqual(['en', 'fr'])
  })

  test('should validate a translation when the only localized field is inside a referenced block', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const target = await trusted.create({
      collection: nativeValidationSlug,
      data: { ...validData, title: 'Eligible target' },
    })
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const collection = translatedBlockOwnersSlug
    const created = await trusted.create({
      branch,
      collection,
      data: { layout: [{ blockType: translatedLinkBlockSlug }] },
    })
    await trusted.update({
      id: created.id,
      branch,
      collection,
      locale: 'fr',
      data: { layout: [{ ...created.layout[0], target: target.id }] },
    })
    await trusted.update({
      id: target.id,
      collection: nativeValidationSlug,
      data: { title: 'Ineligible target' },
    })

    const preview = await trusted.branches.merge({ branch, dryRun: true })
    expect(preview.validationErrors).toContainEqual(
      expect.objectContaining({ docID: created.id, locale: 'fr', path: 'data.layout.0.target' }),
    )
    vi.spyOn(payload.config.branching, 'validate').mockResolvedValue({ valid: true, errors: [] })
    await expect(trusted.branches.merge({ branch })).rejects.toMatchObject({
      name: 'ValidationError',
    })
  })

  test('should promote a translated relationship accepted by its custom validator', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const collection = nativeValidationSlug
    const target = await trusted.create({ collection, data: validData })
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const created = await trusted.create({ branch, collection, data: validData })
    await trusted.update({
      id: created.id,
      branch,
      collection,
      locale: 'fr',
      data: { legacyRelated: target.id },
    })

    expect((await trusted.branches.merge({ branch, dryRun: true })).canMerge).toBe(true)
    expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
    const main = await trusted.findByID({
      id: created.id,
      collection,
      depth: 0,
      fallbackLocale: false,
      locale: 'fr',
    })
    expect(main.legacyRelated).toBe(target.id)
  })

  test('should isolate nested data changed by a stored translation validator', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const collection = nativeValidationSlug
    const target = await trusted.create({ collection, data: validData })
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const created = await trusted.create({ branch, collection, data: validData })
    await trusted.update({
      branch,
      collection,
      id: created.id,
      locale: 'fr',
      data: { legacyRelated: target.id, items: [{ label: 'Original' }] },
    })
    const related = payload.collections[collection]!.config.fields.find(
      (field): field is RelationshipField =>
        field.type === 'relationship' && field.name === 'legacyRelated',
    )!
    const operations: string[] = []
    const changeValidationData: RelationshipFieldSingleValidation = (
      _value,
      { data, operation, req },
    ) => {
      if (req.locale === 'fr') {
        operations.push(operation!)
        const { items } = data as typeof validData
        items[0]!.label = 'Changed in validation'
      }
      return true
    }
    vi.spyOn(related, 'validate').mockImplementation(changeValidationData)
    expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
    expect(new Set(operations)).toEqual(new Set(['create', 'validate']))
    const main = await trusted.findByID({
      collection,
      id: created.id,
      locale: 'fr',
      fallbackLocale: false,
    })
    expect(main.items[0].label).toBe('Original')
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

  for (const [scenario, collection] of [
    ['localized publication status', nativeDraftValidationSlug],
    ['drafts disabled', nativeValidationSlug],
  ] as const) {
    test(`should check the secondary locale filter on promotion with ${scenario}`, async ({
      payload,
    }) => {
      const { dependent, target, trusted } = await prepareTranslatedRelationship({
        collection,
        payload,
      })
      await trusted.update({
        id: target.id,
        branch,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
      })

      const preview = await trusted.branches.merge({ branch, dryRun: true })

      expect(preview.canMerge).toBe(true)
      await expect(trusted.branches.merge({ branch })).rejects.toMatchObject({
        name: 'ValidationError',
        data: {
          errors: expect.arrayContaining([
            expect.objectContaining({ locale: 'fr', path: 'related' }),
          ]),
        },
      })
      const main = await trusted.findByID({
        id: dependent.id,
        branch: 'main',
        collection,
        disableErrors: true,
        locale: 'fr',
      })

      expect(main).toBeNull()
    })
  }

  test('should promote a valid filtered translation with untranslated rows', async ({
    payload,
  }) => {
    const { dependent, target, trusted } = await prepareTranslatedRelationship({ payload })
    const result = await trusted.branches.merge({ branch })

    expect(result.merged).toHaveLength(2)
    const main = await trusted.findByID({
      id: dependent.id,
      branch: 'main',
      collection: nativeDraftValidationSlug,
      depth: 0,
      fallbackLocale: false,
      locale: 'fr',
    })

    expect(main.related).toBe(target.id)
    expect(main._status).toBe('published')
  })

  test('should check a shared relationship only in the locale of the create', async ({
    payload,
  }) => {
    reference.filterOptions = ({ req }) => req.locale === 'en'
    const { dependent, req, target, trusted } = await prepareRelatedDocuments({
      payload,
      targetOnMain: true,
    })
    const options = { branch, overrideAccess: false, req }

    expect((await trusted.branches.merge({ ...options, dryRun: true })).canMerge).toBe(true)
    const result = await trusted.branches.merge(options)
    expect(result.merged.map(({ docID }) => docID)).toEqual([dependent.id])
    const main = await trusted.findByID({
      id: dependent.id,
      branch: 'main',
      collection: nativeValidationSlug,
      depth: 0,
    })
    expect(main.link.reference.value).toBe(target.id)
  })

  test('should promote a required filtered relationship stored only in English', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const collection = nativeValidationSlug
    const user = await trusted.create({
      collection: 'users',
      data: { email: 'translated-relationship@example.com', password: 'test' },
    })
    const req = await createPayloadRequest({ payload, user: { ...user, collection: 'users' } })
    const options = { branch, overrideAccess: false, req }
    const target = await trusted.create({
      collection,
      data: { ...validData, title: 'Eligible target' },
    })
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const related = payload.collections[collection]!.config.fields.find(
      (field): field is RelationshipField =>
        field.type === 'relationship' && field.name === 'related',
    )!
    const wasRequired = related.required

    try {
      related.required = true
      const dependent = await trusted.create({
        branch,
        collection,
        data: {
          ...validData,
          link: { type: 'internal', reference: { relationTo: collection, value: target.id } },
          related: target.id,
        },
        locale: 'en',
      })
      expect((await trusted.branches.merge({ ...options, dryRun: true })).canMerge).toBe(true)

      const result = await trusted.branches.merge(options)
      expect(result.merged.map(({ docID }) => docID)).toEqual([dependent.id])
      const main = await trusted.findByID({
        id: dependent.id,
        branch: 'main',
        collection,
        depth: 0,
        locale: 'en',
      })
      expect(main.related).toBe(target.id)
    } finally {
      related.required = wasRequired
    }
  })

  test('should only check filter membership for a stored translation on promotion', async ({
    payload,
  }) => {
    const collection = nativeValidationSlug
    const { dependent, target, trusted } = await prepareTranslatedRelationship({
      collection,
      payload,
    })
    await trusted.update({
      id: dependent.id,
      branch,
      collection,
      locale: 'fr',
      data: { translatedLinks: [target.id] },
    })
    const field = payload.collections[collection]!.config.fields.find(
      (field): field is { hasMany: true } & RelationshipField =>
        field.type === 'relationship' && field.name === 'translatedLinks' && Boolean(field.hasMany),
    )!
    const previousMinimum = field.minRows
    try {
      field.minRows = 2
      const result = await trusted.branches.merge({ branch })
      expect(result.merged.map(({ docID }) => docID)).toContain(dependent.id)
    } finally {
      field.minRows = previousMinimum
    }
  })

  test('should check a filtered relationship inside a translated array row', async ({
    payload,
  }) => {
    const { dependent, target, trusted } = await prepareTranslatedRelationship({ payload })
    await trusted.update({
      id: dependent.id,
      branch,
      collection: nativeDraftValidationSlug,
      data: {
        _status: 'published',
        items: [{ label: 'Translated row', related: target.id }],
        related: null,
      },
      locale: 'fr',
    })
    await trusted.update({
      id: target.id,
      branch,
      collection: nativeValidationSlug,
      data: { title: 'Ineligible target' },
    })

    await expect(trusted.branches.merge({ branch })).rejects.toMatchObject({
      name: 'ValidationError',
      data: {
        errors: expect.arrayContaining([
          expect.objectContaining({ locale: 'fr', path: 'items.0.related' }),
        ]),
      },
    })
  })

  test('should enforce an explicit false polymorphic filter during the ordered write', async ({
    payload,
  }) => {
    const { req, trusted } = await prepareRelatedDocuments({ payload })
    reference.filterOptions = ({ req }) => req.operation === 'validate'

    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(true)
    await expect(
      trusted.branches.merge({ branch, overrideAccess: false, req }),
    ).rejects.toMatchObject({
      name: 'ValidationError',
      data: {
        errors: expect.arrayContaining([expect.objectContaining({ path: 'link.reference' })]),
      },
    })
  })

  test('should keep selected targets available across delegated validation batches', async ({
    payload,
  }) => {
    const { dependent, req, target, trusted } = await prepareRelatedDocuments({ payload })
    const validate = payload.config.branching.validate

    vi.spyOn(payload.config.branching, 'validate').mockImplementation(async (args) => {
      for (const candidate of args.candidates) {
        const result = await validate({ ...args, candidates: [{ ...candidate }] })
        if (!result.valid) {
          return result
        }
      }
      return { errors: [], valid: true }
    })
    const result = await trusted.branches.merge({ branch, overrideAccess: false, req })

    expect(result.validationErrors).toEqual([])
    expect(result.merged.map(({ docID }) => docID)).toEqual([target.id, dependent.id])
  })

  for (const excludedFirst of [true, false]) {
    test(`should return blocked changes for a cycle with an unselected target created ${excludedFirst ? 'first' : 'last'}`, async ({
      payload,
    }) => {
      const trusted = createTrustedPayload(payload)
      const collection = nativeValidationSlug
      await trusted.create({ collection: branchesSlug, data: { name: branch } })
      const createDocument = () =>
        trusted.create({ branch, collection, data: { ...validData, title: 'Eligible target' } })
      const first = await createDocument()
      const earlierTarget = await createDocument()
      const laterTarget = await createDocument()
      const [excluded, second] = excludedFirst
        ? [earlierTarget, laterTarget]
        : [laterTarget, earlierTarget]

      await trusted.update({
        id: first.id,
        branch,
        collection,
        data: {
          link: { type: 'internal', reference: { relationTo: collection, value: second.id } },
          related: excluded.id,
        },
      })
      await trusted.update({
        id: second.id,
        branch,
        collection,
        data: {
          link: { type: 'internal', reference: { relationTo: collection, value: first.id } },
        },
      })
      const { docs: selected } = await trusted.find({
        collection: branchChangesSlug,
        depth: 0,
        pagination: false,
        where: {
          and: [{ branch: { equals: branch } }, { 'doc.value': { in: [first.id, second.id] } }],
        },
      })
      expect(selected).toHaveLength(2)
      const options = { branch, changes: selected.map(({ id }) => id) }
      const preview = await trusted.branches.merge({ ...options, dryRun: true })
      expect(preview.canMerge).toBe(false)
      expect(preview.blocked.map(({ docID }) => docID)).toEqual(
        expect.arrayContaining([first.id, second.id]),
      )

      const result = await trusted.branches.merge(options)
      expect(result).toMatchObject({ blocked: preview.blocked, canMerge: false, merged: [] })
    })
  }

  test('should report both documents in a filtered dependency cycle during preview', async ({
    payload,
  }) => {
    const { dependent, req, target, trusted } = await prepareRelatedDocuments({ payload })
    await trusted.update({
      id: target.id,
      branch,
      collection: nativeValidationSlug,
      data: {
        link: {
          type: 'internal',
          reference: { relationTo: nativeValidationSlug, value: dependent.id },
        },
      },
    })

    const preview = await trusted.branches.merge({
      branch,
      dryRun: true,
      overrideAccess: false,
      req,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.blocked).toHaveLength(2)
    for (const docID of [target.id, dependent.id]) {
      expect(preview.blocked).toContainEqual(
        expect.objectContaining({ docID, reason: 'dependency' }),
      )
    }
  })

  test('should use the owning document ID to filter a stored rich text relationship', async ({
    payload,
  }) => {
    const trusted = createTrustedPayload(payload)
    const collection = nativeValidationSlug
    await trusted.create({ collection: branchesSlug, data: { name: branch } })
    const target = await trusted.create({
      collection,
      data: { ...validData, title: 'Eligible target' },
    })
    const owner = await trusted.create({ branch, collection, data: validData })
    await trusted.update({
      id: owner.id,
      branch,
      collection,
      locale: 'fr',
      data: { translatedContent: { links: [{ id: 'node-id', target: target.id }] } },
    })
    const field = payload.blocks[translatedLinkBlockSlug]!.fields.find(
      (field) => field.type === 'relationship',
    )
    if (!field) {
      throw new Error('Missing relationship field')
    }
    const previousFilter = field.filterOptions

    try {
      const operations = new Set<string | undefined>()
      field.filterOptions = ({ id, req }) => {
        operations.add(req.operation)
        return id === owner.id
      }
      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toEqual([])
      const result = await trusted.branches.merge({ branch })
      expect(result.merged.map(({ docID }) => docID)).toEqual([owner.id])
      expect(operations).toEqual(new Set(['create', 'validate']))
    } finally {
      field.filterOptions = previousFilter
    }
  })
})
