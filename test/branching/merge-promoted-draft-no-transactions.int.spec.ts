import { createPayloadRequest } from 'payload'
import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { branch, collection, createTranslatedDraft, readPromotedDraft } from './promotedDraft.js'

test.suite(
  'Promoting a translated draft without transactions',
  {
    config: './native-validation-no-transactions.config.ts',
    db: (adapter) => ['mongodb', 'postgres', 'sqlite'].includes(adapter),
  },
  () => {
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
