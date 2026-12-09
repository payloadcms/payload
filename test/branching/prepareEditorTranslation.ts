import type { Payload } from 'payload'

import { createBranchEditor } from './createBranchEditor.js'
import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { branchesSlug, translatedEditorOwnersSlug, translatedLinkBlockSlug } from './shared.js'

export async function prepareEditorTranslation({
  editorField = 'content',
  payload,
  relationshipField = 'target',
}: {
  editorField?: 'content' | 'detachedContent'
  payload: Payload
  relationshipField?: 'polymorphicTarget' | 'target'
}) {
  const branch = 'Translated editor blocks'
  const collection = translatedEditorOwnersSlug
  const user = await createBranchEditor({ payload })
  const target = await payload.create({
    collection: nativeValidationSlug,
    data: {
      items: [{ label: 'Item' }],
      layout: [{ blockType: 'text', label: 'Block' }],
      link: { type: 'custom', url: 'https://example.com' },
      title: 'Eligible target',
    },
    user,
  })
  await payload.create({ collection: branchesSlug, data: { name: branch }, user })
  const englishOwner = await payload.create({
    branch,
    collection,
    data: { [editorField]: editorContent({}) },
    user,
  })
  const owner = await payload.update({
    id: englishOwner.id,
    branch,
    collection,
    data: {
      [editorField]: editorContent({
        [relationshipField]:
          relationshipField === 'target'
            ? target.id
            : { relationTo: nativeValidationSlug, value: target.id },
      }),
    },
    depth: 0,
    locale: 'fr',
    user,
  })

  return { branch, collection, owner, target, user }
}

function editorContent(fields: {
  polymorphicTarget?: { relationTo: typeof nativeValidationSlug; value: number | string }
  target?: number | string
}) {
  const block = {
    type: 'block',
    fields: { id: '66685716795f191f08367b1a', blockType: translatedLinkBlockSlug, ...fields },
    format: '',
    version: 2,
  } as const

  return {
    root: {
      type: 'root' as const,
      children: [block],
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      version: 1,
    },
  }
}
