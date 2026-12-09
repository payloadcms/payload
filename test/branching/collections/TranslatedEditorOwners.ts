import type { CollectionConfig } from 'payload'

import { BlocksFeature, lexicalEditor, LinkFeature } from '@payloadcms/richtext-lexical'

import { translatedEditorOwnersSlug, translatedLinkBlockSlug } from '../shared.js'

export const TranslatedEditorOwners: CollectionConfig = {
  slug: translatedEditorOwnersSlug,
  fields: [
    {
      name: 'content',
      type: 'richText',
      editor: lexicalEditor({
        features: [BlocksFeature({ blocks: [translatedLinkBlockSlug] })],
      }),
    },
    {
      name: 'sharedContent',
      type: 'richText',
      editor: lexicalEditor({ features: [LinkFeature()] }),
    },
  ],
}
