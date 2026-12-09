import type { Payload } from 'payload'

import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './native-validation.config.js'
import { branchesSlug, translatedEditorOwnersSlug, translatedLinkBlockSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Translated editor blocks'
const collection = translatedEditorOwnersSlug

function getEditor({ name, payload }: { name: string; payload: Payload }) {
  const field = payload.collections[collection]!.config.fields.find(
    (field) => 'name' in field && field.name === name,
  )
  if (field?.type !== 'richText' || !field.editor || typeof field.editor === 'function') {
    throw new Error('Missing configured editor')
  }
  return field.editor
}

function readDetachedNodeFields({ payload }: { payload: Payload }) {
  const editor = getEditor({ name: 'content', payload })
  const read = editor.getStoredSubFields!
  vi.spyOn(editor, 'getStoredSubFields').mockImplementation(function* (args) {
    for (const node of read(args)) {
      yield { fields: node.fields, data: structuredClone(node.data) }
    }
  })
}

function editorContent<
  T extends {
    polymorphicTarget?: { relationTo: typeof nativeValidationSlug; value: number | string }
    target?: number | string
  },
>(fields: T) {
  const block = {
    type: 'block',
    fields: { id: '66685716795f191f08367b1a', blockType: translatedLinkBlockSlug, ...fields },
    format: '',
    version: 2,
  } as const

  return {
    root: {
      children: [block],
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      type: 'root' as const,
      version: 1,
    },
  }
}

async function prepareEditorTranslation({
  payload,
  makeTargetIneligible = false,
}: {
  makeTargetIneligible?: boolean
  payload: Payload
}) {
  const trusted = createTrustedPayload(payload)
  const target = await trusted.create({
    collection: nativeValidationSlug,
    data: {
      title: 'Eligible target',
      link: { type: 'custom', url: 'https://example.com' },
      items: [{ label: 'Item' }],
      layout: [{ blockType: 'text', label: 'Block' }],
    },
  })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const owner = await trusted.create({
    branch,
    collection,
    data: { content: editorContent({}) },
  })
  await trusted.update({
    id: owner.id,
    branch,
    collection,
    data: { content: editorContent({ target: target.id }) },
    locale: 'fr',
  })

  if (makeTargetIneligible) {
    await trusted.update({
      id: target.id,
      collection: nativeValidationSlug,
      data: { title: 'Ineligible target' },
    })
  }

  return { owner, target, trusted }
}

test.suite(
  'Merge translations inside a shared Lexical editor',
  { config: './native-validation.config.ts' },
  () => {
    test.afterEach(() => vi.restoreAllMocks())

    test('should validate a translated relationship computed by a custom Lexical feature', async ({
      payload,
    }) => {
      const { target, trusted, owner } = await prepareEditorTranslation({ payload })
      const node = {
        children: [],
        direction: null,
        format: '' as const,
        indent: 0,
        type: 'paragraph',
        version: 1,
        references: { fr: target.id },
      }
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        data: {
          content: {
            root: {
              children: [node],
              direction: null,
              format: '',
              indent: 0,
              type: 'root',
              version: 1,
            },
          },
        },
      })
      readDetachedNodeFields({ payload })
      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      await trusted.update({
        id: target.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
      })
      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toContainEqual(
        expect.objectContaining({ locale: 'fr', path: 'data.content.target' }),
      )
    })

    test('should validate the French target exposed by an opaque editor reader', async ({
      payload,
    }) => {
      const { target, trusted, owner } = await prepareEditorTranslation({ payload })
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        data: { customContent: { references: { fr: target.id } } },
      })

      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      await trusted.update({
        id: target.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
      })
      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toContainEqual(
        expect.objectContaining({ locale: 'fr', path: 'data.customContent.target' }),
      )
    })

    test('should promote a valid translation when the editor reader returns fresh field data', async ({
      payload,
    }) => {
      const { owner, target, trusted } = await prepareEditorTranslation({ payload })
      readDetachedNodeFields({ payload })

      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
      const main = await trusted.findByID({
        id: owner.id,
        collection,
        depth: 0,
        fallbackLocale: false,
        locale: 'fr',
      })
      expect(main.content?.root.children[0]).toMatchObject({ fields: { target: target.id } })
    })

    test('should reject only the invalid French target when the editor reader returns fresh field data', async ({
      payload,
    }) => {
      const { owner, trusted } = await prepareEditorTranslation({
        payload,
        makeTargetIneligible: true,
      })
      readDetachedNodeFields({ payload })

      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toEqual([
        expect.objectContaining({ docID: owner.id, locale: 'fr', path: 'data.content.target' }),
      ])
      vi.spyOn(payload.config.branching, 'validate').mockResolvedValue({ valid: true, errors: [] })
      await expect(trusted.branches.merge({ branch })).rejects.toMatchObject({
        name: 'ValidationError',
        data: { errors: [expect.objectContaining({ locale: 'fr', path: 'content.target' })] },
      })
    })

    test('should skip the shared editor reader when validating translated fields elsewhere', async ({
      payload,
    }) => {
      const { owner, trusted } = await prepareEditorTranslation({ payload })
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        data: {
          sharedContent: {
            root: {
              children: [],
              direction: null,
              format: '',
              indent: 0,
              type: 'root',
              version: 1,
            },
          },
        },
      })
      const editor = getEditor({ name: 'sharedContent', payload })
      const reader = vi.spyOn(editor, 'getStoredSubFields')
      const containers = vi.spyOn(editor, 'getStoredSubFieldContainers')

      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
      expect(reader).not.toHaveBeenCalled()
      expect(containers).not.toHaveBeenCalled()
    })

    test('should preserve a valid translated block relationship on promotion', async ({
      payload,
    }) => {
      const { owner, target, trusted } = await prepareEditorTranslation({ payload })

      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toEqual([])
      expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)

      const main = await trusted.findByID({
        id: owner.id,
        collection,
        depth: 0,
        fallbackLocale: false,
        locale: 'fr',
      })
      expect(main.content?.root.children[0]).toMatchObject({ fields: { target: target.id } })
    })

    test('should report an ineligible translated block relationship in preview', async ({
      payload,
    }) => {
      const { owner, trusted } = await prepareEditorTranslation({
        payload,
        makeTargetIneligible: true,
      })
      const preview = await trusted.branches.merge({ branch, dryRun: true })

      expect(preview.validationErrors).toContainEqual(
        expect.objectContaining({ docID: owner.id, locale: 'fr', path: 'data.content.target' }),
      )
    })

    test('should validate a copied candidate with a translated polymorphic editor relationship', async ({
      payload,
    }) => {
      const { owner, target, trusted } = await prepareEditorTranslation({ payload })
      const polymorphicTarget = { relationTo: nativeValidationSlug, value: target.id } as const
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        data: { content: editorContent({ polymorphicTarget }) },
        locale: 'fr',
      })

      const validate = payload.config.branching.validate
      readDetachedNodeFields({ payload })
      vi.spyOn(payload.config.branching, 'validate').mockImplementation((args) =>
        validate({ ...args, candidates: structuredClone(args.candidates) }),
      )

      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      await trusted.update({
        id: target.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
      })
      const preview = await trusted.branches.merge({ branch, dryRun: true })
      expect(preview.validationErrors).toContainEqual(
        expect.objectContaining({
          docID: owner.id,
          locale: 'fr',
          path: 'data.content.polymorphicTarget',
        }),
      )
    })

    test('should reject an ineligible translated block relationship during promotion', async ({
      payload,
    }) => {
      const { trusted } = await prepareEditorTranslation({ payload, makeTargetIneligible: true })
      vi.spyOn(payload.config.branching, 'validate').mockResolvedValue({ valid: true, errors: [] })

      await expect(trusted.branches.merge({ branch })).rejects.toMatchObject({
        name: 'ValidationError',
        data: {
          errors: expect.arrayContaining([
            expect.objectContaining({ locale: 'fr', path: 'content.target' }),
          ]),
        },
      })
    })
  },
)
