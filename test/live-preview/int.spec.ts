import {
  handleMessage as handleMessageImport,
  type LivePreviewMessageEvent,
  mergeData as mergeDataImport,
} from '@payloadcms/live-preview'
import { handleLivePreview, handlePreview } from '@payloadcms/ui/rsc'
import path from 'path'
import { createPayloadRequest, getFileByPath } from 'payload'
import { fileURLToPath } from 'url'
import { expect } from 'vitest'

import type { Media, Page, Post, Tenant } from './payload-types.js'

import { conditionalURLSlug, pagesSlug, postsSlug, tenantsSlug } from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

import type { CollectionPopulationRequestHandler } from '../../packages/live-preview/src/types.js'

import { test } from '../__helpers/int/vitest.js'

const suiteOptions = {
  config: './config.ts',
  resetBetweenTests: false,
}

test.suite('Collections - Live Preview', suiteOptions, () => {
  const serverURL: string = `http://localhost:${process.env.PORT || 3000}`

  let testPost: Post
  let tenant: Tenant
  let media: Media
  let handleMessage: (
    args: Omit<Parameters<typeof handleMessageImport>[0], 'requestHandler' | 'serverURL'>,
  ) => Promise<Record<string, any>> = handleMessageImport as any

  let mergeData: (
    args: Omit<Parameters<typeof mergeDataImport<any>>[0], 'requestHandler' | 'serverURL'>,
  ) => Promise<Record<string, any>> = mergeDataImport as any
  let createPageWithInitialData: (initialData: Partial<Page>) => Promise<Page>

  test.beforeAll(async ({ payloadInstance: payload, restClientInstance: restClient }) => {
    const requestHandler: CollectionPopulationRequestHandler = ({ data, endpoint }) => {
      const url = `/${endpoint}`
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Payload-HTTP-Method-Override': 'GET',
      }

      return restClient.POST(url as any, {
        body: JSON.stringify(data),
        credentials: 'include',
        headers,
      })
    }

    mergeData = async (args) => {
      return await mergeDataImport({
        ...args,
        serverURL,
        requestHandler,
      })
    }
    handleMessage = async (args) => {
      const newArgs: Parameters<typeof handleMessageImport>[0] = args as any
      newArgs.requestHandler = requestHandler
      newArgs.serverURL = serverURL

      if (newArgs.event) {
        // @ts-expect-error need to overwrite serverURL
        newArgs.event.origin = serverURL
      }

      return await handleMessageImport(newArgs)
    }

    createPageWithInitialData = async (initialData) => {
      await payload.db.deleteOne({
        collection: pagesSlug,
        where: {
          slug: {
            equals: 'testPage',
          },
        },
        returning: false,
      })

      return payload.create({
        collection: pagesSlug,
        depth: 0,
        data: {
          ...initialData,
          slug: 'testPage',
        } as Page,
        overrideAccess: true,
      })
    }

    tenant = await payload.create({
      collection: tenantsSlug,
      data: {
        title: 'Tenant 1',
        clientURL: `http://localhost:${process.env.PORT || 3000}`,
      },
      overrideAccess: true,
    })

    // Create image
    const filePath = path.resolve(dirname, './seed/image-1.jpg')
    const file = (await getFileByPath(filePath))!
    file.name = 'image-1.jpg'

    media = await payload.create({
      collection: 'media',
      data: {
        alt: 'Image 1',
      },
      file,
      overrideAccess: true,
    })

    testPost = await payload.create({
      collection: postsSlug,
      data: {
        slug: 'post-1',
        title: 'Test Post',
        tenant: tenant.id,
        localizedTitle: 'Test Post',
        hero: {
          type: 'highImpact',
          media: media.id,
        },
      },
      overrideAccess: true,
    })
  })

  test('handles `postMessage`', async () => {
    const handledMessage = await handleMessage({
      depth: 1,
      event: {
        data: {
          collectionSlug: postsSlug,
          data: {
            title: 'Test Page (Changed)',
          },
          type: 'payload-live-preview',
        },
      } as MessageEvent as LivePreviewMessageEvent<Page>,
      initialData: {
        title: 'Test Page',
        id: 1 as number | string,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        hero: {
          type: 'highImpact',
        },
        slug: 'testPage',
      } as Page,
    })

    expect(handledMessage.title).toEqual('Test Page (Changed)')
  })

  test('— strings - merges data', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const mergedData = await mergeData({
      depth: 1,
      incomingData: {
        ...initialData,
        title: 'Test Page (Changed)',
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(mergedData.title).toEqual('Test Page (Changed)')
  })

  test('— strings - merges localized data', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const mergedData = await mergeData({
      depth: 1,
      incomingData: {
        ...initialData,
        localizedTitle: 'Test Page (Changed)',
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(mergedData.localizedTitle).toEqual('Test Page (Changed)')
  })

  test('— arrays - can clear all rows', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
      arrayOfRelationships: [
        {
          id: '123',
          relationshipInArrayMonoHasOne: testPost.id,
        },
      ],
    })

    const mergedData = await mergeData({
      depth: 1,
      incomingData: {
        ...initialData,
        arrayOfRelationships: [],
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(mergedData.arrayOfRelationships).toEqual([])

    // do the same but with arrayOfRelationships: 0

    const mergedData2 = await mergeData({
      depth: 1,
      incomingData: {
        ...initialData,
        arrayOfRelationships: 0, // this is how form state represents an empty array
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(mergedData2.arrayOfRelationships).toEqual([])
  })

  test('— uploads - adds and removes media', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    // Add upload
    const mergedData = await mergeData({
      depth: 1,
      incomingData: {
        ...initialData,
        hero: {
          type: 'highImpact',
          media: media.id,
        },
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(mergedData.hero.media).toMatchObject(media)

    // Add upload
    const mergedDataWithoutUpload = await mergeData({
      depth: 1,
      incomingData: {
        ...mergedData,
        hero: {
          type: 'highImpact',
          media: null,
        },
      },
      initialData: mergedData,
      collectionSlug: pagesSlug,
    })

    expect(mergedDataWithoutUpload.hero.media).toBeFalsy()
  })

  test('— uploads - populates within Lexical rich text editor', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    // Add upload
    const merge1 = await mergeData({
      depth: 1,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        richTextLexical: {
          root: {
            type: 'root',
            format: '',
            indent: 0,
            version: 1,
            children: [
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'Hello, world!',
                    type: 'text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1,
              },
              {
                format: '',
                type: 'upload',
                relationTo: 'media',
                version: 1,
                value: media.id,
              },
            ],
            direction: 'ltr',
          },
        },
      },
      initialData,
    })

    expect(merge1.richTextLexical.root.children).toHaveLength(2)
    expect(merge1.richTextLexical.root.children[1].value).toMatchObject(media)

    // Remove upload
    const merge2 = await mergeData({
      depth: 1,
      collectionSlug: pagesSlug,
      incomingData: {
        ...merge1,
        richTextLexical: {
          root: {
            type: 'root',
            format: '',
            indent: 0,
            version: 1,
            children: [
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'Hello, world!',
                    type: 'text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1,
              },
            ],
            direction: 'ltr',
          },
        },
      },
      initialData,
    })

    expect(merge2.richTextLexical.root.children).toHaveLength(1)
    expect(merge2.richTextLexical.root.children[0].value).toBeFalsy()
    expect(merge2.richTextLexical.root.children[0].type).toEqual('paragraph')
  })

  test('— relationships - populates monomorphic has one relationships', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const merge1 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        relationshipMonoHasOne: testPost.id,
      },
      initialData,
    })

    expect(merge1.relationshipMonoHasOne).toMatchObject(testPost)
  })

  test('— relationships - populates monomorphic has many relationships', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const merge1 = await mergeData({
      depth: 2,
      incomingData: {
        ...initialData,
        relationshipMonoHasMany: [testPost.id],
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(merge1.relationshipMonoHasMany).toMatchObject([testPost])
  })

  test('— relationships - populates polymorphic has one relationships', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const merge1 = await mergeData({
      depth: 2,
      incomingData: {
        ...initialData,
        relationshipPolyHasOne: { value: testPost.id, relationTo: postsSlug },
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(merge1.relationshipPolyHasOne).toMatchObject({
      value: testPost,
      relationTo: postsSlug,
    })
  })

  test('— relationships - populates polymorphic has many relationships', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const merge1 = await mergeData({
      depth: 2,
      incomingData: {
        ...initialData,
        relationshipPolyHasMany: [{ value: testPost.id, relationTo: postsSlug }],
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(merge1.relationshipPolyHasMany).toMatchObject([
      { value: testPost, relationTo: postsSlug },
    ])
  })

  test('— relationships - can clear relationships', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
      relationshipMonoHasOne: testPost.id,
      relationshipMonoHasMany: [testPost.id],
      relationshipPolyHasOne: { value: testPost.id, relationTo: postsSlug },
      relationshipPolyHasMany: [{ value: testPost.id, relationTo: postsSlug }],
    })

    const merge2 = await mergeData({
      depth: 1,
      incomingData: {
        relationshipMonoHasOne: null,
        relationshipMonoHasMany: [],
        relationshipPolyHasOne: null,
        relationshipPolyHasMany: [],
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(merge2.relationshipMonoHasOne).toBeFalsy()
    expect(merge2.relationshipMonoHasMany).toEqual([])
    expect(merge2.relationshipPolyHasOne).toBeFalsy()
    expect(merge2.relationshipPolyHasMany).toEqual([])
  })

  test('— relationships - populates within tabs', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const merge1 = await mergeData({
      depth: 2,
      incomingData: {
        ...initialData,
        tab: {
          relationshipInTab: testPost.id,
        },
      },
      initialData,
      collectionSlug: pagesSlug,
    })

    expect(merge1.tab.relationshipInTab).toMatchObject(testPost)
  })

  test('— relationships - populates within arrays', async () => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    const merge1 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        arrayOfRelationships: [
          {
            id: '123',
            relationshipInArrayMonoHasOne: testPost.id,
            relationshipInArrayMonoHasMany: [testPost.id],
            relationshipInArrayPolyHasOne: {
              value: testPost.id,
              relationTo: postsSlug,
            },
            relationshipInArrayPolyHasMany: [
              {
                value: testPost.id,
                relationTo: postsSlug,
              },
            ],
          },
        ],
      },
      initialData,
    })

    expect(merge1.arrayOfRelationships).toHaveLength(1)
    expect(merge1.arrayOfRelationships).toMatchObject([
      {
        id: '123',
        relationshipInArrayMonoHasOne: testPost,
        relationshipInArrayMonoHasMany: [testPost],
        relationshipInArrayPolyHasOne: {
          value: testPost,
          relationTo: postsSlug,
        },
        relationshipInArrayPolyHasMany: [
          {
            value: testPost,
            relationTo: postsSlug,
          },
        ],
      },
    ])

    // Add a new block before the populated one, then check to see that the relationship is still populated
    const merge2 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        ...merge1,
        arrayOfRelationships: [
          {
            id: '456',
            relationshipInArrayMonoHasOne: undefined,
            relationshipInArrayMonoHasMany: [],
            relationshipInArrayPolyHasOne: undefined,
            relationshipInArrayPolyHasMany: [],
          },
          {
            id: '123',
            relationshipInArrayMonoHasOne: testPost.id,
            relationshipInArrayMonoHasMany: [testPost.id],
            relationshipInArrayPolyHasOne: {
              value: testPost.id,
              relationTo: postsSlug,
            },
            relationshipInArrayPolyHasMany: [
              {
                value: testPost.id,
                relationTo: postsSlug,
              },
            ],
          },
        ],
      },
      initialData: merge1,
    })

    expect(merge2.arrayOfRelationships).toHaveLength(2)
    expect(merge2.arrayOfRelationships).toMatchObject([
      {
        id: '456',
      },
      {
        id: '123',
        relationshipInArrayMonoHasOne: testPost,
        relationshipInArrayMonoHasMany: [testPost],
        relationshipInArrayPolyHasOne: {
          value: testPost,
          relationTo: postsSlug,
        },
        relationshipInArrayPolyHasMany: [
          {
            value: testPost,
            relationTo: postsSlug,
          },
        ],
      },
    ])
  })

  async function lexicalTest(fieldName: string) {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    // Add a relationship
    const merge1 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        [fieldName]: {
          root: {
            type: 'root',
            format: '',
            indent: 0,
            version: 1,
            children: [
              {
                format: '',
                type: 'relationship',
                version: 1,
                relationTo: postsSlug,
                value: {
                  id: testPost.id,
                },
              },
              {
                children: [],
                direction: null,
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1,
              },
              {
                format: '',
                type: 'upload',
                version: 1,
                fields: null,
                relationTo: 'media',
                value: {
                  id: media.id,
                },
              },
            ],
            direction: null,
          },
        },
      },
      initialData,
    })

    expect(merge1[fieldName].root.children).toHaveLength(3)
    expect(merge1[fieldName].root.children[0].type).toEqual('relationship')
    expect(merge1[fieldName].root.children[0].value).toMatchObject(testPost)
    expect(merge1[fieldName].root.children[1].type).toEqual('paragraph')
    expect(merge1[fieldName].root.children[2].type).toEqual('upload')
    expect(merge1[fieldName].root.children[2].value).toMatchObject(media)

    // Add a node before the populated one
    const merge2 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        ...merge1,
        [fieldName]: {
          root: {
            type: 'root',
            format: '',
            indent: 0,
            version: 1,
            children: [
              {
                format: '',
                type: 'relationship',
                version: 1,
                relationTo: postsSlug,
                value: {
                  id: testPost.id,
                },
              },
              {
                children: [],
                direction: null,
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1,
              },
              {
                children: [],
                direction: null,
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1,
              },
              {
                format: '',
                type: 'upload',
                version: 1,
                fields: null,
                relationTo: 'media',
                value: {
                  id: media.id,
                },
              },
            ],
            direction: null,
          },
        },
      },
      initialData: merge1,
    })

    expect(merge2[fieldName].root.children).toHaveLength(4)
    expect(merge2[fieldName].root.children[0].type).toEqual('relationship')
    expect(merge2[fieldName].root.children[0].value).toMatchObject(testPost)
    expect(merge2[fieldName].root.children[1].type).toEqual('paragraph')
    expect(merge2[fieldName].root.children[2].type).toEqual('paragraph')
    expect(merge2[fieldName].root.children[3].type).toEqual('upload')
    expect(merge2[fieldName].root.children[3].value).toMatchObject(media)
  }

  test('— relationships - populates within Lexical rich text editor', async () => {
    await lexicalTest('richTextLexical')
  })

  test('— relationships - populates within Localized Lexical rich text editor', async () => {
    await lexicalTest('richTextLexicalLocalized')
  })

  test('— relationships - re-populates externally updated relationships', async ({ payload }) => {
    const initialData = await createPageWithInitialData({
      title: 'Test Page',
    })

    // Populate the relationships
    const merge1 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        title: 'Test Page',
        relationshipMonoHasOne: testPost.id,
        relationshipMonoHasMany: [testPost.id],
        relationshipPolyHasOne: { value: testPost.id, relationTo: postsSlug },
        relationshipPolyHasMany: [{ value: testPost.id, relationTo: postsSlug }],
      },
      initialData,
    })

    merge1.id = initialData.id

    expect(merge1.relationshipMonoHasOne).toMatchObject(testPost)
    expect(merge1.relationshipMonoHasMany).toMatchObject([testPost])

    expect(merge1.relationshipPolyHasOne).toMatchObject({
      value: testPost,
      relationTo: postsSlug,
    })

    expect(merge1.relationshipPolyHasMany).toMatchObject([
      { value: testPost, relationTo: postsSlug },
    ])

    // Update the test post
    const updatedTestPost = await payload.update({
      collection: postsSlug,
      id: testPost.id,
      data: {
        title: 'Test Post (Recently Updated)',
      },
      overrideAccess: true,
    })

    const merge2 = await mergeData({
      depth: 2,
      collectionSlug: pagesSlug,
      incomingData: {
        title: 'Test Page',
        relationshipMonoHasOne: testPost.id,
        relationshipMonoHasMany: [testPost.id],
        relationshipPolyHasOne: { value: testPost.id, relationTo: postsSlug },
        relationshipPolyHasMany: [{ value: testPost.id, relationTo: postsSlug }],
      },
      initialData: merge1,
    })

    expect(merge2.relationshipMonoHasOne).toMatchObject(updatedTestPost)
    expect(merge2.relationshipMonoHasMany).toMatchObject([updatedTestPost])

    expect(merge2.relationshipPolyHasOne).toMatchObject({
      value: updatedTestPost,
      relationTo: postsSlug,
    })

    expect(merge2.relationshipPolyHasMany).toMatchObject([
      { value: updatedTestPost, relationTo: postsSlug },
    ])
  })

  test('— relationships - populates localized relationships', async ({ payload }) => {
    const post = await payload.create({
      collection: postsSlug,
      data: {
        title: 'Test Post',
        slug: 'test-post',
        hero: {
          type: 'highImpact',
          media: media.id,
        },
        localizedTitle: 'Test Post Spanish',
      },
      locale: 'es',
      overrideAccess: true,
    })

    await payload.update({
      id: post.id,
      locale: 'en',
      collection: postsSlug,
      data: {
        localizedTitle: 'Test Post English',
      },
      overrideAccess: true,
    })

    const page = await payload.create({
      collection: pagesSlug,
      data: {
        title: 'Test Page',
        hero: { type: 'none' },
        slug: 'testpage',
      },
      locale: 'en',
      overrideAccess: true,
    })

    const initialData = await createPageWithInitialData({
      ...page,
      relationToLocalized: post.id,
    })

    // Populate the relationships
    const merge1 = await mergeData({
      depth: 1,
      incomingData: {
        ...initialData,
        relationToLocalized: post.id,
      },
      initialData,
      locale: 'es',
      collectionSlug: pagesSlug,
    })

    expect(merge1.relationToLocalized).toHaveProperty('localizedTitle', 'Test Post Spanish')
  })

  test('— blocks - adds, reorders, and removes blocks', async () => {
    const block1ID = '123'
    const block2ID = '456'

    const initialData = await createPageWithInitialData({
      title: 'Test Page',
      layout: [
        {
          blockType: 'cta',
          id: block1ID,
          richText: [
            {
              type: 'paragraph',
              text: 'Block 1 (Position 1)',
            },
          ],
        },
        {
          blockType: 'cta',
          id: block2ID,
          richText: [
            {
              type: 'paragraph',
              text: 'Block 2 (Position 2)',
            },
          ],
        },
      ],
    })

    // Reorder the blocks
    const merge1 = await mergeData({
      depth: 1,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        layout: [
          {
            blockType: 'cta',
            id: block2ID,
            richText: [
              {
                type: 'paragraph',
                text: 'Block 2 (Position 1)',
              },
            ],
          },
          {
            blockType: 'cta',
            id: block1ID,
            richText: [
              {
                type: 'paragraph',
                text: 'Block 1 (Position 2)',
              },
            ],
          },
        ],
      },
      initialData,
    })

    // Check that the blocks have been reordered
    expect(merge1.layout).toHaveLength(2)
    expect(merge1.layout[0].id).toEqual(block2ID)
    expect(merge1.layout[1].id).toEqual(block1ID)
    expect(merge1.layout[0].richText[0].text).toEqual('Block 2 (Position 1)')
    expect(merge1.layout[1].richText[0].text).toEqual('Block 1 (Position 2)')

    // Remove a block
    const merge2 = await mergeData({
      depth: 1,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        layout: [
          {
            blockType: 'cta',
            id: block2ID,
            richText: [
              {
                type: 'paragraph',
                text: 'Block 2 (Position 1)',
              },
            ],
          },
        ],
      },
      initialData,
    })

    // Check that the block has been removed
    expect(merge2.layout).toHaveLength(1)
    expect(merge2.layout[0].id).toEqual(block2ID)
    expect(merge2.layout[0].richText[0].text).toEqual('Block 2 (Position 1)')

    // Remove the last block to ensure that all blocks can be cleared
    const merge3 = await mergeData({
      depth: 1,
      collectionSlug: pagesSlug,
      incomingData: {
        ...initialData,
        layout: [],
      },
      initialData,
    })

    // Check that the block has been removed
    expect(merge3.layout).toHaveLength(0)
  })

  test('should pass the frontendURL of the document to the preview functions', async ({
    payload,
  }) => {
    const doc = await payload.create({
      collection: conditionalURLSlug,
      data: { enabled: true },
      overrideAccess: true,
    })

    const req = await createPayloadRequest({ payload })
    const args = {
      collectionSlug: conditionalURLSlug,
      config: payload.config,
      data: doc,
      operation: 'update' as const,
      req,
    }

    const { previewURL } = await handlePreview(args)
    const { livePreviewURL } = await handleLivePreview(args)

    await payload.delete({ id: doc.id, collection: conditionalURLSlug, overrideAccess: true })

    expect(doc).not.toHaveProperty('frontendURL')
    expect(previewURL).toBe('/live-preview/static')
    expect(livePreviewURL).toBe('/live-preview/static')
  })

  test('should pass the frontendURL from form state to the preview functions', async ({
    payload,
  }) => {
    const req = await createPayloadRequest({ payload })
    const args = {
      collectionSlug: conditionalURLSlug,
      config: payload.config,
      data: { id: 'unsaved', enabled: true, frontendURL: '/from-form-state' },
      operation: 'update' as const,
      req,
    }

    const { previewURL } = await handlePreview(args)
    const { livePreviewURL } = await handleLivePreview(args)

    expect(previewURL).toBe('/from-form-state')
    expect(livePreviewURL).toBe('/from-form-state')
  })
})
