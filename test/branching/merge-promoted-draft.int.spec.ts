import type { Payload } from 'payload'

import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { nativeValidationSlug } from './native-validation.config.js'
import { branchesSlug, translatedDraftBlockOwnersSlug, translatedLinkBlockSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

const branch = 'Promote latest draft'
const collection = translatedDraftBlockOwnersSlug

async function createTranslatedDraft({ payload }: { payload: Payload }) {
  const trusted = createTrustedPayload(payload)
  const targetData = {
    title: 'Eligible target',
    items: [{ label: 'Item' }],
    layout: [{ blockType: 'text' as const, label: 'Block' }],
    link: { type: 'custom' as const, url: 'https://example.com' },
  }
  const publishedTarget = await trusted.create({
    collection: nativeValidationSlug,
    data: targetData,
  })
  const draftTarget = await trusted.create({ collection: nativeValidationSlug, data: targetData })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const owner = await trusted.create({
    branch,
    collection,
    data: { _status: 'published', layout: [{ blockType: translatedLinkBlockSlug }] },
  })
  await trusted.update({
    id: owner.id,
    branch,
    collection,
    data: { _status: 'published', layout: [{ ...owner.layout[0], target: publishedTarget.id }] },
    locale: 'fr',
  })
  await trusted.update({
    id: owner.id,
    branch,
    collection,
    data: { _status: 'draft', layout: [{ ...owner.layout[0], target: draftTarget.id }] },
    draft: true,
    locale: 'fr',
  })
  return { draftTarget, owner, publishedTarget, trusted }
}

test.suite(
  'Promoting a newer translated draft',
  { config: './native-validation.config.ts' },
  () => {
    test('should preserve the latest translated relationship in the promoted draft', async ({
      payload,
    }) => {
      const { draftTarget, owner, trusted } = await createTranslatedDraft({ payload })

      const result = await trusted.branches.merge({ branch })

      expect(result.merged).toHaveLength(1)
      const merged = await trusted.findByID({
        id: owner.id,
        branch: 'main',
        collection,
        depth: 0,
        draft: true,
        fallbackLocale: false,
        locale: 'fr',
      })
      expect(merged._status).toBe('draft')
      expect(merged.layout[0].target).toBe(draftTarget.id)
    })

    test('should preview and promote a valid draft when the older translation no longer passes its filter', async ({
      payload,
    }) => {
      const { publishedTarget, trusted } = await createTranslatedDraft({ payload })
      await trusted.update({
        id: publishedTarget.id,
        collection: nativeValidationSlug,
        data: { title: 'Ineligible target' },
      })

      const preview = await trusted.branches.merge({ branch, dryRun: true })

      expect(preview.validationErrors).toEqual([])
      expect(preview.canMerge).toBe(true)
      expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
    })
  },
)
