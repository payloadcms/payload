import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { prepareEditorTranslation } from './prepareEditorTranslation.js'

test.suite(
  'Merge translations inside a shared Lexical editor',
  { config: './native-validation.config.ts' },
  () => {
    test('should validate both a block and a translated relationship computed by a custom Lexical feature', async ({
      payload,
    }) => {
      const { branch, collection, owner, target, trusted } = await prepareEditorTranslation({
        editorField: 'detachedContent',
        payload,
        relationshipField: 'polymorphicTarget',
      })
      const root = owner.detachedContent.root
      const node = {
        type: 'paragraph',
        children: [],
        direction: null,
        format: '' as const,
        indent: 0,
        references: { fr: target.id },
        version: 1,
      }
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        data: {
          detachedContent: {
            root: {
              ...root,
              children: [...root.children, node],
            },
          },
        },
        locale: 'fr',
      })

      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      await trusted.update({
        id: target.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
      })

      const preview = await trusted.branches.merge({ branch, dryRun: true })

      expect(preview.validationErrors).toHaveLength(2)
      for (const field of ['target', 'polymorphicTarget']) {
        expect(preview.validationErrors).toContainEqual(
          expect.objectContaining({
            docID: owner.id,
            locale: 'fr',
            path: `data.detachedContent.${field}`,
          }),
        )
      }
    })

    test('should validate the French target exposed by an opaque editor reader', async ({
      payload,
    }) => {
      const { branch, collection, owner, target, trusted } = await prepareEditorTranslation({
        payload,
      })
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
        expect.objectContaining({
          docID: owner.id,
          locale: 'fr',
          path: 'data.customContent.target',
        }),
      )
    })

    for (const editorField of ['content', 'detachedContent'] as const) {
      test(`should preserve the French block relationship in ${editorField} on promotion`, async ({
        payload,
      }) => {
        const { branch, collection, owner, target, trusted } = await prepareEditorTranslation({
          editorField,
          payload,
        })

        expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual(
          [],
        )
        expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)

        const main = await trusted.findByID({
          id: owner.id,
          collection,
          depth: 0,
          fallbackLocale: false,
          locale: 'fr',
        })
        expect(main[editorField]?.root.children[0]).toMatchObject({ fields: { target: target.id } })
      })

      test(`should report only the ineligible French block relationship in ${editorField} in preview`, async ({
        payload,
      }) => {
        const { branch, owner, target, trusted } = await prepareEditorTranslation({
          editorField,
          payload,
        })

        await trusted.update({
          id: target.id,
          collection: nativeValidationSlug,
          data: { title: 'Ineligible target' },
        })

        const preview = await trusted.branches.merge({ branch, dryRun: true })

        expect(preview.validationErrors).toEqual([
          expect.objectContaining({
            docID: owner.id,
            locale: 'fr',
            path: `data.${editorField}.target`,
          }),
        ])
      })

      test(`should reject the French block relationship in ${editorField} when its target changes during promotion`, async ({
        payload,
      }) => {
        const { branch, collection, owner, target, trusted } = await prepareEditorTranslation({
          editorField,
          payload,
        })

        expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual(
          [],
        )
        await expect(
          trusted.branches.merge({
            branch,
            onProgress: async (_, req) => {
              await trusted.update({
                id: target.id,
                branch: false,
                collection: nativeValidationSlug,
                data: { title: 'Ineligible target' },
                req,
              })
            },
          }),
        ).rejects.toMatchObject({
          name: 'ValidationError',
          data: {
            errors: [expect.objectContaining({ locale: 'fr', path: `${editorField}.target` })],
          },
        })

        const main = await trusted.findByID({ id: owner.id, collection, disableErrors: true })
        const source = await trusted.findByID({
          id: owner.id,
          branch,
          collection,
          depth: 0,
          fallbackLocale: false,
          locale: 'fr',
        })

        expect(main).toBeNull()
        expect(source[editorField]?.root.children[0]).toMatchObject({
          fields: { target: target.id },
        })
      })
    }

    test('should preserve shared editor content with keyed children when promoting a translated relationship', async ({
      payload,
    }) => {
      const { branch, collection, owner, target, trusted } = await prepareEditorTranslation({
        payload,
      })
      // A previous editor stored children by key. The Lexical node reader expects an array.
      const sharedContent = {
        root: { children: { intro: { type: 'text', text: 'Archived introduction' } } },
      }
      await trusted.update({
        id: owner.id,
        branch,
        collection,
        data: { sharedContent },
      })

      expect((await trusted.branches.merge({ branch, dryRun: true })).validationErrors).toEqual([])
      expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)

      const main = await trusted.findByID({
        id: owner.id,
        collection,
        depth: 0,
        fallbackLocale: false,
        locale: 'fr',
      })

      expect(main.sharedContent).toEqual(sharedContent)
      expect(main.content?.root.children[0]).toMatchObject({ fields: { target: target.id } })
    })
  },
)
