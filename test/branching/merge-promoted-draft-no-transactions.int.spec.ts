import { createPayloadRequest } from 'payload'
import { expect, vi } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { createBranchEditor } from './createBranchEditor.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { branch, collection, createTranslatedDraft, readPromotedDraft } from './promotedDraft.js'
import { branchesSlug } from './shared.js'

test.suite(
  'Promoting a translated draft without transactions',
  {
    config: './native-validation-no-transactions.config.ts',
    db: (adapter) => ['mongodb', 'postgres', 'sqlite'].includes(adapter),
  },
  () => {
    for (const conflict of ['translatedKey', 'uniqueKey'] as const) {
      test.options(
        `should keep a document off main when promoting it conflicts on ${conflict}`,
        { db: 'drizzle' },
        async ({ payload }) => {
          const user = await createBranchEditor({ payload })
          const options = { collection: nativeValidationSlug, user } as const
          const data = {
            title: 'Branch page',
            translatedKey: 'branch translation',
            uniqueKey: 'branch key',
            link: { type: 'custom', url: 'https://example.com' },
            items: [{ label: 'Item' }],
            layout: [{ blockType: 'text', label: 'Block' }],
          }

          await payload.create({ collection: branchesSlug, data: { name: branch }, user })
          const source = await payload.create({ ...options, branch, data })
          const other = await payload.create({
            ...options,
            data: {
              ...data,
              translatedKey: 'main translation',
              uniqueKey: 'main key',
              [conflict]: data[conflict],
            },
          })

          const updateOne = payload.db.updateOne.bind(payload.db)
          let isVisibleBeforeRecovery: boolean | undefined
          const observe = vi.spyOn(payload.db, 'updateOne').mockImplementation(async (args) => {
            try {
              return await updateOne(args)
            } catch (error) {
              if (args.collection === nativeValidationSlug && args.data._branch === 'main') {
                // Read through a separate request before the merge can restore the shadow.
                const visible = await payload.findByID({
                  ...options,
                  id: source.id,
                  branch: 'main',
                  disableErrors: true,
                })
                isVisibleBeforeRecovery = Boolean(visible)
              }
              throw error
            }
          })
          // Let the database enforce the conflict at promotion time.
          const validate = vi
            .spyOn(payload.config.branching, 'validate')
            .mockReturnValue({ errors: [], valid: true })
          try {
            await expect(payload.branches.merge({ branch, user })).rejects.toMatchObject({
              data: { errors: [expect.objectContaining({ message: 'Value must be unique' })] },
            })
          } finally {
            observe.mockRestore()
            validate.mockRestore()
          }

          expect(isVisibleBeforeRecovery).toBe(false)
          const retained = await payload.findByID({ ...options, id: source.id, branch })
          expect(retained).toMatchObject({
            translatedKey: data.translatedKey,
            uniqueKey: data.uniqueKey,
          })
          if (conflict === 'uniqueKey') {
            // A failed parent update must release the locale key it prepared on main.
            await payload.update({
              ...options,
              id: other.id,
              data: { translatedKey: data.translatedKey },
            })
          }
        },
      )
    }

    test('should keep an earlier branch publication out of public reads', async ({ payload }) => {
      const { draftTarget, publicDoc, result, storedDoc } = await readPromotedDraft({ payload })

      expect(result.merged).toHaveLength(1)
      expect(publicDoc).toBeNull()
      expect(storedDoc).toMatchObject({ _status: 'draft', layout: [{ target: draftTarget.id }] })
    })

    test('should restore the branch publication and its newer draft after a failed promotion', async ({
      payload,
    }) => {
      const { draftTarget, owner, publishedTarget, user } = await createTranslatedDraft({ payload })
      const req = await createPayloadRequest({
        context: { requirePromotionTransaction: true },
        payload,
        user,
      })

      await expect(payload.branches.merge({ branch, req })).rejects.toThrow(
        'Draft promotion requires a transaction',
      )

      const read = {
        id: owner.id,
        branch,
        collection,
        depth: 0,
        locale: 'fr',
      }
      const publication = await payload.findByID({ ...read, draft: false, user })
      const draft = await payload.findByID({ ...read, draft: true, overrideAccess: true })
      const main = await payload.findByID({
        ...read,
        branch: 'main',
        disableErrors: true,
        overrideAccess: true,
      })

      expect(publication._status).toBe('published')
      expect(publication.layout[0].target).toBe(publishedTarget.id)
      expect(draft._status).toBe('draft')
      expect(draft.layout[0].target).toBe(draftTarget.id)
      expect(main).toBeNull()
    })
  },
)
