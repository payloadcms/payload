import type {
  SerializedEditorState,
  SerializedLexicalNode,
  SerializedParagraphNode,
} from '@payloadcms/richtext-lexical/lexical'
import type {
  Block,
  BlocksField,
  BlockSlug,
  Config,
  FormState,
  PaginatedDocs,
  Payload,
} from 'payload'

import {
  BlocksFeature,
  buildEditorState,
  type DefaultNodeTypes,
  getEnabledNodes,
  HeadingFeature,
  lexicalEditor,
  type LexicalRichTextAdapter,
  LinkFeature,
  RelationshipFeature,
  type SerializedBlockNode,
  type SerializedLinkNode,
  type SerializedListItemNode,
  type SerializedListNode,
  type SerializedRelationshipNode,
  type SerializedUploadNode,
  UploadFeature,
} from '@payloadcms/richtext-lexical'
import { createHeadlessEditor } from '@payloadcms/richtext-lexical/lexical/headless'
import {
  configToJSONSchema,
  createPayloadRequest,
  getCollectionInputSchema,
  sanitizeConfig,
  validateCollectionData,
  ValidationError,
} from 'payload'
import { generateTypes } from 'payload/node'
import { sanitizeUrl } from 'payload/shared'
import { expect } from 'vitest'

import type { LexicalField, LexicalListsFeature, RichTextField } from './payload-types.js'

// Sync converters
import {
  convertLexicalToHTML,
  HeadingHTMLConverter,
  LinkHTMLConverter,
  ListHTMLConverter,
  TableHTMLConverter,
  TextHTMLConverter,
  UploadHTMLConverter,
} from '@payloadcms/richtext-lexical/html'

// Async converters
import {
  HeadingHTMLConverterAsync,
  LinkHTMLConverterAsync,
  ListHTMLConverterAsync,
  TableHTMLConverterAsync,
  TextHTMLConverterAsync,
  UploadHTMLConverterAsync,
} from '@payloadcms/richtext-lexical/html-async'

import { convertLexicalNodesToHTMLAsync } from '../../packages/richtext-lexical/src/features/converters/lexicalToHtml/async/index.js'
import { convertLexicalNodesToHTML } from '../../packages/richtext-lexical/src/features/converters/lexicalToHtml/sync/index.js'

// Diff converters
import { LinkDiffHTMLConverterAsync } from '../../packages/richtext-lexical/src/field/Diff/converters/link.js'
import { ListItemDiffHTMLConverterAsync } from '../../packages/richtext-lexical/src/field/Diff/converters/listitem/index.js'
import { mergeNodeFields } from '../../packages/richtext-lexical/src/utilities/mergeNodeFields.js'
import { test } from '../__helpers/int/vitest.js'
import { devUser } from '../credentials.js'
import { lexicalDocData } from './collections/Lexical/data.js'
import { generateLexicalLocalizedRichText } from './collections/LexicalLocalized/generateLexicalRichText.js'
import { richTextDocData } from './collections/RichText/data.js'
import { generateLexicalRichText } from './collections/RichText/generateLexicalRichText.js'
import { textDoc } from './collections/Text/shared.js'
import { uploadsDoc } from './collections/Upload/shared.js'
import {
  arrayFieldsSlug,
  lexicalFieldsSlug,
  lexicalFullyFeaturedSlug,
  lexicalHeadingFeatureSlug,
  lexicalListsFeatureSlug,
  lexicalLocalizedFieldsSlug,
  lexicalRelationshipFieldsSlug,
  richTextFieldsSlug,
  textFieldsSlug,
  uploads2Slug,
  uploadsSlug,
  usersSlug,
} from './slugs.js'

let createdArrayDocID: number | string = null
let createdJPGDocID: number | string = null
let createdTextDocID: number | string = null
let createdRichTextDocID: number | string = null

test.suite('Lexical', { config: './config.ts' }, () => {
  test.beforeEach(async ({ payload, restClient }) => {
    await restClient.login({
      slug: 'users',
      credentials: devUser,
    })

    createdArrayDocID = (
      await payload.find({
        collection: arrayFieldsSlug,
        depth: 0,
        overrideAccess: true,
        where: {
          title: {
            equals: 'array doc 1',
          },
        },
      })
    ).docs[0].id

    createdJPGDocID = (
      await payload.find({
        collection: uploadsSlug,
        depth: 0,
        overrideAccess: true,
        where: {
          filename: {
            equals: 'payload.jpg',
          },
        },
      })
    ).docs[0].id

    createdTextDocID = (
      await payload.find({
        collection: textFieldsSlug,
        depth: 0,
        overrideAccess: true,
        where: {
          text: {
            equals: 'Seeded text document',
          },
        },
      })
    ).docs[0].id

    createdRichTextDocID = (
      await payload.find({
        collection: richTextFieldsSlug,
        depth: 0,
        overrideAccess: true,
        where: {
          title: {
            equals: 'Rich Text',
          },
        },
      })
    ).docs[0].id
  })

  test.describe('node field initialization', () => {
    test('should replace returned object and array field values as a whole', () => {
      const currentFields = {
        metadata: { obsolete: true, keep: true },
        items: [{ id: 'item-1', obsolete: true, keep: true }],
        richText: { root: { children: [], type: 'root' }, obsolete: true },
        restricted: 'Retained',
      }

      const formState: FormState = {
        metadata: { value: { keep: true } },
        items: { value: [{ id: 'item-1', keep: true }] },
        richText: { value: { root: { children: [], type: 'root' } } },
      }

      const originalFields = structuredClone(currentFields)
      const originalState = structuredClone(formState)

      const fields = mergeNodeFields({
        currentFields,
        formState,
      })

      expect(fields).toEqual({
        metadata: { keep: true },
        items: [{ id: 'item-1', keep: true }],
        richText: { root: { children: [], type: 'root' } },
        restricted: 'Retained',
      })
      expect(currentFields).toEqual(originalFields)
      expect(formState).toEqual(originalState)
    })

    test('should preserve omitted group fields while replacing returned child values', () => {
      const formState: FormState = {
        group: { disableFormData: true },
        'group.metadata': { value: { keep: true } },
        'group.title': { value: 'Initialized' },
      }

      const fields = mergeNodeFields({
        currentFields: {
          group: {
            metadata: { obsolete: true, keep: true },
            restricted: 'Retained',
            title: 'Original',
          },
        },
        formState,
      })

      expect(fields).toEqual({
        group: {
          metadata: { keep: true },
          restricted: 'Retained',
          title: 'Initialized',
        },
      })
    })

    test('should preserve omitted row fields by ID without retaining removed JSON keys or rows', () => {
      const formState: FormState = {
        rows: {
          disableFormData: true,
          rows: [{ id: 'b' }, { id: 'a' }, { id: 'new' }],
          value: 3,
        },
        'rows.0.id': { value: 'b' },
        'rows.0.metadata': { value: { keep: 'B' } },
        'rows.1.id': { value: 'a' },
        'rows.1.metadata': { value: { keep: 'A' } },
        'rows.2.id': { value: 'new' },
        'rows.2.metadata': { value: { keep: 'New' } },
      }

      const fields = mergeNodeFields({
        currentFields: {
          rows: [
            {
              id: 'a',
              metadata: { obsolete: true, keep: 'A' },
              restricted: 'Secret A',
            },
            {
              id: 'b',
              metadata: { obsolete: true, keep: 'B' },
              restricted: 'Secret B',
            },
            {
              id: 'removed',
              metadata: { keep: 'Removed' },
              restricted: 'Removed secret',
            },
          ],
        },
        formState,
      })

      expect(fields.rows).toEqual([
        { id: 'b', metadata: { keep: 'B' }, restricted: 'Secret B' },
        { id: 'a', metadata: { keep: 'A' }, restricted: 'Secret A' },
        { id: 'new', metadata: { keep: 'New' } },
      ])
    })

    test('should apply explicit clears without restoring stale descendant fields', () => {
      const formState: FormState = {
        emptyRows: { disableFormData: true, rows: [], value: 0 },
        'emptyRows.0.id': { value: 'stale' },
        nullRows: { disableFormData: false, rows: [], value: null },
        'nullRows.0.id': { value: 'stale' },
        metadata: { value: {} },
        items: { value: [] },
        optional: { value: null },
        excluded: { disableFormData: true, value: 'Excluded' },
      }

      const fields = mergeNodeFields({
        currentFields: {
          emptyRows: [{ id: 'stale' }],
          nullRows: [{ id: 'stale' }],
          metadata: { obsolete: true },
          items: [{ id: 'stale' }],
          optional: { obsolete: true },
          excluded: 'Retained',
        },
        formState,
      })

      expect(fields).toEqual({
        emptyRows: [],
        nullRows: null,
        metadata: {},
        items: [],
        optional: null,
        excluded: 'Retained',
      })
    })
  })

  test.describe('basic', () => {
    test('should reject heading tags that are not enabled', async ({ restClient }) => {
      const response = await restClient.POST(`/${lexicalHeadingFeatureSlug}`, {
        body: JSON.stringify({
          richText: buildEditorState({
            nodes: [
              {
                type: 'heading',
                children: [],
                direction: 'ltr',
                format: '',
                indent: 0,
                tag: 'h1',
                version: 1,
              },
            ],
          }),
        }),
      })
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.errors[0].data.errors).toEqual([
        expect.objectContaining({
          message: 'heading node failed to validate: Heading tag must be one of h2, h4.',
          path: 'richText',
        }),
      ])
    })

    test('should reject list tags that are not supported', async ({ restClient }) => {
      const response = await restClient.POST(`/${lexicalListsFeatureSlug}`, {
        body: JSON.stringify({
          onlyOrderedList: buildEditorState({
            nodes: [
              {
                type: 'list',
                children: [],
                direction: 'ltr',
                format: '',
                indent: 0,
                listType: 'number',
                start: 1,
                tag: 'style',
                version: 1,
              },
            ],
          }),
        }),
      })
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.errors[0].data.errors).toEqual([
        expect.objectContaining({
          message: 'list node failed to validate: List tag must be one of ol, ul.',
          path: 'onlyOrderedList',
        }),
      ])
    })

    test('should reject a REST update with a nonnumeric list item value', async ({
      payload,
      restClient,
    }) => {
      const listData: NonNullable<LexicalListsFeature['onlyOrderedList']> = {
        root: {
          type: 'root',
          children: [
            {
              type: 'list',
              children: [
                {
                  type: 'listitem',
                  children: [
                    {
                      type: 'text',
                      detail: 0,
                      format: 0,
                      mode: 'normal',
                      style: '',
                      text: 'List item',
                      version: 1,
                    },
                  ],
                  direction: null,
                  format: '',
                  indent: 0,
                  value: 1,
                  version: 1,
                },
              ],
              direction: null,
              format: '',
              indent: 0,
              listType: 'number',
              start: 1,
              tag: 'ol',
              version: 1,
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          version: 1,
        },
      }
      const doc = await payload.create({
        collection: lexicalListsFeatureSlug,
        data: { onlyOrderedList: listData },
        overrideAccess: true,
      })
      const invalidData = JSON.parse(JSON.stringify(listData))

      invalidData.root.children[0].children[0].value = 'not-a-number'

      const response = await restClient.PATCH(`/${lexicalListsFeatureSlug}/${doc.id}`, {
        body: JSON.stringify({ onlyOrderedList: invalidData }),
      })
      const body = await response.json()

      expect(response.status).toBe(400)
      expect(body.errors[0].data.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: 'listitem node failed to validate: List item value must be a finite number.',
            path: 'onlyOrderedList',
          }),
        ]),
      )

      const savedDoc = await payload.findByID({
        id: doc.id,
        collection: lexicalListsFeatureSlug,
        overrideAccess: true,
      })

      expect(savedDoc.onlyOrderedList).toEqual(listData)
    })

    test('should allow querying on lexical content', async ({ payload }) => {
      const richTextDoc: RichTextField = (
        await payload.find({
          collection: richTextFieldsSlug,
          depth: 0,
          overrideAccess: true,
          where: {
            title: {
              equals: richTextDocData.title,
            },
          },
        })
      ).docs[0] as never

      expect(richTextDoc?.lexicalCustomFields).toStrictEqual(
        JSON.parse(
          JSON.stringify(generateLexicalRichText())
            .replace(
              /"\{\{ARRAY_DOC_ID\}\}"/g,
              payload.db.defaultIDType === 'number'
                ? `${createdArrayDocID}`
                : `"${createdArrayDocID}"`,
            )
            .replace(
              /"\{\{UPLOAD_DOC_ID\}\}"/g,
              payload.db.defaultIDType === 'number' ? `${createdJPGDocID}` : `"${createdJPGDocID}"`,
            )
            .replace(
              /"\{\{TEXT_DOC_ID\}\}"/g,
              payload.db.defaultIDType === 'number'
                ? `${createdTextDocID}`
                : `"${createdTextDocID}"`,
            ),
        ),
      )
    })

    test('should populate respect depth parameter and populate link node relationship', async ({
      payload,
    }) => {
      const richTextDoc: RichTextField = (
        await payload.find({
          collection: richTextFieldsSlug,
          depth: 1,
          overrideAccess: true,
          where: {
            title: {
              equals: richTextDocData.title,
            },
          },
        })
      ).docs[0] as never

      const seededDocument = JSON.parse(
        JSON.stringify(generateLexicalRichText())
          .replace(
            /"\{\{ARRAY_DOC_ID\}\}"/g,
            payload.db.defaultIDType === 'number'
              ? `${createdArrayDocID}`
              : `"${createdArrayDocID}"`,
          )
          .replace(
            /"\{\{UPLOAD_DOC_ID\}\}"/g,
            payload.db.defaultIDType === 'number' ? `${createdJPGDocID}` : `"${createdJPGDocID}"`,
          )
          .replace(
            /"\{\{TEXT_DOC_ID\}\}"/g,
            payload.db.defaultIDType === 'number' ? `${createdTextDocID}` : `"${createdTextDocID}"`,
          ),
      )

      expect(richTextDoc?.lexicalCustomFields).not.toStrictEqual(seededDocument) // The whole seededDocument should not match, as richTextDoc should now contain populated documents not present in the seeded document

      const lexical: SerializedEditorState = richTextDoc?.lexicalCustomFields

      const linkNode: SerializedLinkNode = (lexical.root.children[1] as SerializedParagraphNode)
        .children[3] as SerializedLinkNode
      expect(linkNode.fields.doc.value.text).toStrictEqual(textDoc.text)
    })

    test('should render populated internal links with their frontend URL', async ({ payload }) => {
      const richTextDoc = await payload.findByID({
        id: createdRichTextDocID,
        collection: richTextFieldsSlug,
        depth: 1,
        overrideAccess: true,
      })

      const frontendURL = `/${textFieldsSlug}/${createdTextDocID}`
      const linkNode = (richTextDoc.lexicalCustomFields.root.children[1] as SerializedParagraphNode)
        .children[3] as SerializedLinkNode

      expect(linkNode.fields.doc?.frontendURL).toBe(frontendURL)
      expect(convertLexicalToHTML({ data: richTextDoc.lexicalCustomFields })).toContain(
        `href="${frontendURL}"`,
      )
    })

    test('should add the frontend URL to internal links in GraphQL', async ({ restClient }) => {
      const { data } = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `query {
              RichTextField(id: ${JSON.stringify(createdRichTextDocID)}) {
                lexicalCustomFields(depth: 1)
              }
            }`,
          }),
        })
        .then((res) => res.json())

      const linkNode = data.RichTextField.lexicalCustomFields.root.children[1].children[3]

      expect(linkNode.fields.doc.frontendURL).toBe(`/${textFieldsSlug}/${createdTextDocID}`)
    })

    test('should not save the frontend URL of internal links', async ({ payload }) => {
      const richTextDoc = await payload.findByID({
        id: createdRichTextDocID,
        collection: richTextFieldsSlug,
        depth: 0,
        overrideAccess: true,
      })
      const linkNodeToSave = (
        richTextDoc.lexicalCustomFields.root.children[1] as SerializedParagraphNode
      ).children[3] as SerializedLinkNode

      linkNodeToSave.fields.doc!.frontendURL = '/stale-path'

      await payload.update({
        id: createdRichTextDocID,
        collection: richTextFieldsSlug,
        data: { lexicalCustomFields: richTextDoc.lexicalCustomFields },
        overrideAccess: true,
      })

      const savedDoc = await payload.findByID({
        id: createdRichTextDocID,
        collection: richTextFieldsSlug,
        depth: 0,
        overrideAccess: true,
      })
      const linkNode = (savedDoc.lexicalCustomFields.root.children[1] as SerializedParagraphNode)
        .children[3] as SerializedLinkNode

      expect(linkNode.fields.doc).not.toHaveProperty('frontendURL')
    })

    test('should not save the frontend URL of internal links when creating a document', async ({
      payload,
    }) => {
      const richTextDoc = await payload.findByID({
        id: createdRichTextDocID,
        collection: richTextFieldsSlug,
        depth: 0,
        overrideAccess: true,
      })
      const linkNodeToSave = (
        richTextDoc.lexicalCustomFields.root.children[1] as SerializedParagraphNode
      ).children[3] as SerializedLinkNode

      linkNodeToSave.fields.doc!.frontendURL = '/stale-path'

      const createdDoc = await payload.create({
        collection: richTextFieldsSlug,
        data: { lexicalCustomFields: richTextDoc.lexicalCustomFields, title: 'copy' },
        overrideAccess: true,
      })

      const savedDoc = await payload.findByID({
        id: createdDoc.id,
        collection: richTextFieldsSlug,
        depth: 0,
        overrideAccess: true,
      })
      const linkNode = (savedDoc.lexicalCustomFields.root.children[1] as SerializedParagraphNode)
        .children[3] as SerializedLinkNode

      expect(linkNode.fields.doc).not.toHaveProperty('frontendURL')
    })

    test('should populate relationship node', async ({ payload }) => {
      const richTextDoc: RichTextField = (
        await payload.find({
          collection: richTextFieldsSlug,
          depth: 1,
          overrideAccess: true,
          where: {
            title: {
              equals: richTextDocData.title,
            },
          },
        })
      ).docs[0] as never

      const relationshipNode: SerializedRelationshipNode =
        richTextDoc.lexicalCustomFields.root.children.find(
          (node) => node.type === 'relationship',
        ) as SerializedRelationshipNode

      expect(relationshipNode.value.text).toStrictEqual(textDoc.text)
    })

    test('should not populate relationships to collections outside enabledCollections', async ({
      payload,
      restClient,
    }) => {
      const relatedUser = await payload.create({
        collection: usersSlug,
        data: {
          email: 'related-user@example.com',
          password: 'test-password',
        },
        overrideAccess: true,
      })

      const originalReadAccess = payload.collections[usersSlug].config.access.read
      const node = {
        type: 'relationship',
        format: '',
        relationTo: usersSlug,
        value: relatedUser.id,
        version: 2,
      }
      const richText = buildEditorState<SerializedLexicalNode>({
        nodes: [node],
      })

      payload.collections[usersSlug].config.access.read = () => false

      try {
        const readResponse = await restClient.GET(`/${usersSlug}/${relatedUser.id}`)

        expect(readResponse.status).toBe(403)

        // The referenced collection is not enabled for this field.
        const response = await restClient.POST(`/${lexicalRelationshipFieldsSlug}?depth=2`, {
          body: JSON.stringify({ richText }),
        })

        expect(response.status).toBe(400)

        const doc = await payload.create({
          collection: lexicalRelationshipFieldsSlug,
          data: {},
          overrideAccess: true,
        })

        // Simulate existing content referencing a collection outside enabledCollections.
        await payload.db.updateOne({
          id: doc.id,
          collection: lexicalRelationshipFieldsSlug,
          data: { richText },
        })

        // Read the stored content through the Local API.
        const rendered = await payload.findByID({
          id: doc.id,
          collection: lexicalRelationshipFieldsSlug,
          depth: 2,
          overrideAccess: true,
        })

        const storedNode = rendered.richText.root.children[0] as SerializedRelationshipNode

        expect(storedNode.value).toBe(relatedUser.id)
      } finally {
        payload.collections[usersSlug].config.access.read = originalReadAccess
      }
    })

    for (const { type, fieldName, relationTo } of [
      {
        type: 'relationship',
        fieldName: 'richText',
        relationTo: textFieldsSlug,
      },
      { type: 'upload', fieldName: 'richText', relationTo: uploads2Slug },
      { type: 'upload', fieldName: 'richText', relationTo: usersSlug },
      { type: 'upload', fieldName: 'richText3', relationTo: uploadsSlug },
    ] as const) {
      test(`should enforce ${fieldName} collection restrictions for ${type} nodes referencing ${relationTo}`, async ({
        payload,
        restClient,
      }) => {
        const { docs: targets } = await payload.find({
          collection: relationTo,
          depth: 0,
          limit: 1,
          overrideAccess: true,
        })
        const targetID = targets[0].id
        const node = {
          id: 'test-upload-node',
          type,
          fields: {},
          format: '',
          relationTo,
          value: targetID,
          version: 2,
        }
        const richText = buildEditorState<SerializedLexicalNode>({
          nodes: [node],
        })
        const response = await restClient.POST(`/${lexicalRelationshipFieldsSlug}`, {
          body: JSON.stringify({ [fieldName]: richText }),
        })

        expect(response.status).toBe(400)

        const doc = await payload.create({
          collection: lexicalRelationshipFieldsSlug,
          data: {},
          overrideAccess: true,
        })

        // Simulate existing content referencing a collection not enabled for this field.
        await payload.db.updateOne({
          id: doc.id,
          collection: lexicalRelationshipFieldsSlug,
          data: { [fieldName]: richText },
        })

        const localDoc = await payload.findByID({
          id: doc.id,
          collection: lexicalRelationshipFieldsSlug,
          depth: 2,
          overrideAccess: true,
        })

        expect(localDoc[fieldName].root.children[0].value).toBe(targetID)

        const restResponse = await restClient.GET(`/${lexicalRelationshipFieldsSlug}/${doc.id}`, {
          query: { depth: 2 },
        })
        const restDoc = await restResponse.json()

        expect(restResponse.status).toBe(200)
        expect(restDoc[fieldName].root.children[0].value).toBe(targetID)

        const graphQLResponse = await restClient.GRAPHQL_POST({
          body: JSON.stringify({
            query: `query {
              LexicalRelationshipFields(where: { id: { equals: ${JSON.stringify(doc.id)} } }) {
                docs { ${fieldName}(depth: 2) }
              }
            }`,
          }),
        })
        const graphQLResult = await graphQLResponse.json()

        expect(graphQLResult.errors).toBeUndefined()
        expect(
          graphQLResult.data.LexicalRelationshipFields.docs[0][fieldName].root.children[0].value,
        ).toBe(targetID)
      })
    }

    test('should respect GraphQL rich text depth parameter and populate upload node', async ({
      restClient,
    }) => {
      const query = `query {
        RichTextFields {
          docs {
            lexicalCustomFields(depth: 2)
          }
        }
      }`

      const response: {
        data: { RichTextFields: PaginatedDocs<RichTextField> }
      } = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({ query }),
        })
        .then((res) => res.json())

      const { docs } = response.data.RichTextFields

      const uploadNode: SerializedUploadNode = docs[0].lexicalCustomFields.root.children.find(
        (node) => node.type === 'upload',
      ) as SerializedUploadNode
      expect((uploadNode.value.media as any).filename).toStrictEqual('payload.png')
    })
  })

  test('ensure link nodes convert to markdown', async ({ payload }) => {
    const newLexicalDoc = await payload.create({
      collection: lexicalFieldsSlug,
      data: {
        lexicalWithBlocks: {
          root: {
            type: 'root',
            children: [
              {
                type: 'paragraph',
                children: [
                  {
                    type: 'autolink',
                    children: [
                      {
                        type: 'text',
                        detail: 0,
                        format: 0,
                        mode: 'normal',
                        style: '',
                        text: 'link to payload',
                        version: 1,
                      },
                    ],
                    direction: 'ltr',
                    fields: {
                      linkType: 'custom',
                      url: 'https://payloadcms.com',
                    },
                    format: '',
                    indent: 0,
                    version: 2,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            version: 1,
          },
        },
        title: 'Lexical Markdown Test',
      },
      depth: 0,
      overrideAccess: true,
    })

    expect(newLexicalDoc.lexicalWithBlocks_markdown).toEqual(
      '[link to payload](https://payloadcms.com)',
    )
  })

  test('should encode parentheses in markdown link URLs', async ({ payload }) => {
    const newLexicalDoc = await payload.create({
      collection: lexicalFieldsSlug,
      data: {
        lexicalWithBlocks: {
          root: {
            type: 'root',
            children: [
              {
                type: 'paragraph',
                children: [
                  {
                    type: 'link',
                    children: [
                      {
                        type: 'text',
                        detail: 0,
                        format: 0,
                        mode: 'normal',
                        style: '',
                        text: 'wiki',
                        version: 1,
                      },
                    ],
                    direction: 'ltr',
                    fields: {
                      linkType: 'custom',
                      url: 'https://example.com/wiki/Foo_(bar)',
                    },
                    format: '',
                    indent: 0,
                    version: 3,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            version: 1,
          },
        },
        title: 'Lexical Markdown Parentheses Test',
      },
      depth: 0,
      overrideAccess: true,
    })

    expect(newLexicalDoc.lexicalWithBlocks_markdown).toEqual(
      '[wiki](https://example.com/wiki/Foo_%28bar%29)',
    )
  })

  test.describe('upload markdown: Lexical → Markdown (export)', () => {
    test('exports upload node to markdown placeholder when unpopulated', async ({ payload }) => {
      const newLexicalDoc = await payload.create({
        collection: lexicalFieldsSlug,
        data: {
          lexicalWithBlocks: {
            root: {
              type: 'root',
              children: [
                {
                  type: 'upload',
                  fields: {},
                  format: '',
                  relationTo: 'uploads',
                  value: createdJPGDocID,
                  version: 2,
                },
              ],
              direction: 'ltr',
              format: '',
              indent: 0,
              version: 1,
            },
          },
          title: 'Lexical Upload Markdown Unpopulated',
        },
        depth: 0,
        overrideAccess: true,
      })

      expect(newLexicalDoc.lexicalWithBlocks_markdown).toEqual(`![uploads:${createdJPGDocID}]()`)
    })

    test('exported markdown contains upload placeholder in seeded doc', async ({ payload }) => {
      const lexicalDoc = await payload.find({
        collection: lexicalFieldsSlug,
        depth: 0,
        overrideAccess: true,
        where: { title: { equals: lexicalDocData.title } },
      })

      const markdown = lexicalDoc.docs[0]?.lexicalWithBlocks_markdown as string
      expect(markdown).toBeDefined()
      expect(markdown).toContain(`![uploads:${createdJPGDocID}]()`)
    })
  })

  test.describe('advanced - blocks', () => {
    test('should not populate relationships in blocks if depth is 0', async ({ payload }) => {
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 0,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const relationshipBlockNode: SerializedBlockNode = lexicalField.root
        .children[2] as SerializedBlockNode

      /**
       * Depth 1 population:
       */
      expect(relationshipBlockNode.fields.rel).toStrictEqual(createdJPGDocID)
    })

    test('should populate relationships in blocks with depth=1', async ({ payload }) => {
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 1,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const relationshipBlockNode: SerializedBlockNode = lexicalField.root
        .children[2] as SerializedBlockNode

      /**
       * Depth 1 population:
       */
      expect(relationshipBlockNode.fields.rel.filename).toStrictEqual('payload.jpg')
    })

    test('should correctly populate polymorphic hasMany relationships in blocks with depth=0', async ({
      payload,
    }) => {
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 0,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const relationshipBlockNode: SerializedBlockNode = lexicalField.root
        .children[3] as SerializedBlockNode

      /**
       * Depth 0 population:
       */
      expect(Object.keys(relationshipBlockNode.fields.rel[0])).toHaveLength(2)
      expect(relationshipBlockNode.fields.rel[0].relationTo).toStrictEqual('text-fields')
      expect(relationshipBlockNode.fields.rel[0].value).toStrictEqual(createdTextDocID)

      expect(Object.keys(relationshipBlockNode.fields.rel[1])).toHaveLength(2)
      expect(relationshipBlockNode.fields.rel[1].relationTo).toStrictEqual('uploads')
      expect(relationshipBlockNode.fields.rel[1].value).toStrictEqual(createdJPGDocID)
    })

    test('should correctly populate polymorphic hasMany relationships in blocks with depth=1', async ({
      payload,
    }) => {
      // Related issue: https://github.com/payloadcms/payload/issues/4277
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 1,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const relationshipBlockNode: SerializedBlockNode = lexicalField.root
        .children[3] as SerializedBlockNode

      /**
       * Depth 1 population:
       */
      expect(Object.keys(relationshipBlockNode.fields.rel[0])).toHaveLength(2)
      expect(relationshipBlockNode.fields.rel[0].relationTo).toStrictEqual('text-fields')
      expect(relationshipBlockNode.fields.rel[0].value.id).toStrictEqual(createdTextDocID)
      expect(relationshipBlockNode.fields.rel[0].value.text).toStrictEqual(textDoc.text)
      expect(relationshipBlockNode.fields.rel[0].value.localizedText).toStrictEqual(
        textDoc.localizedText,
      )

      expect(Object.keys(relationshipBlockNode.fields.rel[1])).toHaveLength(2)
      expect(relationshipBlockNode.fields.rel[1].relationTo).toStrictEqual('uploads')
      expect(relationshipBlockNode.fields.rel[1].value.id).toStrictEqual(createdJPGDocID)
      expect(relationshipBlockNode.fields.rel[1].value.text).toStrictEqual(uploadsDoc.text)
      expect(relationshipBlockNode.fields.rel[1].value.filename).toStrictEqual('payload.jpg')
    })

    test('should not populate relationship nodes inside of a sub-editor from a blocks node with 0 depth', async ({
      payload,
    }) => {
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 0,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const subEditorBlockNode: SerializedBlockNode = lexicalField.root
        .children[4] as SerializedBlockNode

      const subEditor: SerializedEditorState = subEditorBlockNode.fields.richTextField

      const subEditorRelationshipNode: SerializedRelationshipNode = subEditor.root
        .children[0] as SerializedRelationshipNode

      /**
       * Depth 1 population:
       */
      expect(subEditorRelationshipNode.value).toStrictEqual(createdRichTextDocID)
      // But the value should not be populated and only have the id field:

      expect(typeof subEditorRelationshipNode.value).not.toStrictEqual('object')
    })

    test('should populate relationship nodes inside of a sub-editor from a blocks node with 1 depth', async ({
      payload,
    }) => {
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 1,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const subEditorBlockNode: SerializedBlockNode = lexicalField.root
        .children[4] as SerializedBlockNode

      const subEditor: SerializedEditorState = subEditorBlockNode.fields.richTextField

      const subEditorRelationshipNode: SerializedRelationshipNode = subEditor.root
        .children[0] as SerializedRelationshipNode

      /**
       * Depth 1 population:
       */
      expect(subEditorRelationshipNode.value.id).toStrictEqual(createdRichTextDocID)
      expect(subEditorRelationshipNode.value.title).toStrictEqual(richTextDocData.title)

      // Make sure that the referenced, popular document is NOT populated (that would require depth > 2):

      const populatedDocEditorState: SerializedEditorState = subEditorRelationshipNode.value
        .lexicalCustomFields as SerializedEditorState

      const populatedDocEditorRelationshipNode: SerializedRelationshipNode = populatedDocEditorState
        .root.children[2] as SerializedRelationshipNode

      //console.log('populatedDocEditorRelatonshipNode:', populatedDocEditorRelationshipNode)

      /**
       * Depth 2 population:
       */
      expect(populatedDocEditorRelationshipNode.value).toStrictEqual(createdTextDocID)
      // But the value should not be populated and only have the id field - that's because it would require a depth of 2
      expect(populatedDocEditorRelationshipNode.value).not.toStrictEqual('object')
    })

    test('should populate relationship nodes inside of a sub-editor from a blocks node with depth 2', async ({
      payload,
    }) => {
      const lexicalDoc: LexicalField = (
        await payload.find({
          collection: lexicalFieldsSlug,
          depth: 2,
          overrideAccess: true,
          where: {
            title: {
              equals: lexicalDocData.title,
            },
          },
        })
      ).docs[0] as never

      const lexicalField: SerializedEditorState = lexicalDoc?.lexicalWithBlocks

      const subEditorBlockNode: SerializedBlockNode = lexicalField.root
        .children[4] as SerializedBlockNode

      const subEditor: SerializedEditorState = subEditorBlockNode.fields.richTextField

      const subEditorRelationshipNode: SerializedRelationshipNode = subEditor.root
        .children[0] as SerializedRelationshipNode

      /**
       * Depth 1 population:
       */
      expect(subEditorRelationshipNode.value.id).toStrictEqual(createdRichTextDocID)
      expect(subEditorRelationshipNode.value.title).toStrictEqual(richTextDocData.title)

      // Make sure that the referenced, popular document is NOT populated (that would require depth > 2):

      const populatedDocEditorState: SerializedEditorState = subEditorRelationshipNode.value
        .lexicalCustomFields as SerializedEditorState

      const populatedDocEditorRelationshipNode: SerializedRelationshipNode = populatedDocEditorState
        .root.children[2] as SerializedRelationshipNode

      /**
       * Depth 2 population:
       */
      expect(populatedDocEditorRelationshipNode.value.id).toStrictEqual(createdTextDocID)
      // Should now be populated (length 12)
      expect(populatedDocEditorRelationshipNode.value.text).toStrictEqual(textDoc.text)
    })
  })

  test.describe('Node version', () => {
    test('should not include version in the CLI and MCP input schema', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })
      const schema = getCollectionInputSchema({
        collectionSlug: lexicalFieldsSlug,
        req,
      })

      expect(schema).not.toBeNull()
      expect(findSchemasWithVersion({ schema })).toEqual([])
    })

    test('should use discovery by default', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })
      const args = { collectionSlug: lexicalFieldsSlug, req } as const

      expect(getCollectionInputSchema(args)).toEqual(
        getCollectionInputSchema({ ...args, schemaPurpose: 'discovery' }),
      )
    })

    test('should include the node version in the validation schema', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })
      const schema = getCollectionInputSchema({
        collectionSlug: lexicalFieldsSlug,
        req,
        schemaPurpose: 'validation',
      })

      expect(findSchemasWithVersion({ schema }).length).toBeGreaterThan(0)
    })

    test('should accept existing rich text that still contains version', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })
      const lexicalDoc = await findSeededLexicalDoc({ payload })

      expect(JSON.stringify(lexicalDoc.lexicalWithBlocks)).toContain('"version"')
      expect(() =>
        validateCollectionData({
          slug: lexicalFieldsSlug,
          data: { lexicalWithBlocks: lexicalDoc.lexicalWithBlocks },
          partial: true,
          req,
        }),
      ).not.toThrow()
    })

    test('should accept rich text without version', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })

      expect(() =>
        validateCollectionData({
          slug: lexicalFieldsSlug,
          data: {
            lexicalWithBlocks: createParagraphRichText({
              textNode: helloTextNode,
            }),
            title: 'Rich text without version',
          },
          req,
        }),
      ).not.toThrow()
    })

    test('should reject unknown properties on rich text nodes', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })
      let validationError: unknown

      try {
        validateCollectionData({
          slug: lexicalFieldsSlug,
          data: {
            lexicalWithBlocks: createParagraphRichText({
              textNode: { ...helloTextNode, bold: true },
            }),
            title: 'Rich text with an unknown property',
          },
          req,
        })
      } catch (error) {
        validationError = error
      }

      expect(validationError).toBeInstanceOf(ValidationError)
      expect((validationError as ValidationError).data.errors).toEqual([
        {
          message: 'Unrecognized key: "bold"',
          path: 'data.lexicalWithBlocks.root.children[0].children[0]',
        },
      ])
    })

    test('should still reject unknown properties inside block fields', async ({ payload }) => {
      const req = await createPayloadRequest({ payload })
      const lexicalDoc = await findSeededLexicalDoc({ payload })
      const root = lexicalDoc.lexicalWithBlocks.root
      const blockNode = structuredClone(
        root.children.find((node) => node.type === 'block'),
      ) as SerializedBlockNode

      blockNode.fields = {
        ...blockNode.fields,
        notAField: true,
      } as typeof blockNode.fields

      expect(() =>
        validateCollectionData({
          slug: lexicalFieldsSlug,
          data: {
            lexicalWithBlocks: { root: { ...root, children: [blockNode] } },
          },
          partial: true,
          req,
        }),
      ).toThrow()
    })

    test('should ignore the version of a node when loading it', async ({ payload }) => {
      const lexicalDoc = await findSeededLexicalDoc({ payload })
      const root = lexicalDoc.lexicalWithBlocks.root
      const blockNode = structuredClone(
        root.children.find((node) => node.type === 'block'),
      ) as SerializedBlockNode

      // Payload used to upgrade blocks with version 1 by unwrapping `fields.data`
      blockNode.version = 1

      const lexicalWithBlocksField = payload.collections[lexicalFieldsSlug].config.fields.find(
        (field) => 'name' in field && field.name === 'lexicalWithBlocks',
      ) as { editor: LexicalRichTextAdapter }
      const headlessEditor = createHeadlessEditor({
        nodes: getEnabledNodes({
          editorConfig: lexicalWithBlocksField.editor.editorConfig,
        }),
      })

      headlessEditor.update(
        () => {
          headlessEditor.setEditorState(
            headlessEditor.parseEditorState({
              root: { ...root, children: [blockNode] },
            }),
          )
        },
        { discrete: true },
      )

      const [loadedBlockNode] = headlessEditor.getEditorState().toJSON().root.children as [
        SerializedBlockNode,
      ]

      expect(loadedBlockNode.fields).toEqual(blockNode.fields)
    })
  })

  test.describe('Localization', () => {
    test('ensure localized lexical field is different across locales', async ({ payload }) => {
      const lexicalDocEN = await payload.find({
        collection: 'lexical-localized-fields',
        locale: 'en',
        overrideAccess: true,
        where: {
          title: {
            equals: 'Localized Lexical en',
          },
        },
      })

      expect(lexicalDocEN.docs[0].lexicalBlocksLocalized.root.children[0].children[0].text).toEqual(
        'English text',
      )

      const lexicalDocES = await payload.findByID({
        id: lexicalDocEN.docs[0].id,
        collection: 'lexical-localized-fields',
        locale: 'es',
        overrideAccess: true,
      })

      expect(lexicalDocES.lexicalBlocksLocalized.root.children[0].children[0].text).toEqual(
        'Spanish text',
      )
    })

    test('ensure localized text field within blocks field within unlocalized lexical field is different across locales', async ({
      payload,
    }) => {
      const lexicalDocEN = await payload.find({
        collection: 'lexical-localized-fields',
        locale: 'en',
        overrideAccess: true,
        where: {
          title: {
            equals: 'Localized Lexical en',
          },
        },
      })

      expect(
        lexicalDocEN.docs[0].lexicalBlocksSubLocalized.root.children[0].children[0].text,
      ).toEqual('Shared text')

      expect(
        (lexicalDocEN.docs[0].lexicalBlocksSubLocalized.root.children[1].fields as any)
          .textLocalized,
      ).toEqual('English text in block')

      const lexicalDocES = await payload.findByID({
        id: lexicalDocEN.docs[0].id,
        collection: 'lexical-localized-fields',
        locale: 'es',
        overrideAccess: true,
      })

      expect(lexicalDocES.lexicalBlocksSubLocalized.root.children[0].children[0].text).toEqual(
        'Shared text',
      )

      expect(
        (lexicalDocES.lexicalBlocksSubLocalized.root.children[1].fields as any).textLocalized,
      ).toEqual('Spanish text in block')
    })

    test('should generate the frontend URL of internal links in each locale', async ({
      payload,
      restClient,
    }) => {
      const textCollection = payload.collections[textFieldsSlug].config
      const { generateFrontendURL } = textCollection
      textCollection.generateFrontendURL = ({ doc, req }) => {
        req.clone?.()
        return `/${req.locale}/${textFieldsSlug}/${doc.id}`
      }

      const editorStateWithLink = (text: string) => ({
        root: {
          type: 'root',
          children: [
            {
              type: 'paragraph',
              children: [
                {
                  type: 'link',
                  children: [{ type: 'text', text, version: 1 }],
                  fields: {
                    doc: { relationTo: textFieldsSlug, value: createdTextDocID },
                    linkType: 'internal',
                    newTab: false,
                  },
                  version: 2,
                },
              ],
              direction: null,
              format: '',
              indent: 0,
              version: 1,
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          version: 1,
        },
      })

      const doc = await payload.create({
        collection: lexicalLocalizedFieldsSlug,
        data: { lexicalBlocksLocalized: editorStateWithLink('English link'), title: 'Links' },
        locale: 'en',
        overrideAccess: true,
      })
      await payload.update({
        id: doc.id,
        collection: lexicalLocalizedFieldsSlug,
        data: { lexicalBlocksLocalized: editorStateWithLink('Spanish link'), title: 'Enlaces' },
        locale: 'es',
        overrideAccess: true,
      })

      try {
        const docWithAllLocales = await payload.findByID({
          id: doc.id,
          collection: lexicalLocalizedFieldsSlug,
          depth: 1,
          locale: 'all',
          overrideAccess: true,
        })
        const frontendURL = (locale: string) =>
          (docWithAllLocales.lexicalBlocksLocalized as any)[locale].root.children[0].children[0]
            .fields.doc.frontendURL

        expect(frontendURL('en')).toBe(`/en/${textFieldsSlug}/${createdTextDocID}`)
        expect(frontendURL('es')).toBe(`/es/${textFieldsSlug}/${createdTextDocID}`)

        const response = await restClient.GET(`/${lexicalLocalizedFieldsSlug}/${doc.id}`, {
          query: { depth: 1, locale: 'all' },
        })
        const restDoc = await response.json()

        expect(
          restDoc.lexicalBlocksLocalized.es.root.children[0].children[0].fields.doc.frontendURL,
        ).toBe(`/es/${textFieldsSlug}/${createdTextDocID}`)
      } finally {
        textCollection.generateFrontendURL = generateFrontendURL
        await payload.delete({
          id: doc.id,
          collection: lexicalLocalizedFieldsSlug,
          overrideAccess: true,
        })
      }
    })
  })

  test.describe('Hooks', () => {
    test('ensure hook within number field within lexical block runs', async ({ payload }) => {
      const lexicalDocEN = await payload.create({
        collection: 'lexical-localized-fields',
        data: {
          lexicalBlocksLocalized: buildEditorState<DefaultNodeTypes>({
            text: 'some text',
          }),
          lexicalBlocksSubLocalized: generateLexicalLocalizedRichText(
            'Shared text',
            'English text in block',
          ) as any,
          title: 'Localized Lexical hooks',
        },
        locale: 'en',
        overrideAccess: true,
      })

      expect(
        (lexicalDocEN.lexicalBlocksSubLocalized.root.children[1].fields as any).counter,
      ).toEqual(20) // Initial: 1. BeforeChange: +1 (2). AfterRead: *10 (20)

      // update document with same data
      const lexicalDocENUpdated = await payload.update({
        id: lexicalDocEN.id,
        collection: 'lexical-localized-fields',
        data: lexicalDocEN,
        locale: 'en',
        overrideAccess: true,
      })

      expect(
        (lexicalDocENUpdated.lexicalBlocksSubLocalized.root.children[1].fields as any).counter,
      ).toEqual(210) // Initial: 20. BeforeChange: +1 (21). AfterRead: *10 (210)
    })
  })

  test.describe('Autosave', () => {
    test('should populate previousValue in afterChange hooks for fields inside lexical', async ({
      payload,
    }) => {
      const { autosaveHookLog, clearAutosaveHookLog } =
        await import('./collections/LexicalAutosave/index.js')

      clearAutosaveHookLog()

      const doc = await payload.create({
        collection: 'lexical-autosave',
        data: {
          cta: [
            {
              richText: {
                root: {
                  type: 'root',
                  children: [
                    {
                      type: 'block',
                      fields: {
                        id: 'block-id-1',
                        blockName: '',
                        blockTitle: 'Initial block title',
                        blockType: 'textBlock',
                      },
                      format: '',
                      version: 2,
                    },
                  ],
                  direction: null,
                  format: '',
                  indent: 0,
                  version: 1,
                },
              },
            },
          ],
          title: 'Autosave test document',
        },
        overrideAccess: true,
      })

      // Verify create operation has undefined previousValue (expected)
      expect(autosaveHookLog.relationshipField?.operation).toBe('create')
      expect(autosaveHookLog.relationshipField?.previousValue).toBeUndefined()
      expect(autosaveHookLog.relationshipField?.value).toBe('Initial block title')

      clearAutosaveHookLog()

      // Simulate autosave by updating the document
      await payload.update({
        id: doc.id,
        collection: 'lexical-autosave',
        data: {
          cta: [
            {
              richText: {
                root: {
                  type: 'root',
                  children: [
                    {
                      type: 'block',
                      fields: {
                        id: 'block-id-1',
                        blockName: '',
                        blockTitle: 'Updated block title',
                        blockType: 'textBlock',
                      },
                      format: '',
                      version: 2,
                    },
                  ],
                  direction: null,
                  format: '',
                  indent: 0,
                  version: 1,
                },
              },
            },
          ],
          title: 'Updated via autosave',
        },
        overrideAccess: true,
      })

      expect(autosaveHookLog.relationshipField?.operation).toBe('update')
      expect(autosaveHookLog.relationshipField?.previousValue).toBe('Initial block title')
      expect(autosaveHookLog.relationshipField?.value).toBe('Updated block title')
    })
  })

  test.describe('sanitizeUrl', () => {
    test.each([
      ['http://example.com', 'http://example.com'],
      ['https://example.com/page', 'https://example.com/page'],
      ['mailto:user@example.com', 'mailto:user@example.com'],
      ['tel:+1234567890', 'tel:+1234567890'],
      ['#section', '#section'],
      ['/path/to/page', '/path/to/page'],
      ['./relative/path', './relative/path'],
      ['../parent/path', '../parent/path'],
      ['', ''],
      ['example.com', 'example.com'],
    ])('allows safe URL: %s', (input, expected) => {
      expect(sanitizeUrl(input)).toBe(expected)
    })

    test.each([
      ['javascript:alert(1)', '#'],
      ['JavaScript:alert(document.cookie)', '#'],
      ['JAVASCRIPT:void(0)', '#'],
      ['data:text/html,<script>alert(1)</script>', '#'],
      ['vbscript:MsgBox("test")', '#'],
      ['blob:http://example.com/uuid', '#'],
    ])('blocks disallowed protocol: %s', (input, expected) => {
      expect(sanitizeUrl(input)).toBe(expected)
    })

    test('trims whitespace', () => {
      expect(sanitizeUrl('  https://example.com  ')).toBe('https://example.com')
    })
  })

  const noopNodesToHTML = ({ nodes }: { nodes: any[] }) => nodes.map(() => '')
  const noopNodesToHTMLAsync = ({ nodes }: { nodes: any[] }) => Promise.resolve(nodes.map(() => ''))

  const converterBaseArgs = {
    parent: {} as any,
    providedCSSString: '',
    providedDirAttribute: '',
    providedStyleTag: '',
    submissionData: undefined,
    textContent: '',
  }

  const converterVariants = [
    {
      heading: HeadingHTMLConverter,
      label: 'Sync',
      link: LinkHTMLConverter({}),
      list: ListHTMLConverter,
      noop: noopNodesToHTML,
      table: TableHTMLConverter,
      text: TextHTMLConverter,
      upload: UploadHTMLConverter,
    },
    {
      heading: HeadingHTMLConverterAsync,
      label: 'Async',
      link: LinkHTMLConverterAsync({}),
      list: ListHTMLConverterAsync,
      noop: noopNodesToHTMLAsync,
      table: TableHTMLConverterAsync,
      text: TextHTMLConverterAsync,
      upload: UploadHTMLConverterAsync,
    },
  ] as const

  for (const variant of converterVariants) {
    test.describe(`HTML Converters (${variant.label})`, () => {
      // ── Text ──
      test.describe('TextHTMLConverter', () => {
        test('escapes script tags in text content', async () => {
          const result = await variant.text.text!({
            ...converterBaseArgs,
            node: { format: 0, text: '<script>alert("xss")</script>' } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<script>')
          expect(result).toContain('&lt;script&gt;')
        })

        test('escapes HTML entities in bold text', async () => {
          const result = await variant.text.text!({
            ...converterBaseArgs,
            node: { format: 1, text: '<img src=x onerror=alert(1)>' } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain('<strong>')
          expect(result).not.toContain('<img')
          expect(result).toContain('&lt;img')
        })

        test('preserves normal text with formatting', async () => {
          const result = await variant.text.text!({
            ...converterBaseArgs,
            node: { format: 1, text: 'Hello World' } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toBe('<strong>Hello World</strong>')
        })

        test('properly encodes ampersands', async () => {
          const result = await variant.text.text!({
            ...converterBaseArgs,
            node: { format: 0, text: 'Tom & Jerry' } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toBe('Tom &amp; Jerry')
        })
      })

      // ── Link ──
      test.describe('LinkHTMLConverter', () => {
        test('blocks javascript: protocol in autolink', async () => {
          const result = await variant.link.autolink!({
            ...converterBaseArgs,
            node: {
              children: [],
              fields: {
                newTab: false,
                url: 'javascript:alert(document.cookie)',
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('javascript:')
          expect(result).toContain('href="#"')
        })

        test('blocks data: protocol in link', async () => {
          const result = await variant.link.link!({
            ...converterBaseArgs,
            node: {
              children: [],
              fields: {
                linkType: 'custom',
                newTab: false,
                url: 'data:text/html,<script>alert(1)</script>',
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('data:')
          expect(result).toContain('href="#"')
        })

        test('escapes HTML entities in href attribute', async () => {
          const result = await variant.link.autolink!({
            ...converterBaseArgs,
            node: {
              children: [],
              fields: {
                newTab: false,
                url: 'https://example.com/path?a=1&b=2"onmouseover="alert(1)',
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('"onmouseover')
          expect(result).toContain('&amp;')
        })

        test('allows safe https URLs', async () => {
          const result = await variant.link.autolink!({
            ...converterBaseArgs,
            node: {
              children: [],
              fields: { newTab: false, url: 'https://example.com/safe-page' },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain('href="https://example.com/safe-page"')
        })

        test('preserves query params with proper encoding', async () => {
          const result = await variant.link.autolink!({
            ...converterBaseArgs,
            node: {
              children: [],
              fields: {
                newTab: false,
                url: 'https://example.com/search?q=hello&lang=en',
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain('href="https://example.com/search?q=hello&amp;lang=en"')
        })
      })

      // ── Upload ──
      test.describe('UploadHTMLConverter', () => {
        const baseUploadNode = {
          fields: {},
          relationTo: 'uploads',
          value: {
            id: '1',
            filename: 'test.pdf',
            height: 100,
            mimeType: 'application/pdf',
            variants: {},
            url: '/uploads/test.pdf',
            width: 100,
          },
        }

        test('escapes HTML in non-image filename', async () => {
          const result = await variant.upload.upload!({
            ...converterBaseArgs,
            node: {
              ...baseUploadNode,
              value: {
                ...baseUploadNode.value,
                filename: '<img src=x onerror=alert(1)>',
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<img')
          expect(result).toContain('&lt;img')
          expect(result).toContain('</a>')
        })

        test('escapes HTML in alt attribute', async () => {
          const result = await variant.upload.upload!({
            ...converterBaseArgs,
            node: {
              ...baseUploadNode,
              fields: { alt: '"><script>alert(1)</script>' },
              value: { ...baseUploadNode.value, mimeType: 'image/png' },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<script>')
          expect(result).toContain('&quot;')
        })

        test('escapes HTML in image URL', async () => {
          const result = await variant.upload.upload!({
            ...converterBaseArgs,
            node: {
              ...baseUploadNode,
              value: {
                ...baseUploadNode.value,
                mimeType: 'image/png',
                url: '"><script>alert(1)</script>',
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<script>')
        })

        test('renders normal image with correct attributes', async () => {
          const result = await variant.upload.upload!({
            ...converterBaseArgs,
            node: {
              fields: { alt: 'A nice photo' },
              relationTo: 'uploads',
              value: {
                id: '1',
                filename: 'photo.jpg',
                height: 600,
                mimeType: 'image/jpeg',
                variants: {},
                url: '/uploads/photo.jpg',
                width: 800,
              },
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain('alt="A nice photo"')
          expect(result).toContain('src="/uploads/photo.jpg"')
          expect(result).toContain('width="800"')
          expect(result).toContain('height="600"')
        })
      })

      // ── Heading ──
      test.describe('HeadingHTMLConverter', () => {
        test.each(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])('allows valid tag: %s', async (tag) => {
          const result = await variant.heading.heading!({
            ...converterBaseArgs,
            node: { children: [], tag } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain(`<${tag}>`)
          expect(result).toContain(`</${tag}>`)
        })

        test('rejects arbitrary tag names and defaults to h1', async () => {
          const result = await variant.heading.heading!({
            ...converterBaseArgs,
            node: { children: [], tag: 'script' } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<script>')
          expect(result).toContain('<h1>')
        })
      })

      // ── List ──
      test.describe('ListHTMLConverter', () => {
        test.each(['ol', 'ul'])('allows valid list tag: %s', async (tag) => {
          const result = await variant.list.list!({
            ...converterBaseArgs,
            node: { children: [], listType: 'bullet', tag } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain(`<${tag}`)
          expect(result).toContain(`</${tag}>`)
        })

        test('rejects arbitrary tag names and defaults to ul', async () => {
          const result = await variant.list.list!({
            ...converterBaseArgs,
            node: { children: [], listType: 'bullet', tag: 'img' } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<img')
          expect(result).toContain('<ul')
        })

        test('validates listType against allowlist', async () => {
          const result = await variant.list.list!({
            ...converterBaseArgs,
            node: {
              children: [],
              listType: 'evil"><script>',
              tag: 'ul',
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<script>')
          expect(result).toContain('list-bullet')
        })
      })

      // ── Table ──
      test.describe('TableHTMLConverter', () => {
        test.each([
          ['hex', '#ff0000'],
          ['named', 'steelblue'],
          ['rgb()', 'rgb(255, 0, 0)'],
          ['8-char hex', '#ff000080'],
        ])('allows valid %s color for backgroundColor', async (_label, color) => {
          const result = await variant.table.tablecell!({
            ...converterBaseArgs,
            node: {
              backgroundColor: color,
              children: [],
              colSpan: 1,
              headerState: 0,
              rowSpan: 1,
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).toContain(`background-color: ${color};`)
        })

        test('rejects invalid backgroundColor values', async () => {
          const result = await variant.table.tablecell!({
            ...converterBaseArgs,
            node: {
              backgroundColor: 'red; } </style><script>alert(1)</script>',
              children: [],
              colSpan: 1,
              headerState: 0,
              rowSpan: 1,
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('<script>')
          expect(result).not.toContain('background-color:')
        })

        test('renders th for header cells with correct attributes', async () => {
          const result = await variant.table.tablecell!({
            ...converterBaseArgs,
            node: {
              backgroundColor: '#336699',
              children: [],
              colSpan: 2,
              headerState: 1,
              rowSpan: 1,
            } as any,
            nodesToHTML: ({ nodes: _nodes }: any) => ['Cell content'],
          })
          expect(result).toContain('<th')
          expect(result).toContain('background-color: #336699;')
          expect(result).toContain('colspan="2"')
          expect(result).toContain('Cell content')
        })

        test('ignores non-numeric colSpan and rowSpan values', async () => {
          const result = await variant.table.tablecell!({
            ...converterBaseArgs,
            node: {
              children: [],
              colSpan: '2" onmouseover="alert(1)',
              headerState: 0,
              rowSpan: '2" onmouseover="alert(1)',
            } as any,
            nodesToHTML: variant.noop as any,
          })
          expect(result).not.toContain('onmouseover')
          expect(result).not.toContain('colspan=')
          expect(result).not.toContain('rowspan=')
        })
      })
    })
  }

  for (const variant of [
    {
      converters: ListHTMLConverter,
      label: 'Sync',
      listTypes: ['number', 'check'],
    },
    {
      converters: ListHTMLConverterAsync,
      label: 'Async',
      listTypes: ['number', 'check'],
    },
    {
      converters: ListItemDiffHTMLConverterAsync,
      label: 'Admin version diff',
      listTypes: ['number'],
    },
  ] as const) {
    test.describe(`List item escaping (${variant.label})`, () => {
      test.each(variant.listTypes)(
        'should escape stored malformed values in %s list items',
        async (listType) => {
          const storedValue = 'List item " & < >'
          const node: SerializedListItemNode = {
            type: 'listitem',
            children: [],
            direction: null,
            format: '',
            indent: 0,
            // Older stored content can contain strings despite the numeric type.
            value: storedValue as unknown as number,
            version: 1,
          }
          const parent: SerializedListNode = {
            type: 'list',
            children: [node],
            direction: null,
            format: '',
            indent: 0,
            listType,
            start: 1,
            tag: listType === 'number' ? 'ol' : 'ul',
            version: 1,
          }
          const args = { nodes: [node], parent }
          const result = (
            variant.label === 'Sync'
              ? convertLexicalNodesToHTML({
                  ...args,
                  converters: variant.converters,
                })
              : await convertLexicalNodesToHTMLAsync({
                  ...args,
                  converters: variant.converters,
                })
          ).join('')

          expect(result).toContain('value="List item &quot; &amp; &lt; &gt;"')
          expect(result).not.toContain(storedValue)
        },
      )
    })
  }

  test.describe('UploadHTMLConverter — picture/source path', () => {
    test('escapes HTML in source srcset and type attributes', () => {
      const result = UploadHTMLConverter.upload!({
        ...converterBaseArgs,
        node: {
          fields: {},
          relationTo: 'uploads',
          value: {
            id: '1',
            filename: 'photo.jpg',
            height: 600,
            mimeType: 'image/jpeg',
            variants: {
              thumbnail: {
                filename: 'photo-thumb.jpg',
                filesize: 1000,
                height: 100,
                mimeType: '"><script>alert(1)</script>',
                url: '"><img src=x onerror=alert(1)>',
                width: 100,
              },
            },
            url: '/uploads/photo.jpg',
            width: 800,
          },
        } as any,
        nodesToHTML: noopNodesToHTML as any,
      })
      expect(result).not.toContain('<script>')
      expect(result).not.toContain('<img src=x')
      expect(result).toContain('&quot;')
      expect(result).toContain('<picture')
      expect(result).toContain('<source')
    })
  })

  test.describe('Diff View Link Converter', () => {
    const diffLinkConverter = LinkDiffHTMLConverterAsync({})

    test('blocks disallowed protocols in autolink', async () => {
      const result = await diffLinkConverter.autolink!({
        ...converterBaseArgs,
        node: {
          children: [],
          fields: { newTab: false, url: 'javascript:alert(1)' },
        } as any,
        nodesToHTML: noopNodesToHTMLAsync as any,
      })
      expect(result).not.toContain('javascript:')
      expect(result).toContain('href="#"')
    })

    test('blocks disallowed protocols in link', async () => {
      const result = await diffLinkConverter.link!({
        ...converterBaseArgs,
        node: {
          children: [],
          fields: {
            linkType: 'custom',
            newTab: false,
            url: 'data:text/html,<script>alert(1)</script>',
          },
        } as any,
        nodesToHTML: noopNodesToHTMLAsync as any,
      })
      expect(result).not.toContain('data:')
      expect(result).toContain('href="#"')
    })

    test('properly encodes special characters in href', async () => {
      const result = await diffLinkConverter.autolink!({
        ...converterBaseArgs,
        node: {
          children: [],
          fields: {
            newTab: false,
            url: 'https://x.com/"onmouseover="alert(1)',
          },
        } as any,
        nodesToHTML: noopNodesToHTMLAsync as any,
      })
      expect(result).not.toContain('"onmouseover')
      expect(result).toContain('&quot;')
    })

    test('allows safe URLs and includes fields hash', async () => {
      const result = await diffLinkConverter.autolink!({
        ...converterBaseArgs,
        node: {
          children: [],
          fields: { newTab: false, url: 'https://example.com/page' },
        } as any,
        nodesToHTML: noopNodesToHTMLAsync as any,
      })
      expect(result).toContain('href="https://example.com/page"')
      expect(result).toContain('data-fields-hash=')
    })
  })
})

test.describe('Lexical root editor sanitization', () => {
  test('should resolve referenced blocks after their fields are sanitized', () => {
    const config = {
      blocks: [
        {
          slug: 'rootBlock',
          fields: [{ name: 'title', type: 'text' }],
        },
      ],
      collections: [
        {
          slug: 'articles',
          fields: [{ name: 'content', type: 'richText' }],
        },
      ],
      editor: lexicalEditor({
        features: [BlocksFeature({ blocks: ['rootBlock' as BlockSlug] })],
      }),
    } as unknown as Config

    const sanitizedConfig = sanitizeConfig(config)
    const editor = sanitizedConfig.editor as LexicalRichTextAdapter
    const blocksFeature = editor.editorConfig.resolvedFeatureMap.get('blocks')!
    const [blocksField] = blocksFeature.nodes![0]!.getSubFields!({})!
    const [block] = (blocksField as BlocksField).blocks as Block[]

    expect(block!.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'title' }),
        expect.objectContaining({ name: 'id' }),
        expect.objectContaining({ name: 'blockName' }),
      ]),
    )
  })
})

test.describe('Lexical block interface generation', () => {
  // A lexical block's interface is named after its slug (PascalCase) or its `interfaceName`.
  // When two differently-shaped blocks resolve to the same name, each must get its own
  // interface — the first keeps the clean name, the second gets a content-hash suffix — so
  // neither is silently mistyped. This mirrors payload core's `registerBlockInterface`.
  test('content-hashes a colliding lexical block instead of silently overwriting it', () => {
    const heroEditor = (fieldName: string, fieldType: 'number' | 'text') =>
      lexicalEditor({
        features: [
          BlocksFeature({
            blocks: [{ slug: 'hero', fields: [{ name: fieldName, type: fieldType }] }],
          }),
        ],
      })

    // Two richText fields each define a `hero` block with DIFFERENT fields, so both
    // resolve to the `Hero` interface name.
    const config = {
      collections: [
        {
          slug: 'collisionTest',
          fields: [
            {
              name: 'rt1',
              type: 'richText',
              editor: heroEditor('title', 'text'),
            },
            {
              name: 'rt2',
              type: 'richText',
              editor: heroEditor('subtitle', 'number'),
            },
          ],
        },
      ],
    } as unknown as Config

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema } = configToJSONSchema(sanitizedConfig, 'text')
    const defs = jsonSchema.$defs!

    // Each differently-shaped `hero` gets its own interface (one clean, one hashed).
    const heroNames = Object.keys(defs).filter((k) => /^Hero(?:_[0-9A-F]{8})?$/.test(k))
    expect(heroNames).toHaveLength(2)

    // ...and they carry distinct field shapes (not a silent overwrite).
    const shapeOf = (name: string): string =>
      Object.keys((defs[name] as { properties: Record<string, unknown> }).properties)
        .sort()
        .join(',')
    expect(shapeOf(heroNames[0]!)).not.toBe(shapeOf(heroNames[1]!))
  })
})

test.describe('Lexical link fields interface generation', () => {
  // The node-union name is a content hash of the editor's nodes. A link node only carries a `$ref`
  // to its `LexicalLinkFields_<hash>` interface, whose *content* lives separately — so two editors
  // with identical nodes but different custom LinkFeature fields must not hash the same, or one
  // `LexicalLinkFields_<hash>` would overwrite the other and mistype a field.
  test('gives editors with identical nodes but different custom link fields distinct interfaces', () => {
    const linkEditor = (fieldName: string) =>
      lexicalEditor({
        features: [
          LinkFeature({
            fields: ({ defaultFields }) => [...defaultFields, { name: fieldName, type: 'text' }],
          }),
        ],
      })

    // Two richText fields with the same nodes, differing only in their custom link field.
    const config = {
      collections: [
        {
          slug: 'linkCollisionTest',
          fields: [
            { name: 'rt1', type: 'richText', editor: linkEditor('label') },
            { name: 'rt2', type: 'richText', editor: linkEditor('trackingId') },
          ],
        },
      ],
    } as unknown as Config

    const sanitizedConfig = sanitizeConfig(config)
    const { jsonSchema } = configToJSONSchema(sanitizedConfig, 'text')
    const defs = jsonSchema.$defs!

    // Each editor gets its own custom-link-fields interface (not a single shared, overwritten one).
    const linkFieldsNames = Object.keys(defs).filter((k) =>
      /^LexicalLinkFields_[0-9A-F]{8}$/.test(k),
    )
    expect(linkFieldsNames).toHaveLength(2)

    // ...and each carries its own custom field (`label` vs `trackingId`), not a silent overwrite.
    const propsOf = (name: string): string[] =>
      Object.keys((defs[name] as { properties: Record<string, unknown> }).properties).sort()
    expect(propsOf(linkFieldsNames[0]!)).not.toEqual(propsOf(linkFieldsNames[1]!))
  })

  test('preserves custom linkType options in JSON schema, input validation, and generated types', async () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'articles',
          fields: [
            {
              name: 'content',
              type: 'richText',
              editor: lexicalEditor({
                features: [
                  LinkFeature({
                    fields: ({ defaultFields }) =>
                      defaultFields.map((field) => {
                        if (field.name === 'linkType' && field.type === 'radio') {
                          return {
                            ...field,
                            options: [...field.options, { label: 'Email', value: 'email' }],
                          }
                        }

                        return field
                      }),
                  }),
                ],
              }),
            },
          ],
        },
      ],
    } as unknown as Config)
    ;(config as unknown as { db: { defaultIDType: string } }).db = {
      defaultIDType: 'text',
    }

    const { jsonSchema } = configToJSONSchema(config, 'text')
    const defs = jsonSchema.$defs!
    const linkFieldsNames = Object.keys(defs).filter((k) =>
      /^LexicalLinkFields_[0-9A-F]{8}$/.test(k),
    )
    expect(linkFieldsNames).toHaveLength(1)

    const linkFieldsDef = defs[linkFieldsNames[0]!] as {
      properties: { linkType: { enum: string[] } }
    }
    expect(linkFieldsDef.properties.linkType.enum).toEqual(['custom', 'internal', 'email'])

    const { types: generatedTypes } = await generateTypes(config, {
      log: false,
      returnString: true,
    })
    expect(generatedTypes).toMatch(
      new RegExp(
        `interface ${linkFieldsNames[0]} \\{[\\s\\S]*linkType: 'custom' \\| 'internal' \\| 'email'`,
      ),
    )
    expect(generatedTypes).toContain(linkFieldsNames[0]!)

    const req = {
      payload: {
        collections: { articles: { config: config.collections[0] } },
        config,
        db: { defaultIDType: 'text' },
      },
    } as unknown as Parameters<typeof validateCollectionData>[0]['req']

    expect(() =>
      validateCollectionData({
        slug: 'articles',
        data: {
          content: {
            root: {
              type: 'root',
              children: [
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'link',
                      children: [{ ...helloTextNode }],
                      direction: null,
                      fields: {
                        linkType: 'email',
                        newTab: false,
                        url: 'mailto:hello@example.com',
                      },
                      format: '',
                      indent: 0,
                    },
                  ],
                  direction: null,
                  format: '',
                  indent: 0,
                  textFormat: 0,
                  textStyle: '',
                },
              ],
              direction: null,
              format: '',
              indent: 0,
            },
          },
        },
        req,
      }),
    ).not.toThrow()

    expect(() =>
      validateCollectionData({
        slug: 'articles',
        data: {
          content: {
            root: {
              type: 'root',
              children: [
                {
                  type: 'paragraph',
                  children: [
                    {
                      type: 'link',
                      children: [{ ...helloTextNode }],
                      direction: null,
                      fields: {
                        linkType: 'invalidOption',
                        newTab: false,
                        url: 'https://example.com',
                      },
                      format: '',
                      indent: 0,
                    },
                  ],
                  direction: null,
                  format: '',
                  indent: 0,
                  textFormat: 0,
                  textStyle: '',
                },
              ],
              direction: null,
              format: '',
              indent: 0,
            },
          },
        },
        req,
      }),
    ).toThrow(ValidationError)
  })

  test('detects custom linkType options and custom fields nested inside a row', async () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'articles',
          fields: [
            {
              name: 'content',
              type: 'richText',
              editor: lexicalEditor({
                features: [
                  LinkFeature({
                    fields: ({ defaultFields }) => {
                      const linkTypeField = defaultFields.find(
                        (field) => field.name === 'linkType' && field.type === 'radio',
                      )
                      const remainingFields = defaultFields.filter(
                        (field) => field.name !== 'linkType',
                      )
                      const customLinkType =
                        linkTypeField?.type === 'radio'
                          ? {
                              ...linkTypeField,
                              options: [
                                ...linkTypeField.options,
                                { label: 'Anchor', value: 'anchor' },
                              ],
                            }
                          : undefined

                      return [
                        ...remainingFields,
                        ...(customLinkType
                          ? [
                              {
                                type: 'row' as const,
                                fields: [customLinkType],
                              },
                            ]
                          : []),
                        {
                          type: 'collapsible',
                          label: 'Advanced',
                          fields: [{ name: 'trackingId', type: 'text' }],
                        },
                      ]
                    },
                  }),
                ],
              }),
            },
          ],
        },
      ],
    } as unknown as Config)
    ;(config as unknown as { db: { defaultIDType: string } }).db = {
      defaultIDType: 'text',
    }

    const { jsonSchema } = configToJSONSchema(config, 'text')
    const defs = jsonSchema.$defs!
    const linkFieldsNames = Object.keys(defs).filter((k) =>
      /^LexicalLinkFields_[0-9A-F]{8}$/.test(k),
    )
    expect(linkFieldsNames).toHaveLength(1)

    const linkFieldsDef = defs[linkFieldsNames[0]!] as {
      properties: { linkType: { enum: string[] }; trackingId: unknown }
    }
    expect(linkFieldsDef.properties.linkType.enum).toEqual(['custom', 'internal', 'anchor'])
    expect(linkFieldsDef.properties.trackingId).toBeDefined()

    const { types: generatedTypes } = await generateTypes(config, {
      log: false,
      returnString: true,
    })
    expect(generatedTypes).toContain("'anchor'")
    expect(generatedTypes).toContain('trackingId')
  })

  test('gives editors with different custom linkType options distinct interfaces', () => {
    const linkEditorWithOption = (optionValue: string) =>
      lexicalEditor({
        features: [
          LinkFeature({
            fields: ({ defaultFields }) =>
              defaultFields.map((field) => {
                if (field.name === 'linkType' && field.type === 'radio') {
                  return {
                    ...field,
                    options: [...field.options, { label: optionValue, value: optionValue }],
                  }
                }

                return field
              }),
          }),
        ],
      })

    const sanitizedConfig = sanitizeConfig({
      collections: [
        {
          slug: 'linkOptionCollisionTest',
          fields: [
            { name: 'rt1', type: 'richText', editor: linkEditorWithOption('email') },
            { name: 'rt2', type: 'richText', editor: linkEditorWithOption('tel') },
          ],
        },
      ],
    } as unknown as Config)

    const { jsonSchema } = configToJSONSchema(sanitizedConfig, 'text')
    const linkFieldsNames = Object.keys(jsonSchema.$defs!).filter((k) =>
      /^LexicalLinkFields_[0-9A-F]{8}$/.test(k),
    )
    expect(linkFieldsNames).toHaveLength(2)
  })
})

test.describe('Lexical upload node type generation', () => {
  // The upload node's JSON Schema validates configured extra fields strictly, so the generated
  // TypeScript must expose them too - not erase them to `{ [k: string]: unknown }`.
  test('reflects UploadFeature extra fields in the generated upload node type', async () => {
    const config = {
      collections: [
        { slug: 'media', fields: [], upload: true },
        {
          slug: 'articles',
          fields: [
            {
              name: 'content',
              type: 'richText',
              editor: lexicalEditor({
                features: [
                  UploadFeature({
                    collections: {
                      media: { fields: [{ name: 'caption', type: 'text' }] },
                    },
                  }),
                ],
              }),
            },
          ],
        },
      ],
    } as unknown as Config

    const sanitizedConfig = sanitizeConfig(config)
    // `generateTypes` only needs the ID type - avoid standing up a DB adapter.
    ;(sanitizedConfig as unknown as { db: { defaultIDType: string } }).db = {
      defaultIDType: 'text',
    }

    const { types: generatedTypes } = await generateTypes(sanitizedConfig, {
      log: false,
      returnString: true,
    })

    // The configured `caption` upload field must survive into the generated upload node type,
    // not be erased to `{ [k: string]: unknown }`.
    expect(generatedTypes).toContain('caption')
  })
})

test.describe('Lexical inline block node type generation', () => {
  // A `BlocksFeature` with `blocks` but no `inlineBlocks` should not make the generated node union
  // claim the field can contain inline-block nodes - the editor can never produce one.
  test('omits the inline-block node type when no inline blocks are configured', async () => {
    const config = {
      collections: [
        {
          slug: 'articles',
          fields: [
            {
              name: 'content',
              type: 'richText',
              editor: lexicalEditor({
                features: [
                  BlocksFeature({
                    blocks: [
                      {
                        slug: 'myBlock',
                        fields: [{ name: 'title', type: 'text' }],
                      },
                    ],
                  }),
                ],
              }),
            },
          ],
        },
      ],
    } as unknown as Config

    const sanitizedConfig = sanitizeConfig(config)
    // `generateTypes` only needs the ID type - avoid standing up a DB adapter.
    ;(sanitizedConfig as unknown as { db: { defaultIDType: string } }).db = {
      defaultIDType: 'text',
    }

    const { types: generatedTypes } = await generateTypes(sanitizedConfig, {
      log: false,
      returnString: true,
    })

    // The configured block is part of the node union...
    expect(generatedTypes).toContain('SerializedBlockNode<MyBlock>')
    // ...but the union must not include an inline-block node
    expect(generatedTypes).not.toMatch(/SerializedInlineBlockNode<\s*\{\s*blockType:/)
  })

  test('generates a named block used in both a blocks field and the editor', () => {
    const mediaBlock: Block = {
      slug: 'mediaBlock',
      interfaceName: 'MediaBlock',
      fields: [{ name: 'caption', type: 'text' }],
    }
    const config = {
      collections: [
        {
          slug: 'pages',
          fields: [{ name: 'layout', type: 'blocks', blocks: [mediaBlock] }],
        },
        {
          slug: 'posts',
          fields: [
            {
              name: 'content',
              type: 'richText',
              editor: lexicalEditor({
                features: [BlocksFeature({ blocks: [mediaBlock] })],
              }),
            },
          ],
        },
      ],
    } as unknown as Config

    const definitionNames = Object.keys(
      configToJSONSchema(sanitizeConfig(config), 'text').jsonSchema.$defs!,
    )

    expect(definitionNames).toContain('MediaBlock')
    expect(definitionNames.filter((name) => /^MediaBlock_[0-9A-F]{8}$/.test(name))).toHaveLength(1)
  })
})

test.describe('Lexical node union naming', () => {
  const getNodeUnionDefinitions = ({
    collections,
  }: {
    collections: Record<string, unknown>[]
  }): Record<string, unknown> => {
    // Only `collections` matters for schema generation, so skip the rest of the config.
    const config = { collections } as unknown as Config
    const { jsonSchema } = configToJSONSchema(sanitizeConfig(config), 'text')

    return Object.fromEntries(
      Object.entries(jsonSchema.$defs!).filter(([name]) => name.startsWith('LexicalNodes_')),
    )
  }

  test('keeps the node union name when collections are added', () => {
    // Sanitizing a config resolves its editors in place, so each config needs its own collections.
    const articles = () => ({
      slug: 'articles',
      fields: [
        {
          name: 'content',
          type: 'richText',
          editor: lexicalEditor({
            features: [RelationshipFeature(), UploadFeature()],
          }),
        },
      ],
    })
    const media = () => ({ slug: 'media', fields: [], upload: true })

    const before = getNodeUnionDefinitions({
      collections: [articles(), media()],
    })
    const after = getNodeUnionDefinitions({
      collections: [
        articles(),
        media(),
        { slug: 'pages', fields: [] },
        { slug: 'documents', fields: [], upload: true },
      ],
    })

    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())

    // The union still lists the new collections, only its name stays the same.
    const afterSchemas = JSON.stringify(after)
    expect(afterSchemas).toContain("'pages'")
    expect(afterSchemas).toContain("'documents'")
  })

  test('keeps the output node union name when the first collections are added', () => {
    const articles = () => ({
      slug: 'articles',
      fields: [
        {
          name: 'content',
          type: 'richText',
          editor: lexicalEditor({
            features: [RelationshipFeature({ disabledCollections: ['articles'] }), UploadFeature()],
          }),
        },
      ],
    })
    const getOutputUnionNames = (collections: Record<string, unknown>[]) =>
      Object.keys(getNodeUnionDefinitions({ collections })).filter(
        (name) => !name.endsWith('_Input'),
      )

    const before = getOutputUnionNames([articles()])
    const after = getOutputUnionNames([
      articles(),
      { slug: 'pages', fields: [] },
      { slug: 'media', fields: [], upload: true },
    ])

    expect(before).toHaveLength(1)
    expect(after).toEqual(before)
  })

  test('gives editors that reference different collections distinct node unions', () => {
    const definitions = getNodeUnionDefinitions({
      collections: [
        {
          slug: 'articles',
          fields: [
            {
              name: 'allRelationships',
              type: 'richText',
              editor: lexicalEditor({ features: [RelationshipFeature()] }),
            },
            {
              name: 'pageRelationships',
              type: 'richText',
              editor: lexicalEditor({
                features: [RelationshipFeature({ enabledCollections: ['pages'] })],
              }),
            },
            {
              name: 'allUploads',
              type: 'richText',
              editor: lexicalEditor({ features: [UploadFeature()] }),
            },
            {
              name: 'otherUploads',
              type: 'richText',
              editor: lexicalEditor({
                features: [UploadFeature({ disabledCollections: ['media'] })],
              }),
            },
            {
              name: 'captionedUploads',
              type: 'richText',
              editor: lexicalEditor({
                features: [
                  UploadFeature({
                    collections: {
                      media: { fields: [{ name: 'caption', type: 'text' }] },
                    },
                  }),
                ],
              }),
            },
          ],
        },
        { slug: 'pages', fields: [] },
        { slug: 'media', fields: [], upload: true },
        { slug: 'documents', fields: [], upload: true },
      ],
    })

    const outputUnionNames = Object.keys(definitions).filter((name) => !name.endsWith('_Input'))
    expect(outputUnionNames).toHaveLength(5)
  })
})

test.describe('Lexical editor interfaceName', () => {
  const generateSchema = ({ fields }: { fields: Record<string, unknown>[] }) => {
    // Only `collections` and `typescript` matter for schema generation, so skip the rest of the config.
    const config = {
      collections: [
        { slug: 'articles', fields },
        { slug: 'pages', fields: [] },
      ],
      typescript: { generateInputTypes: true },
    } as unknown as Config
    return configToJSONSchema(sanitizeConfig(config), 'text').jsonSchema
  }

  test('names the node union after the editor', () => {
    const jsonSchema = generateSchema({
      fields: [
        {
          name: 'content',
          type: 'richText',
          editor: lexicalEditor({
            features: [RelationshipFeature()],
            interfaceName: 'ArticleNodes',
          }),
        },
      ],
    })

    const definitionNames = Object.keys(jsonSchema.$defs!)
    expect(definitionNames).toContain('ArticleNodes')
    expect(definitionNames).toContain('ArticleNodesInput')
    expect(definitionNames.filter((name) => name.startsWith('LexicalNodes_'))).toEqual([])

    const schemas = JSON.stringify(jsonSchema)
    expect(schemas).toContain('LexicalRichText<ArticleNodes>')
    expect(schemas).toContain('LexicalRichText<ArticleNodesInput>')
  })

  test('shares the name between editors that generate the same type', () => {
    const jsonSchema = generateSchema({
      fields: [
        {
          name: 'summary',
          type: 'richText',
          editor: lexicalEditor({ features: [], interfaceName: 'PlainNodes' }),
        },
        {
          name: 'notes',
          type: 'richText',
          editor: lexicalEditor({ features: [], interfaceName: 'PlainNodes' }),
        },
      ],
    })

    const definitionNames = Object.keys(jsonSchema.$defs!)
    expect(definitionNames).toContain('PlainNodes')
    // Without relationship or upload nodes, reading and writing use the same type.
    expect(definitionNames).not.toContain('PlainNodesInput')
  })

  test('shares the name between editors whose features are in a different order', () => {
    const jsonSchema = generateSchema({
      fields: [
        {
          name: 'summary',
          type: 'richText',
          editor: lexicalEditor({
            features: [LinkFeature(), HeadingFeature()],
            interfaceName: 'LinkedNodes',
          }),
        },
        {
          name: 'notes',
          type: 'richText',
          editor: lexicalEditor({
            features: [HeadingFeature(), LinkFeature()],
            interfaceName: 'LinkedNodes',
          }),
        },
      ],
    })

    const definitionNames = Object.keys(jsonSchema.$defs!)
    expect(definitionNames).toContain('LinkedNodes')
    expect(definitionNames).not.toContain('LinkedNodesInput')
  })

  test('throws when editors with the same name generate different types', () => {
    expect(() =>
      generateSchema({
        fields: [
          {
            name: 'summary',
            type: 'richText',
            editor: lexicalEditor({
              features: [],
              interfaceName: 'SharedNodes',
            }),
          },
          {
            name: 'content',
            type: 'richText',
            editor: lexicalEditor({
              features: [RelationshipFeature()],
              interfaceName: 'SharedNodes',
            }),
          },
        ],
      }),
    ).toThrow('interfaceName "SharedNodes" is used for different shapes')
  })

  test('throws when the name is also the interface of a collection', () => {
    expect(() =>
      generateSchema({
        fields: [
          {
            name: 'content',
            type: 'richText',
            editor: lexicalEditor({ features: [], interfaceName: 'Page' }),
          },
        ],
      }),
    ).toThrow('interfaceName "Page" is also the interface name of the "pages" collection')
  })

  test('throws when the input name is also the interface of a collection', () => {
    expect(() =>
      configToJSONSchema(
        sanitizeConfig({
          collections: [
            {
              slug: 'articles',
              fields: [
                {
                  name: 'content',
                  type: 'richText',
                  editor: lexicalEditor({
                    features: [RelationshipFeature()],
                    interfaceName: 'ArticleNodes',
                  }),
                },
              ],
            },
            {
              slug: 'drafts',
              fields: [],
              typescript: { interface: 'ArticleNodesInput' },
            },
          ],
          typescript: { generateInputTypes: true },
        } as unknown as Config),
        'text',
      ),
    ).toThrow(
      'interfaceName "ArticleNodesInput" is also the interface name of the "drafts" collection',
    )
  })

  test('throws when the name is also the select interface of a group', () => {
    expect(() =>
      generateSchema({
        fields: [
          {
            name: 'details',
            type: 'group',
            interfaceName: 'Details',
            fields: [{ name: 'title', type: 'text' }],
          },
          {
            name: 'content',
            type: 'richText',
            editor: lexicalEditor({
              features: [],
              interfaceName: 'Details_select',
            }),
          },
        ],
      }),
    ).toThrow('interfaceName "Details_select"')
  })

  test('keeps $ characters in the name', () => {
    const jsonSchema = generateSchema({
      fields: [
        {
          name: 'content',
          type: 'richText',
          editor: lexicalEditor({
            features: [],
            interfaceName: 'Article$$Nodes',
          }),
        },
      ],
    })

    expect(Object.keys(jsonSchema.$defs!)).toContain('Article$$Nodes')
    expect(JSON.stringify(jsonSchema)).not.toMatch(/Article\$Nodes/)
  })

  test.each([
    ['a collection definition', 'articles'],
    ['a type written as raw TypeScript', 'SerializedTextNode'],
  ])('throws when the name is also %s', (_, interfaceName) => {
    expect(() =>
      generateSchema({
        fields: [
          {
            name: 'content',
            type: 'richText',
            editor: lexicalEditor({ features: [], interfaceName }),
          },
        ],
      }),
    ).toThrow(`interfaceName "${interfaceName}" is also the name of a type or definition`)
  })

  test('throws when the name is also the generated name of an unnamed editor', () => {
    const unnamedEditor = {
      name: 'related',
      type: 'richText',
      editor: lexicalEditor({ features: [RelationshipFeature()] }),
    }
    const hashedName = Object.keys(generateSchema({ fields: [unnamedEditor] }).$defs!).find(
      (name) => name.startsWith('LexicalNodes_') && !name.endsWith('_Input'),
    )!

    expect(() =>
      generateSchema({
        fields: [
          {
            name: 'content',
            type: 'richText',
            editor: lexicalEditor({ features: [], interfaceName: hashedName }),
          },
          unnamedEditor,
        ],
      }),
    ).toThrow(`interfaceName "${hashedName}"`)
  })

  const namedEditorFields = (
    features: () => Parameters<typeof lexicalEditor>[0]['features'],
    names: string[],
  ) =>
    names.map((interfaceName) => ({
      name: `${interfaceName.toLowerCase()}Content`,
      type: 'richText',
      editor: lexicalEditor({ features, interfaceName }),
    }))

  test('makes a second name for the same editor an alias of the first', () => {
    const jsonSchema = generateSchema({
      fields: namedEditorFields(() => [RelationshipFeature()], ['PostNodes', 'PageNodes']),
    })

    const definitions = jsonSchema.$defs!
    expect(definitions.PostNodes).toHaveProperty('oneOf')
    expect(definitions.PageNodes).toEqual({ $ref: '#/$defs/PostNodes', tsType: 'PostNodes' })
    expect(definitions.PageNodesInput).toEqual({
      $ref: '#/$defs/PostNodesInput',
      tsType: 'PostNodesInput',
    })
    expect(JSON.stringify(jsonSchema)).toContain('LexicalRichText<PageNodes>')
  })

  test('aliases the shared input name when input and output are the same', () => {
    const jsonSchema = generateSchema({
      fields: namedEditorFields(() => [], ['PostNodes', 'PageNodes']),
    })

    const definitions = jsonSchema.$defs!
    expect(definitions.PageNodes).toEqual({ $ref: '#/$defs/PostNodes', tsType: 'PostNodes' })
    expect(definitions).not.toHaveProperty('PageNodesInput')
  })

  test('keeps separate types for named editors that generate different types', () => {
    const jsonSchema = generateSchema({
      fields: [
        ...namedEditorFields(() => [], ['PostNodes']),
        ...namedEditorFields(() => [HeadingFeature()], ['PageNodes']),
      ],
    })

    expect(jsonSchema.$defs!.PageNodes).toHaveProperty('oneOf')
  })

  test('keeps separate types for named editors with different custom link fields', () => {
    const linkFeature = (fieldName: string) => () => [
      LinkFeature({
        fields: ({ defaultFields }) => [...defaultFields, { name: fieldName, type: 'text' }],
      }),
    ]
    const jsonSchema = generateSchema({
      fields: [
        ...namedEditorFields(linkFeature('rel'), ['PostNodes']),
        ...namedEditorFields(linkFeature('target'), ['PageNodes']),
      ],
    })

    expect(jsonSchema.$defs!.PageNodes).toHaveProperty('oneOf')
  })

  test('generates the alias as a TypeScript type alias', async () => {
    const sanitizedConfig = sanitizeConfig({
      collections: [
        {
          slug: 'articles',
          fields: namedEditorFields(() => [], ['PostNodes', 'PageNodes']),
        },
      ],
    } as unknown as Config)
    ;(sanitizedConfig as unknown as { db: { defaultIDType: string } }).db = {
      defaultIDType: 'text',
    }

    const { types } = await generateTypes(sanitizedConfig, { log: false, returnString: true })

    expect(types).toContain('export type PageNodes = PostNodes')
    expect(types.match(/export type PostNodes =/g)).toHaveLength(1)
  })

  test('includes the content of an aliased editor once in the CLI and MCP input schema', () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'articles',
          fields: namedEditorFields(() => [HeadingFeature()], ['PostNodes', 'PageNodes']),
        },
      ],
    } as unknown as Config)
    const req = {
      payload: {
        collections: { articles: { config: config.collections[0] } },
        config,
        db: { defaultIDType: 'text' },
      },
    } as unknown as Parameters<typeof getCollectionInputSchema>[0]['req']

    const schema = getCollectionInputSchema({ collectionSlug: 'articles', req })!

    const headingDefinitions = Object.values(schema.$defs!).filter((definition) =>
      JSON.stringify(definition).includes('"heading"'),
    )
    expect(headingDefinitions).toHaveLength(1)
  })

  test('generates schemas quickly across many fields using multiple named editors', () => {
    const body = lexicalEditor({ interfaceName: 'BodyNodes' })
    const article = lexicalEditor({ interfaceName: 'ArticleNodes' })
    const note = lexicalEditor({
      features: ({ defaultFeatures }) => defaultFeatures.filter((f) => f.key !== 'link'),
      interfaceName: 'NoteNodes',
    })

    const fieldsOf = (prefix: string, editor: ReturnType<typeof lexicalEditor>) =>
      Array.from({ length: 300 }, (_, index) => ({
        name: `${prefix}${index}`,
        type: 'richText',
        editor,
      }))

    const jsonSchema = generateSchema({
      fields: [
        ...fieldsOf('body', body),
        ...fieldsOf('article', article),
        ...fieldsOf('note', note),
      ],
    })

    expect(jsonSchema.$defs?.ArticleNodes).toEqual({
      $ref: '#/$defs/BodyNodes',
      tsType: 'BodyNodes',
    })
    expect(jsonSchema.$defs?.NoteNodes).toHaveProperty('oneOf')
  }, 10_000)
})

async function findSeededLexicalDoc({ payload }: { payload: Payload }): Promise<LexicalField> {
  const { docs } = await payload.find({
    collection: lexicalFieldsSlug,
    depth: 0,
    overrideAccess: true,
    where: {
      title: {
        equals: lexicalDocData.title,
      },
    },
  })

  return docs[0] as LexicalField
}

const helloTextNode = {
  type: 'text',
  detail: 0,
  format: 0,
  mode: 'normal',
  style: '',
  text: 'Hello',
}

/**
 * Rich text with a single paragraph around `textNode`, written without `version` like an agent would.
 */
function createParagraphRichText({ textNode }: { textNode: Record<string, unknown> }) {
  return {
    root: {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [textNode],
          direction: null,
          format: '',
          indent: 0,
          textFormat: 0,
          textStyle: '',
        },
      ],
      direction: null,
      format: '',
      indent: 0,
    },
  }
}

/**
 * Returns the path of every subschema that has a `version` property or requires one.
 */
function findSchemasWithVersion({
  path = '#',
  schema,
}: {
  path?: string
  schema: unknown
}): string[] {
  if (!schema || typeof schema !== 'object') {
    return []
  }

  const schemaRecord = schema as Record<string, unknown>
  const properties = schemaRecord.properties as Record<string, unknown> | undefined
  const required = schemaRecord.required
  const hasVersion =
    (properties && 'version' in properties) ||
    (Array.isArray(required) && required.includes('version'))

  return [
    ...(hasVersion ? [path] : []),
    ...Object.entries(schemaRecord).flatMap(([key, value]) =>
      findSchemasWithVersion({ path: `${path}/${key}`, schema: value }),
    ),
  ]
}
