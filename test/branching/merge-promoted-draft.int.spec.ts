import type { Payload, RelationshipField } from 'payload'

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

    for (const disableTransactions of [false, true]) {
      test(`should keep an earlier branch publication out of public reads${disableTransactions ? ' without transactions' : ''}`, async ({
        payload,
      }) => {
        const { draftTarget, owner, trusted } = await createTranslatedDraft({ payload })
        const beginTransaction = payload.db.beginTransaction
        if (disableTransactions) {
          payload.db.beginTransaction = () => Promise.resolve(null)
        }
        try {
          expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
          const read = {
            id: owner.id,
            branch: 'main',
            collection,
            depth: 0,
            draft: false,
            fallbackLocale: false as const,
            locale: 'fr',
          }
          expect(
            await payload.findByID({ ...read, disableErrors: true, overrideAccess: false }),
          ).toBeNull()
          const stored = await trusted.findByID(read)
          expect(stored._status).toBe('draft')
          expect(stored.layout[0].target).toBe(draftTarget.id)
        } finally {
          payload.db.beginTransaction = beginTransaction
        }
      })
    }

    test('should restore the branch publication and its newer draft after a failed promotion without transactions', async ({
      payload,
    }) => {
      const { draftTarget, owner, publishedTarget, trusted } = await createTranslatedDraft({
        payload,
      })
      const hooks = payload.collections[collection]!.config.hooks
      const afterChange = hooks.afterChange
      const beginTransaction = payload.db.beginTransaction
      payload.db.beginTransaction = () => Promise.resolve(null)
      hooks.afterChange = [
        ...afterChange,
        () => {
          throw new Error('Reject promoted draft')
        },
      ]
      try {
        await expect(trusted.branches.merge({ branch })).rejects.toThrow('Reject promoted draft')
        const read = { id: owner.id, branch, collection, depth: 0, locale: 'fr' }
        expect((await trusted.findByID({ ...read, draft: false })).layout[0].target).toBe(
          publishedTarget.id,
        )
        expect((await trusted.findByID({ ...read, draft: true })).layout[0].target).toBe(
          draftTarget.id,
        )
        expect(await trusted.findByID({ ...read, branch: 'main', disableErrors: true })).toBeNull()
      } finally {
        hooks.afterChange = afterChange
        payload.db.beginTransaction = beginTransaction
      }
    })

    for (const mode of ['native', 'delegated'] as const) {
      test(`should validate the latest translated draft relationship with the prepared block name in ${mode} preview`, async ({
        payload,
      }) => {
        const { trusted } = await createTranslatedDraft({ payload })
        const hooks = payload.collections[collection]!.config.hooks
        const target = payload.blocks[translatedLinkBlockSlug]!.fields.find(
          (field): field is RelationshipField =>
            field.type === 'relationship' && field.name === 'target',
        )!
        const validate = payload.config.branching.validate
        if (mode === 'delegated') {
          payload.config.branching.validate = (args) =>
            validate({
              ...args,
              candidates: args.candidates.map((candidate) => ({ ...candidate })),
            })
        }
        const filterOptions = target.filterOptions
        const beforeChange = hooks.beforeChange
        try {
          hooks.beforeChange = [
            ...beforeChange,
            ({ data }) => ({
              ...data,
              layout: data.layout.map((row: Record<string, unknown>) => ({
                ...row,
                blockName: 'Prepared name',
              })),
            }),
          ]
          target.filterOptions = ({ siblingData }) => siblingData.blockName === 'Prepared name'

          const preview = await trusted.branches.merge({ branch, dryRun: true })

          expect(preview.validationErrors).toEqual([])
          expect((await trusted.branches.merge({ branch })).merged).toHaveLength(1)
        } finally {
          payload.config.branching.validate = validate
          target.filterOptions = filterOptions
          hooks.beforeChange = beforeChange
        }
      })
    }
  },
)
