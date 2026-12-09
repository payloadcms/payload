import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { prepareEditorTranslation } from './prepareEditorTranslation.js'
import { branch, previewDraftWithPreparedBlockName } from './promotedDraft.js'

test.suite(
  'Delegated validation of translated relationships',
  { config: './native-validation-delegated.config.ts' },
  () => {
    test('should validate the latest translated draft relationship with the prepared block name', async ({
      payload,
    }) => {
      const { owner, preview, req, unprepared } = await previewDraftWithPreparedBlockName({
        payload,
      })

      expect(unprepared.validationErrors).toContainEqual(
        expect.objectContaining({ docID: owner.id, locale: 'fr', path: 'data.layout.0.target' }),
      )
      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)

      const result = await payload.branches.merge({ branch, req })

      expect(result.merged).toHaveLength(1)
    })

    test('should validate a copied candidate with a translated polymorphic editor relationship', async ({
      payload,
    }) => {
      const { branch, owner, target, user } = await prepareEditorTranslation({
        editorField: 'detachedContent',
        payload,
        relationshipField: 'polymorphicTarget',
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

      expect(preview.validationErrors).toEqual([
        expect.objectContaining({
          docID: owner.id,
          locale: 'fr',
          path: 'data.detachedContent.polymorphicTarget',
        }),
      ])
    })
  },
)
