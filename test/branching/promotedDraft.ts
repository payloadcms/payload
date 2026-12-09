import type { Payload } from 'payload'

import { createPayloadRequest } from 'payload'

import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { branchesSlug, translatedDraftBlockOwnersSlug, translatedLinkBlockSlug } from './shared.js'

export const branch = 'Promote latest draft'
export const collection = translatedDraftBlockOwnersSlug

export async function createTranslatedDraft({ payload }: { payload: Payload }) {
  const targetData = {
    title: 'Eligible target',
    items: [{ label: 'Item' }],
    layout: [{ blockType: 'text' as const, label: 'Block' }],
    link: { type: 'custom' as const, url: 'https://example.com' },
  }
  const publishedTarget = await payload.create({
    collection: nativeValidationSlug,
    overrideAccess: true,
    data: targetData,
  })
  const draftTarget = await payload.create({
    collection: nativeValidationSlug,
    data: targetData,
    overrideAccess: true,
  })
  await payload.create({ collection: branchesSlug, data: { name: branch }, overrideAccess: true })
  const owner = await payload.create({
    branch,
    collection,
    overrideAccess: true,
    data: { _status: 'published', layout: [{ blockType: translatedLinkBlockSlug }] },
  })
  await payload.update({
    id: owner.id,
    branch,
    collection,
    overrideAccess: true,
    data: { _status: 'published', layout: [{ ...owner.layout[0], target: publishedTarget.id }] },
    locale: 'fr',
  })
  await payload.update({
    id: owner.id,
    branch,
    collection,
    overrideAccess: true,
    data: { _status: 'draft', layout: [{ ...owner.layout[0], target: draftTarget.id }] },
    draft: true,
    locale: 'fr',
  })
  return { draftTarget, owner, publishedTarget }
}

export async function readPromotedDraft({ payload }: { payload: Payload }) {
  const { draftTarget, owner } = await createTranslatedDraft({ payload })

  const result = await payload.branches.merge({ branch, overrideAccess: true })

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

  return { draftTarget, publicDoc, result, storedDoc }
}

export async function previewDraftWithPreparedBlockName({ payload }: { payload: Payload }) {
  const { draftTarget, owner } = await createTranslatedDraft({ payload })
  await payload.update({
    id: draftTarget.id,
    collection: nativeValidationSlug,
    data: { title: 'Prepared name' },
    overrideAccess: true,
  })

  const unprepared = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true })

  const req = await createPayloadRequest({
    context: { promotionBlockName: 'Prepared name' },
    payload,
  })
  const preview = await payload.branches.merge({ branch, dryRun: true, overrideAccess: true, req })

  return { owner, preview, req, unprepared }
}
