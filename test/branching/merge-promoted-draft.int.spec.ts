import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import {
  branch,
  collection,
  createTranslatedDraft,
  previewDraftWithPreparedBlockName,
  readPromotedDraft,
} from './promotedDraft.js'

test.suite(
  'Promoting a newer translated draft',
  { config: './native-validation.config.ts' },
  () => {
    test('should preserve the latest translated relationship in the promoted draft', async ({
      payload,
    }) => {
      const { draftTarget, owner } = await createTranslatedDraft({ payload })

      const result = await payload.branches.merge({ branch, overrideAccess: true })

      expect(result.merged).toHaveLength(1)
      const merged = await payload.findByID({
        id: owner.id,
        branch: 'main',
        collection,
        depth: 0,
        draft: true,
        fallbackLocale: false,
        locale: 'fr',
        overrideAccess: true,
      })
      expect(merged._status).toBe('draft')
      expect(merged.layout[0].target).toBe(draftTarget.id)
    })

    test('should preview and promote a valid draft when the older translation no longer passes its filter', async ({
      payload,
    }) => {
      const { publishedTarget } = await createTranslatedDraft({ payload })
      await payload.update({
        id: publishedTarget.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
        overrideAccess: true,
      })

      const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)
      expect((await payload.branches.merge({ branch, overrideAccess: true })).merged).toHaveLength(
        1,
      )
    })

    test('should keep an earlier branch publication out of public reads', async ({ payload }) => {
      const { draftTarget, publicDoc, result, storedDoc } = await readPromotedDraft({ payload })

      expect(result.merged).toHaveLength(1)
      expect(publicDoc).toBeNull()
      expect(storedDoc).toMatchObject({ _status: 'draft', layout: [{ target: draftTarget.id }] })
    })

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

      const result = await payload.branches.merge({ branch, overrideAccess: true, req })

      expect(result.merged).toHaveLength(1)
    })
  },
)
