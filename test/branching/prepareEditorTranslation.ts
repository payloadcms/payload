import type { Payload } from 'payload'

import { nativeValidationSlug } from './getNativeValidationConfig.js'
import { branchesSlug, translatedEditorOwnersSlug, translatedLinkBlockSlug } from './shared.js'
import { createTrustedPayload } from './trustedPayload.js'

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
  const trusted = createTrustedPayload(payload)
  const target = await trusted.create({
    collection: nativeValidationSlug,
    data: {
      items: [{ label: 'Item' }],
      layout: [{ blockType: 'text', label: 'Block' }],
      link: { type: 'custom', url: 'https://example.com' },
      title: 'Eligible target',
    },
  })
  await trusted.create({ collection: branchesSlug, data: { name: branch } })
  const englishOwner = await trusted.create({
    branch,
    collection,
    data: { [editorField]: editorContent({}) },
  })
  const owner = await trusted.update({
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
  })

  return { branch, collection, owner, target, trusted }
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
