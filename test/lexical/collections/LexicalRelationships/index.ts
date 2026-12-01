import type { CollectionConfig } from 'payload'

import {
  defaultEditorFeatures,
  FixedToolbarFeature,
  lexicalEditor,
  RelationshipFeature,
  UploadFeature,
} from '@payloadcms/richtext-lexical'

import { lexicalRelationshipFieldsSlug } from '../../slugs.js'

export const LexicalRelationshipsFields: CollectionConfig = {
  slug: lexicalRelationshipFieldsSlug,
  access: {
    read: () => true,
  },
  versions: { drafts: true },
  fields: [
    {
      name: 'richText',
      type: 'richText',
      editor: lexicalEditor({
        interfaceName: 'LexicalRelationshipsRichTextNodes',
        features: [
          ...defaultEditorFeatures,
          RelationshipFeature({
            enabledCollections: ['array-fields'],
          }),
          UploadFeature({
            enabledCollections: ['uploads'],
          }),
        ],
      }),
    },
    {
      name: 'richText2',
      type: 'richText',
      editor: lexicalEditor({
        interfaceName: 'LexicalRelationshipsRichText2Nodes',
        features: [...defaultEditorFeatures, RelationshipFeature(), FixedToolbarFeature()],
      }),
    },
    {
      name: 'richText3',
      type: 'richText',
      editor: lexicalEditor({
        interfaceName: 'LexicalRelationshipsRichText3Nodes',
        features: [
          ...defaultEditorFeatures,
          UploadFeature({
            disabledCollections: ['uploads'],
          }),
        ],
      }),
    },
    {
      name: 'richTextLocalized',
      type: 'richText',
      localized: true,
      editor: lexicalEditor({
        interfaceName: 'LexicalRelationshipsRichTextLocalizedNodes',
        features: [
          ...defaultEditorFeatures,
          RelationshipFeature({
            enabledCollections: ['array-fields'],
          }),
          UploadFeature({
            enabledCollections: ['uploads'],
          }),
        ],
      }),
    },
  ],
}
