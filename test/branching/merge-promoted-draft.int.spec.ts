import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import {
  branch,
  createTranslatedDraft,
  previewDraftWithPreparedBlockName,
  readPromotedDraft,
} from './promotedDraft.js'

test.suite(
  'Promoting a newer translated draft',
  { config: './merge-relationships.config.ts' },
  () => {
    test('should preview and promote a valid draft when the older translation no longer passes its filter', async ({
      payload,
    }) => {
      const { publishedTarget, user } = await createTranslatedDraft({ payload })
      await payload.update({
        id: publishedTarget.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
        user,
      })

      const preview = await payload.branches.merge({ branch, dryRun: true, user })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)
      expect((await payload.branches.merge({ branch, user })).merged).toHaveLength(1)
    })

    test('should preserve the latest draft and keep its earlier publication out of public reads', async ({
      payload,
    }) => {
      const { draftTarget, publicDoc, read, result, storedDoc } = await readPromotedDraft({
        payload,
      })

      const latestDraft = await payload.findByID({ ...read, draft: true, overrideAccess: true })
      expect(latestDraft).toMatchObject({ _status: 'draft', layout: [{ target: draftTarget.id }] })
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

      const result = await payload.branches.merge({ branch, req })

      expect(result.merged).toHaveLength(1)
    })
  },
)
