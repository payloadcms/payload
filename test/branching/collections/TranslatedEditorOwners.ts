import type { CollectionConfig } from 'payload'

import {
  BlocksFeature,
  createNode,
  createServerFeature,
  lexicalEditor,
  LinkFeature,
} from '@payloadcms/richtext-lexical'
import { ParagraphNode } from '@payloadcms/richtext-lexical/lexical'

import { translatedEditorOwnersSlug, translatedLinkBlockSlug } from '../shared.js'

const ParagraphTargetFeature = createServerFeature({
  feature: ({ config }) => ({
    nodes: [
      createNode({
        getSubFields: () =>
          config.blocks!.find(({ slug }) => slug === translatedLinkBlockSlug)!.fields,
        getSubFieldsData: ({ node }) => ({ target: (node as { references?: unknown }).references }),
        node: ParagraphNode,
      }),
    ],
  }),
  key: 'paragraphTarget',
})

const translatedBlockEditor = lexicalEditor({
  features: [BlocksFeature({ blocks: [translatedLinkBlockSlug] }), ParagraphTargetFeature()],
})

export const TranslatedEditorOwners: CollectionConfig = {
  slug: translatedEditorOwnersSlug,
  fields: [
    {
      name: 'content',
      type: 'richText',
      editor: translatedBlockEditor,
    },
    {
      name: 'detachedContent',
      type: 'richText',
      editor: (args) => {
        const editor = translatedBlockEditor(args)

        return {
          ...editor,
          *getStoredSubFields(args) {
            for (const node of editor.getStoredSubFields!(args)) {
              yield { data: structuredClone(node.data), fields: node.fields }
            }
          },
        }
      },
    },
    {
      name: 'sharedContent',
      type: 'richText',
      editor: lexicalEditor({ features: [LinkFeature()] }),
    },
    {
      name: 'customContent',
      type: 'richText',
      editor: () => ({
        CellComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalCell',
        FieldComponent: '@payloadcms/richtext-lexical/rsc#RscEntryLexicalField',
        *getStoredSubFields({ req, value }) {
          if (value?.references) {
            yield {
              data: { target: { ...value.references } },
              fields: req.payload.blocks[translatedLinkBlockSlug]!.fields,
            }
          }
        },
        validate: () => true,
      }),
    },
  ],
}
