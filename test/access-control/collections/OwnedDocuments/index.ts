import type {
  SerializedEditorState,
  SerializedLexicalNode,
} from '@payloadcms/richtext-lexical/lexical'
import type { CollectionConfig, FieldAccess } from 'payload'

import { BlocksFeature, createServerFeature, lexicalEditor } from '@payloadcms/richtext-lexical'

import { ownedDocumentsSlug, ownerOnlyTextPrefix } from '../../shared.js'

const isDocumentOwner: FieldAccess = ({ doc, req: { user } }) =>
  Boolean(user) && doc?.owner === user?.email

const isOwnerOnlyParagraph = (node: SerializedLexicalNode): boolean =>
  node.type === 'paragraph' &&
  'children' in node &&
  Array.isArray(node.children) &&
  node.children.some(
    (child: SerializedLexicalNode) =>
      'text' in child &&
      typeof child.text === 'string' &&
      child.text.startsWith(ownerOnlyTextPrefix),
  )

const OwnerOnlyParagraphsFeature = createServerFeature({
  feature: {
    hooks: {
      afterRead: [
        ({ originalDoc, req: { user }, value }) => {
          const editorState = value as null | SerializedEditorState | undefined

          if (!editorState?.root || (user && originalDoc?.owner === user.email)) {
            return value
          }

          return {
            ...editorState,
            root: {
              ...editorState.root,
              children: editorState.root.children.filter((node) => !isOwnerOnlyParagraph(node)),
            },
          }
        },
      ],
    },
  },
  key: 'ownerOnlyParagraphs',
})

export const OwnedDocuments: CollectionConfig = {
  slug: ownedDocumentsSlug,
  access: {
    create: () => true,
    read: () => true,
  },
  fields: [
    {
      name: 'owner',
      type: 'text',
      hooks: {
        beforeDuplicate: [({ req: { user } }) => user?.email],
      },
    },
    {
      name: 'ownerNotes',
      type: 'text',
      access: {
        read: isDocumentOwner,
      },
    },
    {
      name: 'details',
      type: 'group',
      access: {
        read: ({ req: { user } }) => Boolean(user),
      },
      fields: [
        {
          name: 'ownerNotes',
          type: 'text',
          access: {
            read: isDocumentOwner,
          },
        },
      ],
    },
    {
      name: 'content',
      type: 'richText',
      editor: lexicalEditor({
        features: ({ defaultFeatures }) => [
          ...defaultFeatures,
          OwnerOnlyParagraphsFeature(),
          BlocksFeature({
            blocks: [
              {
                slug: 'ownerNote',
                fields: [
                  {
                    name: 'ownerNotes',
                    type: 'text',
                    access: {
                      read: isDocumentOwner,
                    },
                  },
                ],
              },
            ],
          }),
        ],
      }),
    },
    {
      name: 'metadata',
      type: 'json',
    },
  ],
}
