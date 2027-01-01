import type { GraphQLInputObjectType } from 'graphql'
import type { Payload } from 'payload'

import { configToSchema } from '@payloadcms/graphql'
import { GraphQLNonNull } from 'graphql'
import path from 'path'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'
import type { Home } from './payload-types.js'

import { idToString } from '../__helpers/shared/idToString.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'

let payload: Payload
let restClient: NextRESTClient

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('graphql', () => {
  beforeAll(async () => {
    ;({ payload, restClient } = await initPayloadInt(dirname))
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('graphql', () => {
    it('should return 404 when GraphQL is disabled', async () => {
      const originalDisable = payload.config.graphQL?.disable

      payload.config.graphQL.disable = true

      try {
        const response = await restClient.GRAPHQL_POST({
          body: JSON.stringify({
            query: `query {
          Posts {
            docs {
              id
            }
          }
        }`,
          }),
        })

        expect(response.status).toBe(404)
      } finally {
        payload.config.graphQL.disable = originalDisable
      }
    })

    it('should not be able to query introspection', async () => {
      const query = `query {
        __schema {
          queryType {
            name
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({ query }),
        })
        .then((res) => res.json())

      expect(response.errors[0].message).toMatch(
        'GraphQL introspection is not allowed, but the query contained __schema or __type',
      )
    })

    it('should respect maxComplexity', async () => {
      const post = await payload.create({
        collection: 'posts',
        data: {
          title: 'example post',
        },
      })
      await payload.update({
        collection: 'posts',
        id: post.id,
        data: {
          relationToSelf: post.id,
        },
      })

      const query = `query {
        Post(id: ${idToString(post.id, payload)}) {
          title
          relationToSelf {
            id
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({ query }),
        })
        .then((res) => res.json())

      expect(response.errors[0].message).toMatch(
        'The query exceeds the maximum complexity of 800. Actual complexity is 804',
      )
    })

    it('should sanitize hyphenated field names to snake case', async () => {
      const post = await payload.create({
        collection: 'posts',
        data: {
          title: 'example post',
          'hyphenated-name': 'example-hyphenated-name',
        },
      })

      const query = `query {
        Post(id: ${idToString(post.id, payload)}) {
          title
          hyphenated_name
        }
      }`

      const { data } = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())
      const res = data.Post

      expect(res.hyphenated_name).toStrictEqual('example-hyphenated-name')
    })

    it('should not error because of non nullable fields', async () => {
      await payload.delete({ collection: 'posts', where: {} })

      // this is an array if any errors
      const res_1 = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `
query {
  Posts {
    docs {
      title
    }
    prevPage
  }
}
        `,
          }),
        })
        .then((res) => res.json())
      expect(res_1.errors).toBeFalsy()

      await payload.create({
        collection: 'posts',
        data: { title: 'any-title' },
      })

      const res_2 = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({
            query: `
query {
  Posts(limit: 1) {
    docs {
      title
    }
  }
}
        `,
          }),
        })
        .then((res) => res.json())
      expect(res_2.errors).toBeFalsy()
    })

    it('should handle blocks with select: true', async () => {
      const createdPost = await payload.create({
        collection: 'posts',
        data: {
          title: 'Test Post with Blocks',
          contentBlockField: [
            {
              blockType: 'content',
              text: 'Hello World from Block',
            },
          ],
        },
      })

      // Query without select: true
      const queryWithoutSelect = `query {
        Post(id: ${idToString(createdPost.id, payload)}) {
          title
          contentBlockField {
            ... on Content {
              text
            }
          }
        }
      }`

      const responseWithoutSelect = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithoutSelect }) })
        .then((res) => res.json())

      expect(responseWithoutSelect.errors).toBeFalsy()
      expect(responseWithoutSelect.data.Post.title).toBe('Test Post with Blocks')
      expect(responseWithoutSelect.data.Post.contentBlockField).toHaveLength(1)
      expect(responseWithoutSelect.data.Post.contentBlockField[0].text).toBe(
        'Hello World from Block',
      )

      // Query with select: true
      const queryWithSelect = `query {
        Posts(select: true, where: { id: { equals: ${idToString(createdPost.id, payload)} } }) {
          docs {
            title
            contentBlockField {
              ... on Content {
                text
              }
            }
          }
        }
      }`

      const responseWithSelect = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithSelect }) })
        .then((res) => res.json())

      expect(responseWithSelect.errors).toBeFalsy()
      expect(responseWithSelect.data.Posts.docs).toHaveLength(1)
      expect(responseWithSelect.data.Posts.docs[0].title).toBe('Test Post with Blocks')
      expect(responseWithSelect.data.Posts.docs[0].contentBlockField).toHaveLength(1)
      expect(responseWithSelect.data.Posts.docs[0].contentBlockField[0].text).toBe(
        'Hello World from Block',
      )

      await payload.delete({
        collection: 'posts',
        id: createdPost.id,
      })
    })

    describe('select projection', () => {
      const createdPostIDs: (number | string)[] = []
      let originalTopPosts: Home['topPosts'] | undefined

      afterEach(async () => {
        if (originalTopPosts !== undefined) {
          await payload.db.updateGlobal({ slug: 'home', data: { topPosts: originalTopPosts } })
          originalTopPosts = undefined
        }
        for (const id of createdPostIDs) {
          await payload.delete({ collection: 'posts', id })
        }
        createdPostIDs.length = 0
      })

      it('should keep a relationship selection inside an aliased array', async () => {
        originalTopPosts = (await payload.findGlobal({ slug: 'home', depth: 0 })).topPosts
        const post = await payload.create({
          collection: 'posts',
          data: { title: 'Aliased array post' },
        })
        createdPostIDs.push(post.id)

        await payload.updateGlobal({
          slug: 'home',
          data: { topPosts: [{ caption: 'Featured', post: post.id }] },
        })

        const query = `query {
          Home(select: true) {
            featured: topPosts { post { title } }
          }
        }`

        const { data, errors } = await restClient
          .GRAPHQL_POST({ body: JSON.stringify({ query }) })
          .then((response) => response.json())

        expect(errors).toBeUndefined()
        expect(data.Home.featured).toEqual([
          expect.objectContaining({ post: { title: 'Aliased array post' } }),
        ])
      })
    })

    it('should not error when querying a global with a deleted relationship in an array', async () => {
      const post1 = await payload.create({
        collection: 'posts',
        data: {
          title: 'Post 1',
        },
      })

      await payload.updateGlobal({
        slug: 'home',
        data: {
          topPosts: [
            {
              post: post1.id,
              caption: 'The best post out there',
            },
          ],
        },
      })

      const query = `query {
        Home {
          topPosts {
            post {
              title
            }
          }
        }
      }`

      const beforeDelete = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())

      expect(beforeDelete.errors).toBeUndefined()
      expect(beforeDelete.data.Home.topPosts).toEqual([
        expect.objectContaining({ post: { title: 'Post 1' } }),
      ])

      await payload.delete({
        collection: 'posts',
        id: post1.id,
      })

      const afterDelete = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())

      expect(afterDelete.errors).toBeUndefined()
    })

    describe('names that GraphQL does not allow', () => {
      const input = `{
        my_text: "text"
        my_group: { group_text: "group" }
        my_array: [{ row_text: "row" }]
        my_tab: { tab_text: "tab" }
        unnamed_tab_text: "unnamed"
      }`

      const stored = {
        'my-array': [expect.objectContaining({ 'row-text': 'row' })],
        'my-group': { 'group-text': 'group' },
        'my-tab': { 'tab-text': 'tab' },
        'my-text': 'text',
        'unnamed-tab-text': 'unnamed',
      }

      const sendQuery = async (restClient: NextRESTClient, query: string) => {
        const response = await restClient.GRAPHQL_POST({ body: JSON.stringify({ query }) })
        const { data, errors } = await response.json()

        expect(errors).toBeUndefined()

        return data
      }

      afterEach(async () => {
        await payload.delete({ collection: 'sanitized-names', where: { id: { exists: true } } })
      })

      it('should store the values on create', async () => {
        const { createSanitizedName } = await sendQuery(
          restClient,
          `mutation { createSanitizedName(data: ${input}) { id my_text my_tab { tab_text } } }`,
        )

        expect(createSanitizedName).toMatchObject({ my_tab: { tab_text: 'tab' }, my_text: 'text' })

        const doc = await payload.findByID({
          id: createSanitizedName.id,
          collection: 'sanitized-names',
        })

        expect(doc).toMatchObject(stored)
      })

      it('should store the values on update', async () => {
        const { id } = await payload.create({ collection: 'sanitized-names', data: {} })

        await sendQuery(
          restClient,
          `mutation { updateSanitizedName(id: ${idToString(id, payload)}, data: ${input}) { id } }`,
        )

        const doc = await payload.findByID({ id, collection: 'sanitized-names' })

        expect(doc).toMatchObject(stored)
      })

      it('should store the values on duplicate', async () => {
        const { id } = await payload.create({ collection: 'sanitized-names', data: {} })

        const { duplicateSanitizedName } = await sendQuery(
          restClient,
          `mutation { duplicateSanitizedName(id: ${idToString(id, payload)}, data: ${input}) { id } }`,
        )

        const doc = await payload.findByID({
          id: duplicateSanitizedName.id,
          collection: 'sanitized-names',
        })

        expect(doc).toMatchObject(stored)
      })

      it('should store the values on global update', async () => {
        await sendQuery(
          restClient,
          `mutation { updateSanitizedNamesGlobal(data: ${input}) { my_text } }`,
        )

        const doc = await payload.findGlobal({ slug: 'sanitized-names-global' })

        expect(doc).toMatchObject(stored)
      })

      it('should return a named tab with select: true', async () => {
        const { id } = await payload.create({
          collection: 'sanitized-names',
          data: { 'my-tab': { 'tab-text': 'tab' } },
        })

        const { SanitizedName } = await sendQuery(
          restClient,
          `query { SanitizedName(id: ${idToString(id, payload)}, select: true) { my_tab { tab_text } } }`,
        )

        expect(SanitizedName.my_tab.tab_text).toBe('tab')
      })
    })

    describe('nullable schema types', () => {
      it('should not mark required virtual fields as non-null in the mutation input type', () => {
        const { schema } = configToSchema(payload.config)
        const inputType = schema.getType('mutationVirtualFieldInput') as GraphQLInputObjectType
        const fields = inputType.getFields()

        expect(fields.requiredTitle!.type instanceof GraphQLNonNull).toBe(true)
        expect(fields.virtualComputed!.type instanceof GraphQLNonNull).toBe(false)
        expect(fields.virtualFromRelation!.type instanceof GraphQLNonNull).toBe(false)
      })
    })
  })
})
