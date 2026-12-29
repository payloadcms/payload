import type { Payload } from 'payload'

import { createPayloadRequest } from 'payload'

import { createBranchEditor } from './createBranchEditor.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { branchesSlug, translatedDraftBlockOwnersSlug, translatedLinkBlockSlug } from './shared.js'

export const branch = 'Promote latest draft'
export const collection = translatedDraftBlockOwnersSlug

export async function createTranslatedDraft({ payload }: { payload: Payload }) {
  const user = await createBranchEditor({ payload })
  const targetData = {
    title: 'Eligible target',
    items: [{ label: 'Item' }],
    layout: [{ blockType: 'text' as const, label: 'Block' }],
    link: { type: 'custom' as const, url: 'https://example.com' },
  }
  const publishedTarget = await payload.create({
    collection: nativeValidationSlug,
    user,
    data: targetData,
  })
  const draftTarget = await payload.create({
    collection: nativeValidationSlug,
    data: targetData,
    user,
  })
  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const owner = await payload.create({
    branch,
    collection,
    user,
    data: { _status: 'published', layout: [{ blockType: translatedLinkBlockSlug }] },
  })
  await payload.update({
    id: owner.id,
    branch,
    collection,
    user,
    data: { _status: 'published', layout: [{ ...owner.layout[0], target: publishedTarget.id }] },
    locale: 'fr',
  })
  await payload.update({
    id: owner.id,
    branch,
    collection,
    user,
    data: { _status: 'draft', layout: [{ ...owner.layout[0], target: draftTarget.id }] },
    draft: true,
    locale: 'fr',
  })
  return { draftTarget, owner, publishedTarget, user }
}

export async function readPromotedDraft({ payload }: { payload: Payload }) {
  const { draftTarget, owner, user } = await createTranslatedDraft({ payload })

  const result = await payload.branches.merge({ branch, user })

  const read = {
    id: owner.id,
    branch: 'main',
    collection,
    depth: 0,
    draft: false,
    fallbackLocale: false as const,
    locale: 'fr',
  }
  const publicDoc = await payload.findByID({ ...read, disableErrors: true, overrideAccess: false })
  const storedDoc = await payload.findByID({ ...read, overrideAccess: true })

  return { draftTarget, publicDoc, read, result, storedDoc }
}

export async function previewDraftWithPreparedBlockName({ payload }: { payload: Payload }) {
  const { draftTarget, owner, user } = await createTranslatedDraft({ payload })
  await payload.update({
    id: draftTarget.id,
    collection: nativeValidationSlug,
    data: { title: 'Prepared name' },
    user,
  })

  const unprepared = await payload.branches.merge({ branch, dryRun: true, user })

  const req = await createPayloadRequest({
    context: { promotionBlockName: 'Prepared name' },
    payload,
    user,
  })
  const preview = await payload.branches.merge({ branch, dryRun: true, req })

  return { owner, preview, req, unprepared }
}
