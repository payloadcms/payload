import type { Payload } from 'payload'

import { randomUUID } from 'crypto'
import path from 'path'
import { deepCopyObject } from 'payload'
import { assert } from 'ts-essentials'
import { fileURLToPath } from 'url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'
import type {
  ArrayBlocksSelect,
  ArraySelect,
  Config,
  DeepPost,
  GlobalPost,
  LocalizedPost,
  Page,
  Point,
  Post,
  User,
  VersionedPost,
} from './payload-types.js'

import { devUser } from '../credentials.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'

let payload: Payload
let restClient: NextRESTClient

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

describe('Select', () => {
  // --__--__--__--__--__--__--__--__--__
  // Boilerplate test setup/teardown
  // --__--__--__--__--__--__--__--__--__
  beforeAll(async () => {
    const initialized = await initPayloadInt(dirname)
    assert(initialized.payload)
    assert(initialized.restClient)
    ;({ payload, restClient } = initialized)
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('Array selected as a whole returns tabled fields', () => {
    let doc: ArraySelect
    let docId: number | string

    beforeAll(async () => {
      const rel1 = await payload.create({ collection: 'rels', data: { text: 'rel-1' } })
      const rel2 = await payload.create({ collection: 'rels', data: { text: 'rel-2' } })

      doc = await payload.create({
        collection: 'array-select',
        depth: 0,
        data: {
          title: 'Doc',
          items: [
            {
              label: 'Home',
              one: rel1.id,
              poly: { relationTo: 'rels', value: rel1.id },
              many: [rel1.id, rel2.id],
              polyMany: [{ relationTo: 'rels', value: rel2.id }],
              tags: ['a', 'b'],
              weights: [1, 2],
            },
          ],
        },
      })
      docId = doc.id
    })

    // Selecting the array as a whole must still return values stored in side tables
    // (`_rels`, `_texts`, `_numbers`): polymorphic and has-many relationships, and
    // has-many text/number. These previously came back empty/missing.
    it('include select `{ items: true }` returns relationship and has-many values', async () => {
      const res = await payload.findByID({
        collection: 'array-select',
        id: docId,
        depth: 0,
        select: { items: true },
      })

      expect(res).toStrictEqual({ id: docId, items: doc.items })
    })

    it('exclude select `{ title: false }` returns relationship and has-many values', async () => {
      const res = await payload.findByID({
        collection: 'array-select',
        id: docId,
        depth: 0,
        select: { title: false },
      })

      expect(res).toStrictEqual({
        id: docId,
        items: doc.items,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      })
    })
  })

  describe('Array selected as a whole returns tabled fields of nested blocks', () => {
    let doc: ArrayBlocksSelect
    let docId: number | string

    beforeAll(async () => {
      const rel = await payload.create({ collection: 'rels', data: { text: 'rel' } })

      doc = await payload.create({
        collection: 'array-blocks-select',
        depth: 0,
        data: {
          title: 'Doc',
          items: [{ content: [{ blockType: 'tagged', tags: ['a', 'b'], many: [rel.id] }] }],
        },
      })
      docId = doc.id
    })

    it('include select `{ items: true }` returns has-many values inside blocks', async () => {
      const res = await payload.findByID({
        collection: 'array-blocks-select',
        id: docId,
        depth: 0,
        select: { items: true },
      })

      expect(res).toStrictEqual({ id: docId, items: doc.items })
    })

    it('exclude select `{ title: false }` returns has-many values inside blocks', async () => {
      const res = await payload.findByID({
        collection: 'array-blocks-select',
        id: docId,
        depth: 0,
        select: { title: false },
      })

      expect(res).toStrictEqual({
        id: docId,
        items: doc.items,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      })
    })
  })

  describe('Local API - Base', () => {
    let post: Post
    let postId: number | string

    let point: Point
    let pointId: number | string

    beforeAll(async () => {
      post = await createPost()
      postId = post.id

      point = await createPoint()
      pointId = point.id
    })

    describe('Include mode', () => {
      it('should select only id as default', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {},
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
        })
      })

      it('customID - should select only id as default', async () => {
        const { id } = await createCustomID()

        const res = await payload.findByID({
          collection: 'custom-ids',
          id,
          select: {},
          depth: 0,
        })

        expect(res).toStrictEqual({
          id,
        })
      })

      it('should select only number', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            number: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          number: post.number,
        })
      })

      it('customID - should select only text', async () => {
        const { id, text } = await createCustomID()

        const res = await payload.findByID({
          collection: 'custom-ids',
          id,
          select: {
            text: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id,
          text,
        })
      })

      it('should select only select', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            select: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          select: post.select,
        })
      })

      it('should select only hasMany select', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            selectMany: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          selectMany: post.selectMany,
        })
      })

      it('should select number and text', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            number: true,
            text: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          number: post.number,
          text: post.text,
        })
      })

      it('should select relationships', async () => {
        const res_1 = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            hasManyUpload: true,
          },
          depth: 0,
        })

        expect(res_1).toStrictEqual({
          id: postId,
          hasManyUpload: post.hasManyUpload,
        })

        const res_2 = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            hasOne: true,
          },
          depth: 0,
        })

        expect(res_2).toStrictEqual({
          id: postId,
          hasOne: post.hasOne,
        })

        const res_3 = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            hasManyPoly: true,
          },
          depth: 0,
        })

        expect(res_3).toStrictEqual({
          id: postId,
          hasManyPoly: post.hasManyPoly,
        })
      })

      it('should select all the fields inside of group', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            group: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          group: post.group,
        })
      })

      it('should select text field inside of group', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            group: {
              text: true,
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          group: {
            text: post.group?.text,
          },
        })
      })

      it('should select all the fields inside of named tab', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            tab: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          tab: post.tab,
        })
      })

      it('should select text field inside of named tab', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            tab: {
              text: true,
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          tab: {
            text: post.tab?.text,
          },
        })
      })

      it('should select text field inside of unnamed tab', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            unnamedTabText: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          unnamedTabText: post.unnamedTabText,
        })
      })

      it('should select id as default from array', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            array: {},
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          array: post.array?.map((item) => ({ id: item.id })),
        })
      })

      it('should select all the fields inside of array', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            array: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          array: post.array,
        })
      })

      it('should select text field inside of array', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            array: {
              text: true,
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          array: post.array?.map((item) => ({
            id: item.id,
            text: item.text,
          })),
        })
      })

      it('should select base fields (id, blockType) inside of blocks', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: {},
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks?.map((block) => ({ blockType: block.blockType, id: block.id })),
        })
      })

      it('should select all the fields inside of blocks', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: true,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks,
        })
      })

      it('should select all the fields inside of specific block', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: {
              cta: true,
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks?.map((block) =>
            block.blockType === 'cta'
              ? block
              : {
                  id: block.id,
                  blockType: block.blockType,
                },
          ),
        })
      })

      it('should select a specific field inside of specific block', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: {
              cta: { ctaText: true },
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks?.map((block) =>
            block.blockType === 'cta'
              ? { id: block.id, blockType: block.blockType, ctaText: block.ctaText }
              : {
                  id: block.id,
                  blockType: block.blockType,
                },
          ),
        })
      })

      it('should select a point field', async () => {
        if (payload.db.name === 'sqlite') {
          return
        }

        const res = await payload.findByID({
          collection: 'points',
          id: pointId,
          select: { point: true },
        })

        expect(res).toStrictEqual({
          id: pointId,
          point: point.point,
        })
      })
    })

    describe('Exclude mode', () => {
      it('should exclude only text field', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            text: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['text']

        expect(res).toStrictEqual(expected)
      })

      it('customID - should exclude text', async () => {
        const { id, createdAt, updatedAt } = await createCustomID()

        const res = await payload.findByID({
          collection: 'custom-ids',
          id,
          select: {
            text: false,
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          id,
          createdAt,
          updatedAt,
        })
      })

      it('should exclude number', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            number: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['number']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude select', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            select: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['select']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude hasMany select', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            selectMany: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['selectMany']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude number and text', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            number: false,
            text: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['text']
        delete expected['number']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude relationships', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            hasOne: false,
            hasMany: false,
            hasManyPoly: false,
            hasOnePoly: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['hasOne']
        delete expected['hasMany']
        delete expected['hasManyPoly']
        delete expected['hasOnePoly']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude group', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            group: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['group']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude text field inside of group', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            group: {
              text: false,
            },
          },
          depth: 0,
        })

        const expected = deepCopyObject(post)

        delete expected.group?.text

        expect(res).toStrictEqual(expected)
      })

      it('should exclude array', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            array: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['array']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude text field inside of array', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            array: {
              text: false,
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          ...post,
          array: post.array?.map((item) => ({
            id: item.id,
            number: item.number,
          })),
        })
      })

      it('should exclude blocks', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: false,
          },
          depth: 0,
        })

        const expected = { ...post }

        delete expected['blocks']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude all the fields inside of specific block while keeping base fields', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: {
              cta: false,
            },
          },
          depth: 0,
        })

        expect(res).toStrictEqual({
          ...post,
          blocks: post.blocks?.map((block) =>
            block.blockType === 'cta' ? { id: block.id, blockType: block.blockType } : block,
          ),
        })
      })

      it('should exclude a specific field inside of specific block', async () => {
        const res = await payload.findByID({
          collection: 'posts',
          id: postId,
          select: {
            blocks: {
              cta: { ctaText: false },
            },
          },
          depth: 0,
        })

        const expectedPost = deepCopyObject(post)
        expect(res).toStrictEqual({
          ...expectedPost,
          blocks: expectedPost.blocks?.map((block) => {
            if ('ctaText' in block) {
              delete block['ctaText']
            }

            return block
          }),
        })
      })

      it('should exclude a point field', async () => {
        if (payload.db.name === 'sqlite') {
          return
        }
        const res = await payload.findByID({
          collection: 'points',
          id: pointId,
          select: { point: false },
        })

        const copy = { ...point }

        delete copy['point']

        expect(res).toStrictEqual(copy)
      })
    })
  })

  describe('Local API - Localization', () => {
    let post: LocalizedPost
    let postId: number | string

    beforeAll(async () => {
      post = await createLocalizedPost()
      postId = post.id
    })

    describe('Include mode', () => {
      it('should select only id as default', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {},
        })

        expect(res).toStrictEqual({
          id: postId,
        })
      })

      it('should select only number', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            number: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          number: post.number,
        })
      })

      it('should select only select', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            select: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          select: post.select,
        })
      })

      it('should select only hasMany select', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            selectMany: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          selectMany: post.selectMany,
        })
      })

      it('should select number and text', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            number: true,
            text: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          number: post.number,
          text: post.text,
        })
      })

      it('should select all the fields inside of group', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            group: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          group: post.group,
        })
      })

      it('should select text field inside of group', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            group: {
              text: true,
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          group: {
            text: post.group?.text,
          },
        })
      })

      it('should select localized text field inside of group', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            groupSecond: {
              text: true,
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          groupSecond: {
            text: post.groupSecond?.text,
          },
        })
      })

      it('should select id as default from array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            array: {},
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          array: post.array?.map((item) => ({ id: item.id })),
        })
      })

      it('should select all the fields inside of array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            array: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          array: post.array,
        })
      })

      it('should select text field inside of localized array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            array: {
              text: true,
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          array: post.array?.map((item) => ({
            id: item.id,
            text: item.text,
          })),
        })
      })

      it('should select localized text field inside of array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            arraySecond: {
              text: true,
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          arraySecond: post.arraySecond?.map((item) => ({
            id: item.id,
            text: item.text,
          })),
        })
      })

      it('should select base fields (id, blockType) inside of blocks', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: {},
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks?.map((block) => ({ blockType: block.blockType, id: block.id })),
        })
      })

      it('should select all the fields inside of blocks', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: true,
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks,
        })
      })

      it('should select all the fields inside of specific block', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: {
              cta: true,
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks?.map((block) =>
            block.blockType === 'cta'
              ? block
              : {
                  id: block.id,
                  blockType: block.blockType,
                },
          ),
        })
      })

      it('should select a specific field inside of specific block', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: {
              cta: { ctaText: true },
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          blocks: post.blocks?.map((block) =>
            block.blockType === 'cta'
              ? { id: block.id, blockType: block.blockType, ctaText: block.ctaText }
              : {
                  id: block.id,
                  blockType: block.blockType,
                },
          ),
        })
      })

      it('should select a specific localized field inside of specific block 1', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocksSecond: {
              second: { text: true },
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          blocksSecond: post.blocksSecond?.map((block) =>
            block.blockType === 'second'
              ? { id: block.id, blockType: block.blockType, text: block.text }
              : {
                  id: block.id,
                  blockType: block.blockType,
                },
          ),
        })
      })

      it('should select a specific localized field inside of specific block 2', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocksSecond: {
              first: { firstText: true },
            },
          },
        })

        expect(res).toStrictEqual({
          id: postId,
          blocksSecond: post.blocksSecond?.map((block) =>
            block.blockType === 'first'
              ? { id: block.id, blockType: block.blockType, firstText: block.firstText }
              : {
                  id: block.id,
                  blockType: block.blockType,
                },
          ),
        })
      })
    })

    describe('Exclude mode', () => {
      it('should exclude only text field', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            text: false,
          },
        })

        const expected = { ...post }

        delete expected['text']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude number', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            number: false,
          },
        })

        const expected = { ...post }

        delete expected['number']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude select', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            select: false,
          },
        })

        const expected = { ...post }

        delete expected['select']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude hasMany select', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            selectMany: false,
          },
        })

        const expected = { ...post }

        delete expected['selectMany']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude number and text', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            number: false,
            text: false,
          },
        })

        const expected = { ...post }

        delete expected['text']
        delete expected['number']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude group', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            group: false,
          },
        })

        const expected = { ...post }

        delete expected['group']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude text field inside of group', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            group: {
              text: false,
            },
          },
        })

        const expected = deepCopyObject(post)

        delete expected.group?.text

        expect(res).toStrictEqual(expected)
      })

      it('should exclude localized text field inside of group', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            groupSecond: {
              text: false,
            },
          },
        })

        const expected = deepCopyObject(post)

        delete expected.groupSecond?.text

        expect(res).toStrictEqual(expected)
      })

      it('should exclude array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            array: false,
          },
        })

        const expected = { ...post }

        delete expected['array']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude text field inside of array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            array: {
              text: false,
            },
          },
        })

        expect(res).toStrictEqual({
          ...post,
          array: post.array?.map((item) => ({
            id: item.id,
            number: item.number,
          })),
        })
      })

      it('should exclude localized text field inside of array', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            arraySecond: {
              text: false,
            },
          },
        })

        expect(res).toStrictEqual({
          ...post,
          arraySecond: post.arraySecond?.map((item) => ({
            id: item.id,
            number: item.number,
          })),
        })
      })

      it('should exclude blocks', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: false,
          },
        })

        const expected = { ...post }

        delete expected['blocks']

        expect(res).toStrictEqual(expected)
      })

      it('should exclude all the fields inside of specific block while keeping base fields', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: {
              cta: false,
            },
          },
        })

        expect(res).toStrictEqual({
          ...post,
          blocks: post.blocks?.map((block) =>
            block.blockType === 'cta' ? { id: block.id, blockType: block.blockType } : block,
          ),
        })
      })

      it('should exclude a specific field inside of specific block', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocks: {
              cta: { ctaText: false },
            },
          },
        })

        const expectedPost = deepCopyObject(post)
        expect(res).toStrictEqual({
          ...expectedPost,
          blocks: expectedPost.blocks?.map((block) => {
            if ('ctaText' in block) {
              delete block['ctaText']
            }

            return block
          }),
        })
      })

      it('should exclude a specific localized field inside of specific block 1', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocksSecond: {
              second: { text: false },
            },
          },
        })

        const expectedPost = deepCopyObject(post)
        expect(res).toStrictEqual({
          ...expectedPost,
          blocksSecond: expectedPost.blocksSecond?.map((block) => {
            if (block.blockType === 'second') {
              delete block['text']
            }

            return block
          }),
        })
      })

      it('should exclude a specific localized field inside of specific block 2', async () => {
        const res = await payload.findByID({
          collection: 'localized-posts',
          id: postId,
          select: {
            blocksSecond: {
              first: { firstText: false },
            },
          },
        })

        const expectedPost = deepCopyObject(post)
        expect(res).toStrictEqual({
          ...expectedPost,
          blocksSecond: expectedPost.blocksSecond?.map((block) => {
            if ('firstText' in block) {
              delete block['firstText']
            }

            return block
          }),
        })
      })
    })
  })

  describe('Local API - Deep Fields', () => {
    let post: DeepPost
    let postId: number | string

    beforeAll(async () => {
      post = await createDeepPost()
      postId = post.id
    })

    it('should select deply group.array.group.text', async () => {
      const res = await payload.findByID({
        id: postId,
        collection: 'deep-posts',
        select: { group: { array: { group: { text: true } } } },
      })

      expect(res).toStrictEqual({
        id: postId,
        group: {
          array: post.group?.array?.map((item) => ({
            id: item.id,
            group: {
              text: item.group?.text,
            },
          })),
        },
      })
    })

    it('should select deply group.array.group.*', async () => {
      const res = await payload.findByID({
        id: postId,
        collection: 'deep-posts',
        select: { group: { array: { group: true } } },
      })

      expect(res).toStrictEqual({
        id: postId,
        group: {
          array: post.group?.array?.map((item) => ({
            id: item.id,
            group: item.group,
          })),
        },
      })
    })

    it('should select deply group.blocks.block.text', async () => {
      const res = await payload.findByID({
        id: postId,
        collection: 'deep-posts',
        select: { group: { blocks: { block: { text: true } } } },
      })

      expect(res).toStrictEqual({
        id: postId,
        group: {
          blocks: post.group?.blocks?.map((item) => ({
            id: item.id,
            blockType: item.blockType,
            text: item.text,
          })),
        },
      })
    })

    it('should select deply array.array.text', async () => {
      const res = await payload.findByID({
        id: postId,
        collection: 'deep-posts',
        select: { arrayTop: { arrayNested: { text: true } } },
      })

      expect(res).toStrictEqual({
        id: postId,
        arrayTop: post.arrayTop?.map((item) => ({
          id: item.id,
          arrayNested: item.arrayNested?.map((item) => ({
            id: item.id,
            text: item.text,
          })),
        })),
      })
    })
  })

  describe('Local API - Versioned Drafts Collection', () => {
    let post: VersionedPost
    let postId: number | string

    beforeAll(async () => {
      post = await createVersionedPost()
      postId = post.id
    })

    it('should select only id as default', async () => {
      const res = await payload.findByID({
        collection: 'versioned-posts',
        id: postId,
        select: {},
        draft: true,
      })

      expect(res).toStrictEqual({
        id: postId,
      })
    })

    it('should select only number', async () => {
      const res = await payload.findByID({
        collection: 'versioned-posts',
        id: postId,
        select: {
          number: true,
        },
        draft: true,
      })

      expect(res).toStrictEqual({
        id: postId,
        number: post.number,
      })
    })

    it('should exclude only number', async () => {
      const res = await payload.findByID({
        collection: 'versioned-posts',
        id: postId,
        select: {
          number: false,
        },
        draft: true,
      })

      const expected = { ...post }

      delete expected['number']
      expect(res).toStrictEqual(expected)
    })

    it('should select number and text', async () => {
      const res = await payload.findByID({
        collection: 'versioned-posts',
        id: postId,
        select: {
          number: true,
          text: true,
        },
        draft: true,
      })

      expect(res).toStrictEqual({
        id: postId,
        number: post.number,
        text: post.text,
      })
    })

    it('payload.find should select number and text', async () => {
      const res = await payload.find({
        collection: 'versioned-posts',
        where: {
          id: {
            equals: postId,
          },
        },
        select: {
          number: true,
          text: true,
        },
        draft: true,
      })

      expect(res.docs[0]).toStrictEqual({
        id: postId,
        number: post.number,
        text: post.text,
      })
    })

    it('should select base id field inside of array', async () => {
      const res = await payload.find({
        collection: 'versioned-posts',
        where: {
          id: {
            equals: postId,
          },
        },
        select: {
          array: {},
        },
        draft: true,
      })

      expect(res.docs[0]).toStrictEqual({
        id: postId,
        array: post.array?.map((each) => ({ id: each.id })),
      })
    })

    it('should select base id field inside of blocks', async () => {
      const res = await payload.find({
        collection: 'versioned-posts',
        where: {
          id: {
            equals: postId,
          },
        },
        select: {
          blocks: {},
        },
        draft: true,
      })

      expect(res.docs[0]).toStrictEqual({
        id: postId,
        blocks: post.blocks?.map((each) => ({ blockType: each.blockType, id: each.id })),
      })
    })

    it('should select with payload.findVersions', async () => {
      const res = await payload.findVersions({
        collection: 'versioned-posts',
        limit: 1,
        sort: '-updatedAt',
        where: { parent: { equals: postId } },
        select: {
          version: {
            text: true,
          },
        },
      })

      // findVersions doesnt transform result with afterRead hook and so doesn't strip undefined values from the object
      // undefined values are happened with drizzle adapters because of transform/read

      const doc = res.docs[0]

      assert(doc)

      expect(doc.createdAt).toBeUndefined()
      expect(doc.updatedAt).toBeUndefined()
      expect(doc.version.number).toBeUndefined()
      expect(doc.version.createdAt).toBeUndefined()
      expect(doc.version.text).toBe(post.text)
    })

    it('should return a latest version with findByID and draft: true', async () => {
      const doc = await payload.create({
        collection: 'versioned-posts',
        data: { text: 'draft-post', _status: 'draft' },
        draft: true,
      })

      const res = await payload.findByID({
        collection: 'versioned-posts',
        id: doc.id,
        draft: true,
        select: { text: true },
      })
      expect(res.text).toBe('draft-post')
      await payload.update({
        collection: 'versioned-posts',
        id: doc.id,
        data: { text: 'published', _status: 'published' },
      })

      const res_2 = await payload.findByID({
        collection: 'versioned-posts',
        id: doc.id,
        draft: true,
        select: { text: true },
      })

      expect(res_2).toStrictEqual({
        text: 'published',
        id: res_2.id,
      })
    })

    it('should create versions with complete data when updating with select', async () => {
      // First, update the post with select to only return the id field
      const updatedPost = await payload.update({
        collection: 'versioned-posts',
        id: postId,
        data: {
          text: 'updated text',
          number: 999,
        },
        select: {},
      })

      // The update operation should only return the selected field
      expect(updatedPost).toStrictEqual({
        id: postId,
      })

      // However, the created version should contain the complete document
      const versions = await payload.findVersions({
        collection: 'versioned-posts',
        where: { parent: { equals: postId } },
        sort: '-updatedAt',
        limit: 1,
      })

      const latestVersion = versions.docs[0]
      assert(latestVersion)

      // The version should have complete data, not just the selected fields
      expect(latestVersion.version.text).toBe('updated text')
      expect(latestVersion.version.number).toBe(999)
      expect(latestVersion.version.array).toEqual(post.array)
      expect(latestVersion.version.blocks).toEqual(post.blocks)
    })
  })

  describe('Local API - Globals', () => {
    let globalPost: GlobalPost
    beforeAll(async () => {
      globalPost = await payload.updateGlobal({
        slug: 'global-post',
        data: {
          number: 2,
          text: '3',
        },
      })
    })

    it('should select with find', async () => {
      const res = await payload.findGlobal({
        slug: 'global-post',
        select: {
          text: true,
        },
      })

      expect(res).toStrictEqual({
        id: globalPost.id,
        text: globalPost.text,
      })
    })

    it('should select with update', async () => {
      const res = await payload.updateGlobal({
        slug: 'global-post',
        data: {},
        select: {
          text: true,
        },
      })

      expect(res).toStrictEqual({
        id: globalPost.id,
        text: globalPost.text,
      })
    })
  })

  describe('Local API - operations', () => {
    it('should apply select with create', async () => {
      const res = await payload.create({
        collection: 'posts',
        data: {
          text: 'asd',
          number: 123,
        },
        select: {
          text: true,
        },
      })

      expect(res).toStrictEqual({
        id: res.id,
        text: res.text,
      })
    })

    it('should apply select with updateByID', async () => {
      const post = await createPost()

      const res = await payload.update({
        collection: 'posts',
        id: post.id,
        data: {},
        select: { text: true },
      })

      expect(res).toStrictEqual({
        id: res.id,
        text: res.text,
      })
    })

    it('should apply select with updateBulk', async () => {
      const post = await createPost()

      const res = await payload.update({
        collection: 'posts',
        where: {
          id: {
            equals: post.id,
          },
        },
        data: {},
        select: { text: true },
      })

      assert(res.docs[0])

      expect(res.docs[0]).toStrictEqual({
        id: res.docs[0].id,
        text: res.docs[0].text,
      })
    })

    it('should apply select with deleteByID', async () => {
      const post = await createPost()

      const res = await payload.delete({
        collection: 'posts',
        id: post.id,
        select: { text: true },
      })

      expect(res).toStrictEqual({
        id: res.id,
        text: res.text,
      })
    })

    it('should apply select with deleteBulk', async () => {
      const post = await createPost()

      const res = await payload.delete({
        collection: 'posts',
        where: {
          id: {
            equals: post.id,
          },
        },
        select: { text: true },
      })

      assert(res.docs[0])

      expect(res.docs[0]).toStrictEqual({
        id: res.docs[0].id,
        text: res.docs[0].text,
      })
    })

    it('should apply select with duplicate', async () => {
      const post = await createPost()

      const res = await payload.duplicate({
        collection: 'posts',
        id: post.id,
        select: { text: true },
      })

      expect(res).toStrictEqual({
        id: res.id,
        text: res.text,
      })
    })
  })

  describe('REST API - Base', () => {
    let post: Post
    let postId: number | string

    beforeAll(async () => {
      post = await createPost()
      postId = post.id
    })

    describe('Include mode', () => {
      it('should select only text', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                text: true,
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        expect(res).toMatchObject({
          text: post.text,
          id: postId,
        })
      })

      it('should select number and text', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                number: true,
                text: true,
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        expect(res).toMatchObject({
          id: postId,
          number: post.number,
          text: post.text,
        })
      })

      it('should select all the fields inside of group', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                group: true,
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        expect(res).toMatchObject({
          id: postId,
          group: post.group,
        })
      })

      it('should select text field inside of group', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                group: { text: true },
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        expect(res).toMatchObject({
          id: postId,
          group: {
            text: post.group?.text,
          },
        })
      })
    })

    describe('Exclude mode', () => {
      it('should exclude only text field', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                text: false,
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        const expected = { ...post }

        delete expected['text']

        expect(res).toMatchObject(expected)
      })

      it('should exclude number', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                number: false,
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        const expected = { ...post }

        delete expected['number']

        expect(res).toMatchObject(expected)
      })

      it('should exclude number and text', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                number: false,
                text: false,
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        const expected = { ...post }

        delete expected['text']
        delete expected['number']

        expect(res).toMatchObject(expected)
      })

      it('should exclude text field inside of group', async () => {
        const res = await restClient
          .GET(`/posts/${postId}`, {
            query: {
              depth: 0,
              select: {
                group: {
                  text: false,
                },
              } satisfies Config['collectionsSelect']['posts'],
            },
          })
          .then((res) => res.json())

        const expected = deepCopyObject(post)

        delete expected.group?.text

        expect(res).toMatchObject(expected)
      })
    })
  })

  describe('REST API - Logged in', () => {
    let token: string | undefined
    let loggedInUser: undefined | User

    beforeAll(async () => {
      const response = await restClient.POST(`/users/login`, {
        body: JSON.stringify({
          email: devUser.email,
          password: devUser.password,
        }),
      })

      const data = await response.json()

      token = data.token
      loggedInUser = data.user
    })

    it('should return only select fields in user from /me', async () => {
      const response = await restClient.GET(`/users/me`, {
        headers: {
          Authorization: `JWT ${token}`,
        },
        query: {
          depth: 0,
          select: {
            name: true,
          } satisfies Config['collectionsSelect']['users'],
        },
      })

      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.user.name).toBeDefined()
      expect(data.user.email).not.toBeDefined()
      expect(data.user.number).not.toBeDefined()
    })

    it('should return all fields by default in user from /me', async () => {
      const response = await restClient.GET(`/users/me`, {
        headers: {
          Authorization: `JWT ${token}`,
        },
        query: {
          depth: 0,
        },
      })

      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data.user.email).toBeDefined()
      expect(data.user.name).toBeDefined()
      expect(data.user.number).toBeDefined()
    })
  })

  describe('populate / defaultPopulate', () => {
    let homePage: Page
    let aboutPage: Page
    let expectedHomePage: {
      array: [
        {
          id: string
          title: string
        },
      ]
      blocks: [
        {
          blockType: string
          id: string
          title: string
        },
      ]
      id: number | string
      slug: string
    }
    let expectedHomePageOverride: { additional: string; id: number | string }
    beforeAll(async () => {
      homePage = await payload.create({
        depth: 0,
        collection: 'pages',
        data: {
          content: [],
          slug: 'home',
          array: [
            {
              title: 'some-title',
              other: 'other',
            },
          ],
          blocks: [
            {
              blockType: 'some',
              other: 'other',
              title: 'some-title',
            },
          ],
          additional: 'additional-data',
        },
      })

      expectedHomePage = {
        id: homePage.id,
        slug: homePage.slug,
        array: [
          {
            id: homePage.array![0]!.id!,
            title: homePage.array![0]!.title!,
          },
        ],
        blocks: [
          {
            blockType: homePage.blocks![0]!.blockType,
            id: homePage.blocks![0]!.id!,
            title: homePage.blocks![0]!.title!,
          },
        ],
      }
      expectedHomePageOverride = { id: homePage.id, additional: homePage.additional! }
      aboutPage = await payload.create({
        depth: 0,
        collection: 'pages',
        data: {
          content: [
            {
              blockType: 'introduction',
              richTextSlate: [
                {
                  type: 'relationship',
                  relationTo: 'pages',
                  value: { id: homePage.id },
                },
              ],
              richTextLexical: {
                root: {
                  children: [
                    {
                      format: '',
                      type: 'relationship',
                      version: 2,
                      relationTo: 'pages',
                      value: homePage.id,
                    },
                  ],
                  direction: 'ltr',
                  format: '',
                  indent: 0,
                  type: 'root',
                  version: 1,
                },
              },
              link: {
                doc: homePage.id,
                docHasManyPoly: [
                  {
                    relationTo: 'pages',
                    value: homePage.id,
                  },
                ],
                docMany: [homePage.id],
                docPoly: {
                  relationTo: 'pages',
                  value: homePage.id,
                },
                label: 'Visit our Home Page!',
              },
              title: 'Contact Us',
            },
          ],
          slug: 'about',
        },
      })
    })

    it('local API - should populate with the defaultPopulate select shape', async () => {
      const result = await payload.findByID({ collection: 'pages', depth: 1, id: aboutPage.id })

      const block = result.content![0]!

      const { doc, docHasManyPoly, docMany, docPoly } = block.link
      const richTextSlateRel = block.richTextSlate![0]!
      const richTextLexicalRel = block.richTextLexical!.root.children[0]!

      expect(doc).toStrictEqual(expectedHomePage)
      expect(docMany).toStrictEqual([expectedHomePage])
      expect(docPoly).toStrictEqual({
        relationTo: 'pages',
        value: expectedHomePage,
      })
      expect(docHasManyPoly).toStrictEqual([
        {
          relationTo: 'pages',
          value: expectedHomePage,
        },
      ])
      expect(richTextLexicalRel.value).toStrictEqual(expectedHomePage)
      expect(richTextSlateRel.value).toStrictEqual(expectedHomePage)
    })

    it('rEST API - should populate with the defaultPopulate select shape', async () => {
      const restResult = await (
        await restClient.GET(`/pages/${aboutPage.id}`, { query: { depth: 1 } })
      ).json()

      const {
        content: [
          {
            link: { doc, docHasManyPoly, docMany, docPoly },
            richTextSlate: [richTextSlateRel],
            richTextLexical: {
              root: {
                children: [richTextLexicalRel],
              },
            },
          },
        ],
      } = restResult

      expect(doc).toMatchObject(expectedHomePage)
      expect(docMany).toMatchObject([expectedHomePage])
      expect(docPoly).toMatchObject({
        relationTo: 'pages',
        value: expectedHomePage,
      })
      expect(docHasManyPoly).toMatchObject([
        {
          relationTo: 'pages',
          value: expectedHomePage,
        },
      ])
      expect(richTextLexicalRel.value).toMatchObject(expectedHomePage)
      expect(richTextSlateRel.value).toMatchObject(expectedHomePage)
    })

    it('graphQL - should retrieve fields against defaultPopulate', async () => {
      const query = `query {
        Pages {
          docs {
            id,
            content {
              ... on Introduction {
                link {
                  doc {
                    id,
                    additional,
                    slug,
                  }
                },
                richTextLexical(depth: 1)
                richTextSlate(depth: 1)
              }
            }
          }
        }
      }`

      const {
        data: {
          Pages: {
            docs: [
              {
                content: [
                  {
                    link,
                    richTextSlate: [richTextSlateRel],
                    richTextLexical: {
                      root: {
                        children: [richTextLexicalRel],
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      } = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({ query }),
        })
        .then((res) => res.json())

      expect(link.doc).toMatchObject({
        id: homePage.id,
        additional: homePage.additional,
        slug: homePage.slug,
      })
      expect(richTextLexicalRel.value).toMatchObject(homePage)
      expect(richTextSlateRel.value).toMatchObject(homePage)
    })

    it('graphQL - should return relationship fields when using select flag', async () => {
      // Create a related document first
      const rel = await payload.create({ collection: 'rels', data: { text: 'graphql-rel-test' } })

      // Create a post with the relationship
      const testPost = await payload.create({
        collection: 'posts',
        depth: 0,
        data: {
          text: 'graphql-select-test',
          number: 42,
          hasOne: rel.id,
          hasMany: [rel.id],
        },
      })

      // eslint-disable-next-line jest/no-conditional-in-test
      const testPostId = typeof testPost.id === 'string' ? `"${testPost.id}"` : testPost.id

      // Query with select: true to enable the GraphQL select optimization
      // This is the scenario from issue #14467 where relationship fields were returned as empty arrays
      const query = `query {
        Posts(where: { id: { equals: ${testPostId} } }, select: true) {
          docs {
            id
            text
            hasOne {
              id
              text
            }
            hasMany {
              id
              text
            }
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({ query }),
        })
        .then((res) => res.json())

      const doc = response.data?.Posts?.docs?.[0]

      expect(doc).toBeDefined()
      expect(doc.id).toBe(testPost.id)
      expect(doc.text).toBe('graphql-select-test')

      expect(doc.hasOne).toBeDefined()
      expect(doc.hasOne.id).toBe(rel.id)
      expect(doc.hasOne.text).toBe('graphql-rel-test')

      expect(doc.hasMany).toBeDefined()
      expect(doc.hasMany).toHaveLength(1)
      expect(doc.hasMany[0].id).toBe(rel.id)
      expect(doc.hasMany[0].text).toBe('graphql-rel-test')

      // Cleanup
      await payload.delete({ collection: 'posts', id: testPost.id })
      await payload.delete({ collection: 'rels', id: rel.id })
    })

    it('graphQL - should return polymorphic relationship fields when using select flag', async () => {
      // Create a related document
      const rel = await payload.create({ collection: 'rels', data: { text: 'graphql-poly-test' } })

      // Create a post with polymorphic relationships
      const testPost = await payload.create({
        collection: 'posts',
        depth: 0,
        data: {
          text: 'graphql-poly-select-test',
          number: 43,
          hasOnePoly: { relationTo: 'rels', value: rel.id },
          hasManyPoly: [{ relationTo: 'rels', value: rel.id }],
        },
      })

      // eslint-disable-next-line jest/no-conditional-in-test
      const testPostId = typeof testPost.id === 'string' ? `"${testPost.id}"` : testPost.id

      // Query with select: true
      const query = `query {
        Posts(where: { id: { equals: ${testPostId} } }, select: true) {
          docs {
            id
            text
            hasOnePoly {
              relationTo
              value {
                ...on Rel {
                  id
                  text
                }
              }
            }
            hasManyPoly {
              relationTo
              value {
                ...on Rel {
                  id
                  text
                }
              }
            }
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({
          body: JSON.stringify({ query }),
        })
        .then((res) => res.json())

      const doc = response.data?.Posts?.docs?.[0]

      expect(doc).toBeDefined()
      expect(doc.id).toBe(testPost.id)

      // Polymorphic hasOne
      expect(doc.hasOnePoly).toBeDefined()
      expect(doc.hasOnePoly.relationTo).toBe('rels')
      expect(doc.hasOnePoly.value.id).toBe(rel.id)
      expect(doc.hasOnePoly.value.text).toBe('graphql-poly-test')

      // Polymorphic hasMany
      expect(doc.hasManyPoly).toBeDefined()
      expect(doc.hasManyPoly).toHaveLength(1)
      expect(doc.hasManyPoly[0].relationTo).toBe('rels')
      expect(doc.hasManyPoly[0].value.id).toBe(rel.id)
      expect(doc.hasManyPoly[0].value.text).toBe('graphql-poly-test')

      // Cleanup
      await payload.delete({ collection: 'posts', id: testPost.id })
      await payload.delete({ collection: 'rels', id: rel.id })
    })

    it('local API - should populate and override defaultSelect select shape from the populate arg', async () => {
      const result = await payload.findByID({
        populate: {
          pages: {
            additional: true,
          },
        },
        collection: 'pages',
        depth: 1,
        id: aboutPage.id,
      })

      const {
        docs: [resultFind],
      } = await payload.find({
        collection: 'pages',
        depth: 1,
        populate: {
          pages: {
            additional: true,
          },
        },
        where: {
          id: {
            equals: aboutPage.id,
          },
        },
      })

      expect(resultFind).toStrictEqual(result)

      const block = result.content![0]!

      const { doc, docHasManyPoly, docMany, docPoly } = block.link
      const richTextSlateRel = block.richTextSlate![0]!
      const richTextLexicalRel = block.richTextLexical!.root.children[0]!

      expect(doc).toStrictEqual(expectedHomePageOverride)
      expect(docMany).toStrictEqual([expectedHomePageOverride])
      expect(docPoly).toStrictEqual({
        relationTo: 'pages',
        value: expectedHomePageOverride,
      })
      expect(docHasManyPoly).toStrictEqual([
        {
          relationTo: 'pages',
          value: expectedHomePageOverride,
        },
      ])

      expect(richTextLexicalRel.value).toStrictEqual(expectedHomePageOverride)
      expect(richTextSlateRel.value).toStrictEqual(expectedHomePageOverride)
    })

    it('rEST API - should populate and override defaultSelect select shape from the populate arg', async () => {
      const result = await restClient
        .GET(`/pages/${aboutPage.id}`, {
          query: {
            populate: {
              pages: {
                additional: true,
              },
            },
            depth: 1,
          },
        })
        .then((res) => res.json())

      const {
        content: [
          {
            link: { doc, docHasManyPoly, docMany, docPoly },
            richTextSlate: [richTextSlateRel],
            richTextLexical: {
              root: {
                children: [richTextLexicalRel],
              },
            },
          },
        ],
      } = result

      expect(doc).toMatchObject(expectedHomePageOverride)
      expect(docMany).toMatchObject([expectedHomePageOverride])
      expect(docPoly).toMatchObject({
        relationTo: 'pages',
        value: expectedHomePageOverride,
      })
      expect(docHasManyPoly).toMatchObject([
        {
          relationTo: 'pages',
          value: expectedHomePageOverride,
        },
      ])

      expect(richTextLexicalRel.value).toMatchObject(expectedHomePageOverride)
      expect(richTextSlateRel.value).toMatchObject(expectedHomePageOverride)
    })

    it('should apply populate on depth 2', async () => {
      const page_1 = await payload.create({
        collection: 'pages',
        data: { relatedPage: null, blocks: [{ blockType: 'some' }], slug: 'page-1' },
      })
      const page_2 = await payload.create({
        collection: 'pages',
        data: { relatedPage: page_1.id, slug: 'page-2' },
      })
      const page_3 = await payload.create({
        collection: 'pages',
        data: { relatedPage: page_2.id, slug: 'page-3' },
      })
      const result = await payload.findByID({
        collection: 'pages',
        id: page_3.id,
        depth: 3,
        populate: { pages: { slug: true, relatedPage: true } },
      })

      const relatedPage = result.relatedPage as Page

      expect(relatedPage.id).toBe(page_2.id)
      expect(relatedPage.relatedPage).toStrictEqual({
        id: page_1.id,
        slug: page_1.slug,
        relatedPage: null,
      })
    })
  })

  it('should force collection select fields with forceSelect', async () => {
    const { id, text, array, forceSelected } = await payload.create({
      collection: 'force-select',
      data: {
        array: [{ forceSelected: 'text' }],
        text: 'some-text',
        forceSelected: 'force-selected',
      },
    })

    const response = await payload.findByID({
      collection: 'force-select',
      id,
      select: { text: true },
    })

    expect(response).toStrictEqual({
      id,
      forceSelected,
      text,
      array,
    })
  })

  it('should force global select fields with forceSelect', async () => {
    const { forceSelected, id, array, text } = await payload.updateGlobal({
      slug: 'force-select-global',
      data: {
        array: [{ forceSelected: 'text' }],
        text: 'some-text',
        forceSelected: 'force-selected',
      },
    })

    const response = await payload.findGlobal({
      slug: 'force-select-global',
      select: { text: true },
    })

    expect(response).toStrictEqual({
      id,
      forceSelected,
      text,
      array,
    })
  })

  it('should properly return relationships when using select on block with depth 0', async () => {
    const rel_1 = await payload.create({ collection: 'rels', data: { text: 'rel-1' } })
    const doc = await payload.create({
      collection: 'relationships-blocks',
      data: {
        blocks: [
          {
            blockType: 'block',
            hasMany: [rel_1],
            hasOne: rel_1,
          },
        ],
      },
    })
    const result = await payload.findByID({
      depth: 0,
      collection: 'relationships-blocks',
      id: doc.id,
      select: { blocks: true },
    })

    expect(result.blocks[0]?.hasOne).toBe(rel_1.id)
    expect(result.blocks[0]?.hasMany).toEqual([rel_1.id])
  })

  it('should populate relationships when using select on block', async () => {
    const rel_1 = await payload.create({ collection: 'rels', data: { text: 'rel-1' } })
    const doc = await payload.create({
      collection: 'relationships-blocks',
      data: {
        blocks: [
          {
            blockType: 'block',
            hasMany: [rel_1],
            hasOne: rel_1,
          },
        ],
      },
    })

    const result = await payload.findByID({
      depth: 1,
      collection: 'relationships-blocks',
      id: doc.id,
      select: { blocks: true },
    })

    expect(result.blocks[0]?.hasOne.text).toBe('rel-1')
    expect(result.blocks[0]?.hasMany[0].text).toBe('rel-1')
  })
})

async function createPost() {
  const upload = await payload.create({
    collection: 'upload',
    data: {},
    filePath: path.resolve(dirname, 'image.jpg'),
  })

  const relation = await payload.create({
    depth: 0,
    collection: 'rels',
    data: {},
  })

  return payload.create({
    collection: 'posts',
    depth: 0,
    data: {
      number: 1,
      text: 'text',
      select: 'a',
      selectMany: ['a'],
      group: {
        number: 1,
        text: 'text',
      },
      hasMany: [relation],
      hasManyUpload: [upload],
      hasOne: relation,
      hasManyPoly: [{ relationTo: 'rels', value: relation }],
      hasOnePoly: { relationTo: 'rels', value: relation },
      blocks: [
        {
          blockType: 'cta',
          ctaText: 'cta-text',
          text: 'text',
        },
        {
          blockType: 'intro',
          introText: 'intro-text',
          text: 'text',
        },
      ],
      array: [
        {
          text: 'text',
          number: 1,
        },
      ],
      tab: {
        text: 'text',
        number: 1,
      },
      unnamedTabNumber: 2,
      unnamedTabText: 'text2',
    },
  })
}

function createLocalizedPost() {
  return payload.create({
    collection: 'localized-posts',
    depth: 0,
    data: {
      number: 1,
      text: 'text',
      select: 'a',
      selectMany: ['a'],
      group: {
        number: 1,
        text: 'text',
      },
      groupSecond: {
        number: 1,
        text: 'text',
      },
      blocks: [
        {
          blockType: 'cta',
          ctaText: 'cta-text',
          text: 'text',
        },
        {
          blockType: 'intro',
          introText: 'intro-text',
          text: 'text',
        },
      ],
      blocksSecond: [
        {
          blockType: 'second',
          secondText: 'cta-text',
          text: 'text',
        },
        {
          blockType: 'first',
          firstText: 'intro-text',
          text: 'text',
        },
      ],
      array: [
        {
          text: 'text',
          number: 1,
        },
      ],
      arraySecond: [
        {
          text: 'text',
          number: 1,
        },
      ],
    },
  })
}

function createDeepPost() {
  return payload.create({
    collection: 'deep-posts',
    data: {
      arrayTop: [{ text: 'text1', arrayNested: [{ text: 'text2', number: 34 }] }],
      group: {
        array: [{ group: { number: 1, text: 'text-3' } }],
        blocks: [{ blockType: 'block', number: 3, text: 'text-4' }],
      },
    },
  })
}

function createVersionedPost() {
  return payload.create({
    collection: 'versioned-posts',
    data: {
      number: 2,
      text: 'text',
      array: [{ text: 'hello' }],
      blocks: [{ blockType: 'test', text: 'hela' }],
    },
  })
}

function createPoint() {
  return payload.create({ collection: 'points', data: { text: 'some', point: [10, 20] } })
}

let id = 1

function createCustomID() {
  return payload.create({ collection: 'custom-ids', data: { id: id++, text: randomUUID() } })
}
