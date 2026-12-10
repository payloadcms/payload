import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { prepareEditorTranslation } from './prepareEditorTranslation.js'

test.suite(
  'Merge translations inside a shared Lexical editor',
  { config: './merge-relationships.config.ts' },
  () => {
    test('should validate both a block and a translated relationship computed by a custom Lexical feature', async ({
      payload,
    }) => {
      const { branch, collection, owner, target, user } = await prepareEditorTranslation({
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
      await payload.update({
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
        user,
      })

      expect(
        (await payload.branches.merge({ branch, dryRun: true, user })).validationErrors,
      ).toEqual([])
      await payload.update({
        id: target.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
        user,
      })

      const preview = await payload.branches.merge({ branch, dryRun: true, user })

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
      const { branch, collection, owner, target, user } = await prepareEditorTranslation({
        payload,
      })
      await payload.update({
        id: owner.id,
        branch,
        collection,
        data: { customContent: { references: { fr: target.id } } },
        user,
      })

      expect(
        (await payload.branches.merge({ branch, dryRun: true, user })).validationErrors,
      ).toEqual([])
      await payload.update({
        id: target.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
        user,
      })
      const preview = await payload.branches.merge({ branch, dryRun: true, user })
      expect(preview.validationErrors).toContainEqual(
        expect.objectContaining({
          docID: owner.id,
          locale: 'fr',
          path: 'data.customContent.target',
        }),
      )
    })

    test('should preserve the French block relationship returned by a detached editor reader on promotion', async ({
      payload,
    }) => {
      const { branch, collection, owner, target, user } = await prepareEditorTranslation({
        editorField: 'detachedContent',
        payload,
      })

      expect(
        (await payload.branches.merge({ branch, dryRun: true, user })).validationErrors,
      ).toEqual([])
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)

      const main = await payload.findByID({
        id: owner.id,
        collection,
        depth: 0,
        fallbackLocale: false,
        locale: 'fr',
        user,
      })
      expect(main.detachedContent?.root.children[0]).toMatchObject({
        fields: { target: target.id },
      })
    })

    for (const editorField of ['content', 'detachedContent'] as const) {
      test(`should report only the ineligible French block relationship in ${editorField} in preview`, async ({
        payload,
      }) => {
        const { branch, owner, target, user } = await prepareEditorTranslation({
          editorField,
          payload,
        })

        await payload.update({
          id: target.id,
          collection: nativeValidationSlug,
          data: { title: 'Ineligible target' },
          user,
        })

        const preview = await payload.branches.merge({ branch, dryRun: true, user })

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
        const { branch, collection, owner, target, user } = await prepareEditorTranslation({
          editorField,
          payload,
        })

        expect(
          (await payload.branches.merge({ branch, dryRun: true, user })).validationErrors,
        ).toEqual([])
        await expect(
          payload.branches.merge({
            branch,
            onProgress: async (_, req) => {
              await payload.update({
                id: target.id,
                branch: false,
                collection: nativeValidationSlug,
                data: { title: 'Ineligible target' },
                req,
              })
            },
            user,
          }),
        ).rejects.toMatchObject({
          name: 'ValidationError',
          data: {
            errors: [expect.objectContaining({ locale: 'fr', path: `${editorField}.target` })],
          },
        })

        const main = await payload.findByID({ id: owner.id, collection, disableErrors: true, user })
        const source = await payload.findByID({
          id: owner.id,
          branch,
          collection,
          depth: 0,
          fallbackLocale: false,
          locale: 'fr',
          user,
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
      const { branch, collection, owner, target, user } = await prepareEditorTranslation({
        payload,
      })
      // A previous editor stored children by key. The Lexical node reader expects an array.
      const sharedContent = {
        root: { children: { intro: { type: 'text', text: 'Archived introduction' } } },
      }
      await payload.update({
        id: owner.id,
        branch,
        collection,
        data: { sharedContent },
        user,
      })

      expect(
        (await payload.branches.merge({ branch, dryRun: true, user })).validationErrors,
      ).toEqual([])
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)

      const main = await payload.findByID({
        id: owner.id,
        collection,
        depth: 0,
        fallbackLocale: false,
        locale: 'fr',
        user,
      })

      expect(main.sharedContent).toEqual(sharedContent)
      expect(main.content?.root.children[0]).toMatchObject({ fields: { target: target.id } })
    })
  },
)
