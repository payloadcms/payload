import type {
  GroupField,
  Payload,
  RelationshipField,
  RelationshipFieldSingleValidation,
} from 'payload'

import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import { nativeDraftValidationSlug, nativeValidationSlug } from './getNativeValidationConfig.js'
import {
  branchChangesSlug,
  branchesSlug,
  translatedBlockGlobalSlug,
  translatedBlockOwnersSlug,
  translatedLinkBlockSlug,
} from './shared.js'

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
  const user = await createBranchEditor({ payload })

  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const target = await payload.create({
    collection: nativeValidationSlug,
    branch: targetOnMain ? false : branch,
    data: validData,
    user,
  })
  const dependent = await payload.create({
    collection: nativeValidationSlug,
    branch,
    data: {
      ...validData,
      title: 'Dependent',
      link: { type: 'internal', reference: { relationTo: nativeValidationSlug, value: target.id } },
    },
    user,
  })

  return { dependent, target, user }
}

const prepareTranslatedRelationship = async ({
  collection = nativeDraftValidationSlug,
  payload,
}: {
  collection?: typeof nativeDraftValidationSlug | typeof nativeValidationSlug
  payload: Payload
}) => {
  const user = await createBranchEditor({ payload })
  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const target = await payload.create({
    branch,
    collection: nativeValidationSlug,
    data: { ...validData, title: 'Eligible target' },
    user,
  })
  const dependent = await payload.create({
    branch,
    collection,
    data: { ...validData, _status: 'published' },
    locale: 'en',
    user,
  })
  await payload.update({
    id: dependent.id,
    branch,
    collection,
    data: { ...validData, _status: 'published', items: null, layout: null, related: target.id },
    locale: 'fr',
    user,
  })

  return { dependent, target, user }
}

async function prepareConflictingTranslation({ payload }: { payload: Payload }) {
  const user = await createBranchEditor({ payload })
  const collection = nativeValidationSlug
  const main = await payload.create({
    collection,
    data: { ...validData, translatedKey: 'main' },
    user,
  })
  await payload.update({
    id: main.id,
    collection,
    locale: 'fr',
    data: { translatedKey: 'shared' },
    user,
  })
  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const created = await payload.create({
    branch,
    collection,
    data: { ...validData, translatedKey: 'branch' },
    user,
  })
  await payload.update({
    id: created.id,
    branch,
    collection,
    locale: 'fr',
    data: { translatedKey: 'shared' },
    user,
  })

  return { created, user }
}

async function prepareFilteredTranslation({
  payload,
  richText,
}: {
  payload: Payload
  richText: boolean
}) {
  const user = await createBranchEditor({ payload })
  const collection = nativeValidationSlug
  const target = await payload.create({
    collection,
    data: { ...validData, title: 'Eligible target' },
    user,
  })
  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const created = await payload.create({ branch, collection, data: validData, user })
  const targets = [target]
  if (richText) {
    targets.push(
      await payload.create({ collection, data: { ...validData, title: 'Eligible target' }, user }),
    )
  }
  const data = richText
    ? {
        translatedContent: {
          links: targets.map(({ id }) => ({ id: 'copied-link', target: id })),
        },
      }
    : { related: target.id }
  await payload.update({ id: created.id, branch, collection, locale: 'fr', data, user })
  await payload.update({ id: target.id, collection, data: { title: 'Ineligible target' }, user })

  return { created, user }
}

test.suite('Merge relationship filters', { config: './merge-relationships.config.ts' }, () => {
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
  })

  test.afterEach(() => {
    reference.filterOptions = previousFilter
    vi.restoreAllMocks()
  })

  test('should promote a stored translation that contains a retired block type', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const collection = nativeValidationSlug
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const owner = await payload.create({ branch, collection, data: validData, user })
    await payload.update({
      id: owner.id,
      branch,
      collection,
      locale: 'fr',
      user,
      data: { layout: [{ blockType: 'archived', label: 'Ancien' }] },
    })

    const layout = payload.collections[collection]!.config.fields.find(
      (field) => field.type === 'blocks' && field.name === 'layout',
    )
    if (layout?.type !== 'blocks') {
      throw new Error('Missing layout field')
    }
    const originalBlocks = layout.blocks
    layout.blocks = originalBlocks.filter(
      (block) => typeof block === 'string' || block.slug !== 'archived',
    )
    try {
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      expect(preview.validationErrors).toEqual([])
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
    } finally {
      layout.blocks = originalBlocks
    }
    const main = await payload.findByID({
      collection,
      id: owner.id,
      locale: 'fr',
      fallbackLocale: false,
      user,
    })
    expect(main.layout).toMatchObject([{ blockType: 'archived', label: 'Ancien' }])
  })

  test('should preserve the delegated order of ordinary updates across documents', async ({
    payload,
  }) => {
    const collection = nativeValidationSlug
    const user = await createBranchEditor({ payload })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    for (const title of ['First', 'Second']) {
      const doc = await payload.create({ collection, data: { ...validData, title }, user })
      await payload.update({ id: doc.id, branch, collection, data: { title }, user })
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
      await payload.branches.merge({ branch, dryRun: true, user })
      expect(expected).toHaveLength(4)
      expect(actual).toEqual(expected)
    } finally {
      hooks.beforeChange = beforeChange
    }
  })

  for (const mode of ['native', 'delegated', 'single-candidate'] as const) {
    test(`should use prepared shared values for a stored translation in ${mode} validation`, async ({
      payload,
    }) => {
      const collection = nativeValidationSlug
      const user = await createBranchEditor({ payload })
      const target = await payload.create({
        collection,
        data: { ...validData, title: 'Eligible target' },
        user,
      })
      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      const owner = await payload.create({ branch, collection, data: validData, user })
      await payload.update({
        id: owner.id,
        branch,
        collection,
        locale: 'fr',
        data: { related: target.id, translatedKey: 'Stored translation' },
        user,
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

        const preview = await payload.branches.merge({ branch, dryRun: true, user })

        expect(preview.validationErrors).toEqual([])
        expect(preview.canMerge).toBe(true)
        expect(previewLocales).toEqual(['en'])
        const branchOwner = await payload.findByID({
          id: owner.id,
          branch,
          collection,
          locale: 'fr',
          user,
        })
        expect(branchOwner.title).toBe(validData.title)
        expect(branchOwner.translatedKey).toBe('Stored translation')
        expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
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
      const { created, user } = await prepare({ payload })
      const result = await payload.branches.merge({ branch, dryRun: true, user })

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
      const { created, user } = await prepare({ payload })
      vi.spyOn(payload.config.branching, 'validate').mockResolvedValue({
        valid: true,
        errors: [],
      })

      await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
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
        await payload.findByID({
          id: created.id,
          collection: nativeValidationSlug,
          branch: 'main',
          disableErrors: true,
          user,
        }),
      ).toBeNull()
    })
  }

  test('should prepare both merge locales when a global has a translation in a referenced block', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    await payload.updateGlobal({
      branch,
      slug: translatedBlockGlobalSlug,
      data: { layout: [{ blockType: translatedLinkBlockSlug }] },
      user,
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
    await payload.branches.merge({ branch, dryRun: true, user })

    expect(locales).toEqual(['en', 'fr'])
  })

  test('should validate a translation when the only localized field is inside a referenced block', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const target = await payload.create({
      collection: nativeValidationSlug,
      data: { ...validData, title: 'Eligible target' },
      user,
    })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const collection = translatedBlockOwnersSlug
    const created = await payload.create({
      branch,
      collection,
      data: { layout: [{ blockType: translatedLinkBlockSlug }] },
      user,
    })
    await payload.update({
      id: created.id,
      branch,
      collection,
      locale: 'fr',
      data: { layout: [{ ...created.layout[0], target: target.id }] },
      user,
    })
    await payload.update({
      id: target.id,
      collection: nativeValidationSlug,
      data: { title: 'Ineligible target' },
      user,
    })

    const preview = await payload.branches.merge({ branch, dryRun: true, user })
    expect(preview.validationErrors).toContainEqual(
      expect.objectContaining({ docID: created.id, locale: 'fr', path: 'data.layout.0.target' }),
    )
    vi.spyOn(payload.config.branching, 'validate').mockResolvedValue({ valid: true, errors: [] })
    await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
      name: 'ValidationError',
    })
  })

  test('should promote a translated relationship accepted by its custom validator', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const collection = nativeValidationSlug
    const target = await payload.create({ collection, data: validData, user })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const created = await payload.create({ branch, collection, data: validData, user })
    await payload.update({
      id: created.id,
      branch,
      collection,
      locale: 'fr',
      data: { legacyRelated: target.id },
      user,
    })

    expect((await payload.branches.merge({ branch, dryRun: true, user })).canMerge).toBe(true)
    expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
    const main = await payload.findByID({
      id: created.id,
      collection,
      depth: 0,
      fallbackLocale: false,
      locale: 'fr',
      user,
    })
    expect(main.legacyRelated).toBe(target.id)
  })

  test('should isolate nested data changed by a stored translation validator', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const collection = nativeValidationSlug
    const target = await payload.create({ collection, data: validData, user })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const created = await payload.create({ branch, collection, data: validData, user })
    await payload.update({
      branch,
      collection,
      id: created.id,
      locale: 'fr',
      data: { legacyRelated: target.id, items: [{ label: 'Original' }] },
      user,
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
    expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
    expect(new Set(operations)).toEqual(new Set(['create', 'validate']))
    const main = await payload.findByID({
      collection,
      id: created.id,
      locale: 'fr',
      fallbackLocale: false,
      user,
    })
    expect(main.items[0].label).toBe('Original')
  })

  test('should preview and merge a filtered relationship to a selected create', async ({
    payload,
  }) => {
    const { dependent, target, user } = await prepareRelatedDocuments({ payload })
    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
    })

    expect(preview.blocked).toEqual([])
    expect(preview.validationErrors).toEqual([])
    expect(preview.canMerge).toBe(true)

    const result = await payload.branches.merge({ branch, user })
    const merged = await payload.findByID({
      collection: nativeValidationSlug,
      id: dependent.id,
      user,
    })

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
    const { dependent, target, user } = await prepareRelatedDocuments({ payload })
    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
    })

    expect(preview.canMerge).toBe(true)
    expect(preview.validationErrors).toEqual([])

    const result = await payload.branches.merge({ branch, user })
    const merged = await payload.findByID({
      collection: nativeValidationSlug,
      id: dependent.id,
      user,
    })

    expect(result.merged).toHaveLength(2)
    expect(merged.link.reference.value.id).toBe(target.id)
  })

  test('should keep rejecting a dependency whose create is not selected', async ({ payload }) => {
    const { dependent, user } = await prepareRelatedDocuments({ payload })
    const changes = await payload.find({
      collection: branchChangesSlug,
      depth: 0,
      pagination: false,
      where: { branch: { equals: branch } },
      overrideAccess: true,
    })
    const change = changes.docs.find(
      (change) => String((change.doc as { value: number | string }).value) === String(dependent.id),
    )!
    const preview = await payload.branches.merge({
      branch,
      changes: [change.id],
      dryRun: true,
      user,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.blocked).toContainEqual(
      expect.objectContaining({ docID: dependent.id, reason: 'dependency' }),
    )
  })

  test('should reject an explicit false filter even for a selected create', async ({ payload }) => {
    const { dependent, user } = await prepareRelatedDocuments({ payload })

    reference.filterOptions = () => false
    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.validationErrors).toContainEqual(
      expect.objectContaining({ docID: dependent.id, path: 'data.link.reference' }),
    )
  })

  test('should keep validating filter membership for existing main targets', async ({
    payload,
  }) => {
    const { dependent, user } = await prepareRelatedDocuments({
      payload,
      targetOnMain: true,
    })

    reference.filterOptions = { title: { equals: 'Not the target title' } }
    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
    })

    expect(preview.canMerge).toBe(false)
    expect(preview.validationErrors).toContainEqual(
      expect.objectContaining({ docID: dependent.id, path: 'data.link.reference' }),
    )
  })

  test('should enforce a deferred filter when the dependent document is written', async ({
    payload,
  }) => {
    const { user } = await prepareRelatedDocuments({ payload })

    reference.filterOptions = { title: { equals: 'Not the target title' } }
    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
    })

    expect(preview.canMerge).toBe(true)
    await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
      name: 'ValidationError',
    })
  })

  for (const [scenario, collection] of [
    ['localized publication status', nativeDraftValidationSlug],
    ['drafts disabled', nativeValidationSlug],
  ] as const) {
    test(`should check the secondary locale filter on promotion with ${scenario}`, async ({
      payload,
    }) => {
      const { dependent, target, user } = await prepareTranslatedRelationship({
        collection,
        payload,
      })
      await payload.update({
        id: target.id,
        branch,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
        user,
      })

      const preview = await payload.branches.merge({ branch, dryRun: true, user })

      expect(preview.canMerge).toBe(true)
      await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
        name: 'ValidationError',
        data: {
          errors: expect.arrayContaining([
            expect.objectContaining({ locale: 'fr', path: 'related' }),
          ]),
        },
      })
      const main = await payload.findByID({
        id: dependent.id,
        branch: 'main',
        collection,
        disableErrors: true,
        locale: 'fr',
        user,
      })

      expect(main).toBeNull()
    })
  }

  test('should promote a valid filtered translation with untranslated rows', async ({
    payload,
  }) => {
    const { dependent, target, user } = await prepareTranslatedRelationship({ payload })
    const result = await payload.branches.merge({ branch, user })

    expect(result.merged).toHaveLength(2)
    const main = await payload.findByID({
      id: dependent.id,
      branch: 'main',
      collection: nativeDraftValidationSlug,
      depth: 0,
      fallbackLocale: false,
      locale: 'fr',
      user,
    })

    expect(main.related).toBe(target.id)
    expect(main._status).toBe('published')
  })

  test('should check a shared relationship only in the locale of the create', async ({
    payload,
  }) => {
    reference.filterOptions = ({ req }) => req.locale === 'en'
    const { dependent, target, user } = await prepareRelatedDocuments({
      payload,
      targetOnMain: true,
    })
    const options = { branch, user }

    expect((await payload.branches.merge({ ...options, dryRun: true })).canMerge).toBe(true)
    const result = await payload.branches.merge(options)
    expect(result.merged.map(({ docID }) => docID)).toEqual([dependent.id])
    const main = await payload.findByID({
      id: dependent.id,
      branch: 'main',
      collection: nativeValidationSlug,
      depth: 0,
      user,
    })
    expect(main.link.reference.value).toBe(target.id)
  })

  test('should promote a required filtered relationship stored only in English', async ({
    payload,
  }) => {
    const user = await createBranchEditor({ payload })
    const collection = nativeValidationSlug
    const options = { branch, user }
    const target = await payload.create({
      collection,
      data: { ...validData, title: 'Eligible target' },
      user,
    })
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const related = payload.collections[collection]!.config.fields.find(
      (field): field is RelationshipField =>
        field.type === 'relationship' && field.name === 'related',
    )!
    const wasRequired = related.required

    try {
      related.required = true
      const dependent = await payload.create({
        branch,
        collection,
        data: {
          ...validData,
          link: { type: 'internal', reference: { relationTo: collection, value: target.id } },
          related: target.id,
        },
        locale: 'en',
        user,
      })
      expect((await payload.branches.merge({ ...options, dryRun: true })).canMerge).toBe(true)

      const result = await payload.branches.merge(options)
      expect(result.merged.map(({ docID }) => docID)).toEqual([dependent.id])
      const main = await payload.findByID({
        id: dependent.id,
        branch: 'main',
        collection,
        depth: 0,
        locale: 'en',
        user,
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
    const { dependent, target, user } = await prepareTranslatedRelationship({
      collection,
      payload,
    })
    await payload.update({
      id: dependent.id,
      branch,
      collection,
      locale: 'fr',
      data: { translatedLinks: [target.id] },
      user,
    })
    const field = payload.collections[collection]!.config.fields.find(
      (field): field is { hasMany: true } & RelationshipField =>
        field.type === 'relationship' && field.name === 'translatedLinks' && Boolean(field.hasMany),
    )!
    const previousMinimum = field.minRows
    try {
      field.minRows = 2
      const result = await payload.branches.merge({ branch, user })
      expect(result.merged.map(({ docID }) => docID)).toContain(dependent.id)
    } finally {
      field.minRows = previousMinimum
    }
  })

  test('should check a filtered relationship inside a translated array row', async ({
    payload,
  }) => {
    const { dependent, target, user } = await prepareTranslatedRelationship({ payload })
    await payload.update({
      id: dependent.id,
      branch,
      collection: nativeDraftValidationSlug,
      data: {
        _status: 'published',
        items: [{ label: 'Translated row', related: target.id }],
        related: null,
      },
      locale: 'fr',
      user,
    })
    await payload.update({
      id: target.id,
      branch,
      collection: nativeValidationSlug,
      data: { title: 'Ineligible target' },
      user,
    })

    await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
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
    const { user } = await prepareRelatedDocuments({ payload })
    reference.filterOptions = ({ req }) => req.operation === 'validate'

    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
    })

    expect(preview.canMerge).toBe(true)
    await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
      name: 'ValidationError',
      data: {
        errors: expect.arrayContaining([expect.objectContaining({ path: 'link.reference' })]),
      },
    })
  })

  test('should keep selected targets available across delegated validation batches', async ({
    payload,
  }) => {
    const { dependent, target, user } = await prepareRelatedDocuments({ payload })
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
    const result = await payload.branches.merge({ branch, user })

    expect(result.validationErrors).toEqual([])
    expect(result.merged.map(({ docID }) => docID)).toEqual([target.id, dependent.id])
  })

  for (const excludedFirst of [true, false]) {
    test(`should return blocked changes for a cycle with an unselected target created ${excludedFirst ? 'first' : 'last'}`, async ({
      payload,
    }) => {
      const user = await createBranchEditor({ payload })
      const collection = nativeValidationSlug
      await payload.create({ collection: branchesSlug, data: { name: branch }, user })
      const createDocument = () =>
        payload.create({
          branch,
          collection,
          data: { ...validData, title: 'Eligible target' },
          user,
        })
      const first = await createDocument()
      const earlierTarget = await createDocument()
      const laterTarget = await createDocument()
      const [excluded, second] = excludedFirst
        ? [earlierTarget, laterTarget]
        : [laterTarget, earlierTarget]

      await payload.update({
        id: first.id,
        branch,
        collection,
        data: {
          link: { type: 'internal', reference: { relationTo: collection, value: second.id } },
          related: excluded.id,
        },
        user,
      })
      await payload.update({
        id: second.id,
        branch,
        collection,
        data: {
          link: { type: 'internal', reference: { relationTo: collection, value: first.id } },
        },
        user,
      })
      const { docs: selected } = await payload.find({
        collection: branchChangesSlug,
        depth: 0,
        pagination: false,
        where: {
          and: [{ branch: { equals: branch } }, { 'doc.value': { in: [first.id, second.id] } }],
        },
        overrideAccess: true,
      })
      expect(selected).toHaveLength(2)
      const options = { branch, changes: selected.map(({ id }) => id), user }
      const preview = await payload.branches.merge({ ...options, dryRun: true })
      expect(preview.canMerge).toBe(false)
      expect(preview.blocked.map(({ docID }) => docID)).toEqual(
        expect.arrayContaining([first.id, second.id]),
      )

      const result = await payload.branches.merge(options)
      expect(result).toMatchObject({ blocked: preview.blocked, canMerge: false, merged: [] })
    })
  }

  test('should report both documents in a filtered dependency cycle during preview', async ({
    payload,
  }) => {
    const { dependent, target, user } = await prepareRelatedDocuments({ payload })
    await payload.update({
      id: target.id,
      branch,
      collection: nativeValidationSlug,
      data: {
        link: {
          type: 'internal',
          reference: { relationTo: nativeValidationSlug, value: dependent.id },
        },
      },
      user,
    })

    const preview = await payload.branches.merge({
      branch,
      dryRun: true,
      user,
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
    const user = await createBranchEditor({ payload })
    const collection = nativeValidationSlug
    await payload.create({ collection: branchesSlug, data: { name: branch }, user })
    const target = await payload.create({
      collection,
      data: { ...validData, title: 'Eligible target' },
      user,
    })
    const owner = await payload.create({ branch, collection, data: validData, user })
    await payload.update({
      id: owner.id,
      branch,
      collection,
      locale: 'fr',
      data: { translatedContent: { links: [{ id: 'node-id', target: target.id }] } },
      user,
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
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      expect(preview.validationErrors).toEqual([])
      const result = await payload.branches.merge({ branch, user })
      expect(result.merged.map(({ docID }) => docID)).toEqual([owner.id])
      expect(operations).toEqual(new Set(['create', 'validate']))
    } finally {
      field.filterOptions = previousFilter
    }
  })
})
