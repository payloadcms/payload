import type { Payload, TypeWithID, Where } from 'payload'

import path from 'path'
import { getFileByPath } from 'payload'
import { fileURLToPath } from 'url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { NextRESTClient } from '../__helpers/shared/NextRESTClient.js'
import type { Category, Config, DepthJoins1, DepthJoins3, Post, Singular } from './payload-types.js'

import { describe as describeDatabase, it as itDatabase } from '../__helpers/int/vitest.js'
import { idToString } from '../__helpers/shared/idToString.js'
import { initPayloadInt } from '../__helpers/shared/initPayloadInt.js'
import { devUser } from '../credentials.js'
import {
  accessJoinArticlesSlug,
  accessJoinNotesSlug,
  accessJoinParentsSlug,
  categoriesJoinRestrictedSlug,
  categoriesSlug,
  postsSlug,
  restrictedCategoriesSlug,
  restrictedPostsSlug,
  uploadsSlug,
} from './shared.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

let payload: Payload
let token: string
let restClient: NextRESTClient

const { email, password } = devUser

describe('Joins Field', () => {
  let category: Category
  let otherCategory: Category
  let categoryID
  let user
  // --__--__--__--__--__--__--__--__--__
  // Boilerplate test setup/teardown
  // --__--__--__--__--__--__--__--__--__
  beforeAll(async () => {
    ;({ payload, restClient } = await initPayloadInt(dirname))

    const data = await restClient
      .POST('/users/login', {
        body: JSON.stringify({
          email,
          password,
        }),
      })
      .then((res) => res.json())

    token = data.token
    user = data.user

    category = await payload.create({
      collection: categoriesSlug,
      data: {
        name: 'paginate example',
        group: {},
      },
    })

    otherCategory = await payload.create({
      collection: categoriesSlug,
      data: {
        name: 'otherCategory',
        group: {},
      },
    })

    // create an upload
    const imageFilePath = path.resolve(dirname, './image.png')
    const imageFile = await getFileByPath(imageFilePath)

    const { id: uploadedImage } = await payload.create({
      collection: uploadsSlug,
      data: {},
      file: imageFile,
    })

    categoryID = idToString(category.id, payload)

    for (let i = 0; i < 15; i++) {
      let categories = [category.id]
      if (i % 2 === 0) {
        categories = [category.id, otherCategory.id]
      }
      await createPost({
        title: `test ${i}`,
        category: category.id,
        upload: uploadedImage,
        categories,
        categoriesLocalized: categories,
        polymorphic: {
          relationTo: 'categories',
          value: category.id,
        },
        polymorphics: [
          {
            relationTo: 'categories',
            value: category.id,
          },
        ],
        localizedPolymorphic: {
          relationTo: 'categories',
          value: category.id,
        },
        localizedPolymorphics: [
          {
            relationTo: 'categories',
            value: category.id,
          },
        ],
        group: {
          category: category.id,
          camelCaseCategory: category.id,
        },
        array: [{ category: category.id }],
        arrayHasMany: [{ category: [category.id] }],
        localizedArray: [{ category: category.id }],
        blocks: [{ blockType: 'block', category: category.id }],
      })
    }
  })

  afterAll(async () => {
    await payload.destroy()
  })

  describe('Join field where immutability', () => {
    const createdPosts: TypeWithID['id'][] = []
    const createdUsers: TypeWithID['id'][] = []
    const createdCategories: TypeWithID['id'][] = []
    let restoreConfig: () => void

    afterEach(async () => {
      restoreConfig()

      for (const id of createdPosts) {
        await payload.delete({ collection: postsSlug, id })
      }
      for (const id of createdUsers) {
        await payload.delete({ collection: 'users', id })
      }
      for (const id of createdCategories) {
        await payload.delete({ collection: categoriesSlug, id })
      }
      createdPosts.length = 0
      createdUsers.length = 0
      createdCategories.length = 0
    })

    it('should preserve nested configured where across reads with different relationship access', async () => {
      const join = payload.collections[categoriesSlug].config.joins[postsSlug].find(
        ({ joinPath }) => joinPath === 'filtered',
      )!
      const usersConfig = payload.collections.users.config
      const originalWhere = join.field.where
      const originalReadAccess = usersConfig.access.read
      const configuredWhere: Where = {
        and: [{ 'author.email': { exists: true } }],
      }

      restoreConfig = () => {
        join.field.where = originalWhere
        usersConfig.access.read = originalReadAccess
      }

      const category = await payload.create({
        collection: categoriesSlug,
        data: { name: 'Join where immutability' },
        overrideAccess: true,
      })

      createdCategories.push(category.id)

      const authorPosts = []

      for (const name of ['first', 'second']) {
        const author = await payload.create({
          collection: 'users',
          data: { email: `${name}-author@example.com`, password: 'test' },
          overrideAccess: true,
        })

        createdUsers.push(author.id)

        const post = await payload.create({
          collection: postsSlug,
          data: { author: author.id, category: category.id, title: `${name} author post` },
          overrideAccess: true,
        })

        createdPosts.push(post.id)
        authorPosts.push({ author, post })
      }

      join.field.where = configuredWhere
      usersConfig.access.read = ({ req }) => ({
        id: { equals: req.context.readableAuthorID },
      })

      for (const { author, post } of authorPosts) {
        const result = await payload.findByID({
          id: category.id,
          collection: categoriesSlug,
          context: { readableAuthorID: author.id },
          depth: 0,
          overrideAccess: false,
          user: author,
        })

        expect(join.field.where).toEqual({
          and: [{ 'author.email': { exists: true } }],
        })
        expect(result.filtered.docs).toEqual([post.id])
      }
    })
  })

  it('should populate joins using findByID', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      joins: {
        'group.relatedPosts': {
          sort: '-title',
        },
      },
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.group.relatedPosts.docs).toHaveLength(10)
    expect(categoryWithPosts.group.relatedPosts.docs[0]).toHaveProperty('id')
    expect(categoryWithPosts.group.relatedPosts.docs[0]).toHaveProperty('title')
    expect(categoryWithPosts.group.relatedPosts.docs[0].title).toStrictEqual('test 9')
  })

  it('should return every document once across join pages', async () => {
    const getTitles = async (query: { limit: number; page?: number }) => {
      const { relatedPosts } = await payload.findByID({
        id: category.id,
        collection: categoriesSlug,
        joins: { relatedPosts: { ...query, sort: 'title' } },
      })

      return relatedPosts.docs.map(({ title }) => title)
    }

    const titles = []

    for (const page of [1, 2, 3, 4]) {
      titles.push(...(await getTitles({ limit: 4, page })))
    }

    expect(titles).toHaveLength(15)
    expect(titles).toEqual(await getTitles({ limit: 0 }))
  })

  it('should not populate joins if not selected', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      joins: {
        'group.relatedPosts': {
          sort: '-title',
        },
      },
      select: {},
      collection: categoriesSlug,
    })

    expect(Object.keys(categoryWithPosts)).toStrictEqual(['id'])
  })

  it('should populate joins if selected', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      joins: {
        'group.relatedPosts': {
          sort: '-title',
        },
      },
      select: {
        group: {
          relatedPosts: true,
        },
      },
      collection: categoriesSlug,
    })

    expect(categoryWithPosts).toStrictEqual({
      id: categoryWithPosts.id,
      group: categoryWithPosts.group,
    })

    expect(categoryWithPosts.group.relatedPosts.docs).toHaveLength(10)
    expect(categoryWithPosts.group.relatedPosts.docs[0]).toHaveProperty('id')
    expect(categoryWithPosts.group.relatedPosts.docs[0]).toHaveProperty('title')
    expect(categoryWithPosts.group.relatedPosts.docs[0].title).toStrictEqual('test 9')
  })

  it('should count joins', async () => {
    let categoryWithPosts = await payload.findByID({
      id: category.id,
      joins: {
        'group.relatedPosts': {
          sort: '-title',
          count: true,
        },
      },
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.group.relatedPosts?.totalDocs).toBe(15)

    // With limit 1
    categoryWithPosts = await payload.findByID({
      id: category.id,
      joins: {
        'group.relatedPosts': {
          sort: '-title',
          count: true,
          limit: 1,
        },
      },
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.group.relatedPosts?.totalDocs).toBe(15)
  })

  it('should count hasMany relationship joins', async () => {
    const res = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
      joins: {
        hasManyPosts: { limit: 1, count: true },
      },
    })

    expect(res.hasManyPosts?.totalDocs).toBe(15)
  })

  it('should populate relationships in joins', async () => {
    const { docs } = await payload.find({
      limit: 1,
      collection: postsSlug,
      depth: 2,
    })

    expect(docs[0].category.id).toBeDefined()
    expect(docs[0].category.name).toBeDefined()
    expect(docs[0].category.relatedPosts.docs).toHaveLength(5) // uses defaultLimit
  })

  it('should populate relationships in joins with camelCase names', async () => {
    const { docs } = await payload.find({
      limit: 1,
      collection: postsSlug,
    })

    expect(docs[0].group.camelCaseCategory.id).toBeDefined()
    expect(docs[0].group.camelCaseCategory.name).toBeDefined()
    expect(docs[0].group.camelCaseCategory.group.camelCasePosts.docs).toHaveLength(10)
  })

  it('should populate joins with array relationships', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.arrayPosts.docs).toBeDefined()
    expect(categoryWithPosts.arrayPosts.docs).toHaveLength(10)
  })

  it('should populate joins with array hasMany relationships', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.arrayHasManyPosts.docs).toBeDefined()
    expect(categoryWithPosts.arrayHasManyPosts.docs).toHaveLength(10)
  })

  it('should populate joins with localized array relationships', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.localizedArrayPosts.docs).toBeDefined()
    expect(categoryWithPosts.localizedArrayPosts.docs).toHaveLength(10)
  })

  it('should populate joins with blocks relationships', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.blocksPosts.docs).toBeDefined()
  })

  it('should populate uploads in joins', async () => {
    const { docs } = await payload.find({
      limit: 1,
      collection: postsSlug,
    })

    expect(docs[0].upload.id).toBeDefined()
    expect(docs[0].upload.relatedPosts.docs).toHaveLength(10)
  })

  it('should join on polymorphic relationships', async () => {
    const categoryWithPosts = await payload.findByID({
      collection: categoriesSlug,
      id: category.id,
    })
    expect(categoryWithPosts.polymorphic.docs[0]).toHaveProperty('id')
    expect(categoryWithPosts.polymorphics.docs[0]).toHaveProperty('id')
    expect(categoryWithPosts.localizedPolymorphic.docs[0]).toHaveProperty('id')
    expect(categoryWithPosts.localizedPolymorphics.docs[0]).toHaveProperty('id')
  })

  it('should not throw a path validation error when querying joins with polymorphic relationships', async () => {
    const folderDoc = await payload.create({
      collection: 'payload-folders',
      data: {
        name: 'sharedFolder',
      },
    })

    await payload.create({
      collection: 'folderPoly1',
      data: {
        folderPoly1Title: 'Poly 1 title',
        folder: folderDoc.id,
      },
      depth: 0,
    })

    await payload.create({
      collection: 'folderPoly2',
      data: {
        folderPoly2Title: 'Poly 2 Title',
        folder: folderDoc.id,
      },
      depth: 0,
    })

    const result = await payload.find({
      collection: 'payload-folders',
      joins: {
        documentsAndFolders: {
          limit: 100_000,
          sort: 'name',
          where: {
            and: [
              {
                relationTo: {
                  in: ['folderPoly1', 'folderPoly2'],
                },
              },
              {
                folderPoly2Title: {
                  equals: 'Poly 2 Title',
                },
              },
            ],
          },
        },
      },
      where: {
        id: {
          equals: folderDoc.id,
        },
      },
    })

    expect(result.docs[0]?.documentsAndFolders.docs).toHaveLength(1)
  })

  it('should allow join where query on hasMany select fields', async () => {
    const folderDoc = await payload.create({
      collection: 'payload-folders',
      data: {
        name: 'scopedFolder',
        folderType: ['folderPoly1', 'folderPoly2'],
      },
    })

    await payload.create({
      collection: 'payload-folders',
      data: {
        name: 'childFolder',
        folderType: ['folderPoly1'],
        folder: folderDoc.id,
      },
    })

    const findFolder = await payload.find({
      collection: 'payload-folders',
      where: {
        id: {
          equals: folderDoc.id,
        },
      },
      joins: {
        documentsAndFolders: {
          limit: 100_000,
          sort: 'name',
          where: {
            and: [
              {
                relationTo: {
                  equals: 'payload-folders',
                },
              },
              {
                folderType: {
                  in: ['folderPoly1'],
                },
              },
            ],
          },
        },
      },
    })

    expect(findFolder?.docs[0]?.documentsAndFolders?.docs).toHaveLength(1)
  })

  it('should query where with exists for hasMany select fields', async () => {
    await payload.delete({ collection: 'payload-folders', where: {} })
    const folderDoc = await payload.create({
      collection: 'payload-folders',
      data: {
        name: 'scopedFolder',
        folderType: ['folderPoly1', 'folderPoly2'],
      },
    })

    await payload.create({
      collection: 'payload-folders',
      data: {
        name: 'childFolder',
        folderType: ['folderPoly1'],
        folder: folderDoc.id,
      },
    })

    const findFolder = await payload.find({
      collection: 'payload-folders',
      where: {
        id: {
          equals: folderDoc.id,
        },
      },
      joins: {
        documentsAndFolders: {
          limit: 100_000,
          sort: 'name',
          where: {
            and: [
              {
                relationTo: {
                  equals: 'payload-folders',
                },
              },
              {
                or: [
                  {
                    folderType: {
                      in: ['folderPoly1'],
                    },
                  },
                  {
                    folderType: {
                      exists: false,
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    })

    expect(findFolder?.docs[0]?.documentsAndFolders?.docs).toHaveLength(1)
  })

  it('should filter joins using where query', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      joins: {
        relatedPosts: {
          sort: '-title',
          where: {
            title: {
              equals: 'test 9',
            },
          },
        },
      },
      collection: categoriesSlug,
    })

    expect(categoryWithPosts.relatedPosts.docs).toHaveLength(1)
    expect(categoryWithPosts.relatedPosts.hasNextPage).toStrictEqual(false)
  })

  it('should apply defaultSort when no sort is specified in join query', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
    })

    // relatedPosts join has defaultSort: '-title', defaultLimit: 5
    expect(categoryWithPosts.relatedPosts!.docs).toHaveLength(5)
    expect((categoryWithPosts.relatedPosts!.docs![0] as Post).title).toStrictEqual('test 9')
  })

  it('should override defaultSort when sort is specified in join query', async () => {
    const categoryWithPosts = await payload.findByID({
      id: category.id,
      collection: categoriesSlug,
      joins: {
        relatedPosts: {
          sort: 'title',
        },
      },
    })

    // ascending sort overrides defaultSort: '-title'
    expect((categoryWithPosts.relatedPosts!.docs![0] as Post).title).toStrictEqual('test 0')
  })

  it('should populate joins using find', async () => {
    const result = await payload.find({
      collection: categoriesSlug,
      where: {
        id: { equals: category.id },
      },
    })

    const [categoryWithPosts] = result.docs

    expect(categoryWithPosts.group.relatedPosts.docs).toHaveLength(10)
    expect(categoryWithPosts.group.relatedPosts.docs[0]).toHaveProperty('title')
    expect(categoryWithPosts.group.relatedPosts.docs[0].title).toBe('test 14')
  })

  it('should populate joins using find with hasMany relationships', async () => {
    const result = await payload.find({
      collection: categoriesSlug,
      where: {
        id: { equals: category.id },
      },
    })
    const otherResult = await payload.find({
      collection: categoriesSlug,
      where: {
        id: { equals: otherCategory.id },
      },
    })

    const [categoryWithPosts] = result.docs
    const [otherCategoryWithPosts] = otherResult.docs

    expect(categoryWithPosts.hasManyPosts.docs).toHaveLength(10)
    expect(categoryWithPosts.hasManyPosts.docs[0]).toHaveProperty('title')
    expect(categoryWithPosts.hasManyPosts.docs[0].title).toBe('test 14')
    expect(otherCategoryWithPosts.hasManyPosts.docs).toHaveLength(8)
    expect(otherCategoryWithPosts.hasManyPosts.docs[0]).toHaveProperty('title')
    expect(otherCategoryWithPosts.hasManyPosts.docs[0].title).toBe('test 14')
  })

  it('should populate joins using find with hasMany localized relationships', async () => {
    const post_1 = await createPost(
      {
        title: `test es localized 1`,
        categoriesLocalized: [category.id],
        group: {
          category: category.id,
          camelCaseCategory: category.id,
        },
      },
      'es',
    )

    const post_2 = await createPost(
      {
        title: `test es localized 2`,
        categoriesLocalized: [otherCategory.id],
        group: {
          category: category.id,
          camelCaseCategory: category.id,
        },
      },
      'es',
    )

    const resultEn = await payload.find({
      collection: categoriesSlug,
      where: {
        id: { equals: category.id },
      },
    })
    const otherResultEn = await payload.find({
      collection: categoriesSlug,
      where: {
        id: { equals: otherCategory.id },
      },
    })

    const [categoryWithPostsEn] = resultEn.docs
    const [otherCategoryWithPostsEn] = otherResultEn.docs

    expect(categoryWithPostsEn.hasManyPostsLocalized.docs).toHaveLength(10)
    expect(categoryWithPostsEn.hasManyPostsLocalized.docs[0]).toHaveProperty('title')
    expect(categoryWithPostsEn.hasManyPostsLocalized.docs[0].title).toBe('test 14')
    expect(otherCategoryWithPostsEn.hasManyPostsLocalized.docs).toHaveLength(8)
    expect(otherCategoryWithPostsEn.hasManyPostsLocalized.docs[0]).toHaveProperty('title')
    expect(otherCategoryWithPostsEn.hasManyPostsLocalized.docs[0].title).toBe('test 14')

    const resultEs = await payload.find({
      collection: categoriesSlug,
      locale: 'es',
      where: {
        id: { equals: category.id },
      },
    })
    const otherResultEs = await payload.find({
      collection: categoriesSlug,
      locale: 'es',
      where: {
        id: { equals: otherCategory.id },
      },
    })

    const [categoryWithPostsEs] = resultEs.docs
    const [otherCategoryWithPostsEs] = otherResultEs.docs

    expect(categoryWithPostsEs.hasManyPostsLocalized.docs).toHaveLength(1)
    expect(categoryWithPostsEs.hasManyPostsLocalized.docs[0].title).toBe('test es localized 1')

    expect(otherCategoryWithPostsEs.hasManyPostsLocalized.docs).toHaveLength(1)
    expect(otherCategoryWithPostsEs.hasManyPostsLocalized.docs[0].title).toBe('test es localized 2')

    // clean up
    await payload.delete({
      collection: postsSlug,
      where: {
        id: {
          in: [post_1.id, post_2.id],
        },
      },
    })
  })

  it('should not error when deleting documents with joins', async () => {
    const category = await payload.create({
      collection: categoriesSlug,
      data: {
        name: 'category with post',
      },
    })

    await createPost({
      category: category.id,
    })

    const result = await payload.delete({
      collection: categoriesSlug,
      // id: category.id,
      where: {
        id: { equals: category.id },
      },
    })

    expect(result.docs[0].id).toStrictEqual(category.id)
  })

  describe('`where` filters', () => {
    let categoryWithFilteredPost
    beforeAll(async () => {
      categoryWithFilteredPost = await payload.create({
        collection: categoriesSlug,
        data: {
          name: 'category with filtered post',
        },
      })

      await createPost({
        title: 'filtered post',
        category: categoryWithFilteredPost.id,
        isFiltered: true,
      })

      await createPost({
        title: 'unfiltered post',
        category: categoryWithFilteredPost.id,
        isFiltered: false,
      })

      categoryWithFilteredPost = await payload.findByID({
        id: categoryWithFilteredPost.id,
        collection: categoriesSlug,
      })
    })

    it('should filter joins using where from field config', () => {
      expect(categoryWithFilteredPost.filtered.docs).toHaveLength(1)
    })

    it('should filter joins using where from field config and the requested filter', async () => {
      categoryWithFilteredPost = await payload.findByID({
        id: categoryWithFilteredPost.id,
        collection: categoriesSlug,
        joins: {
          filtered: {
            where: {
              title: { not_equals: 'unfiltered post' },
            },
          },
        },
      })

      expect(categoryWithFilteredPost.filtered.docs).toHaveLength(0)
    })
  })

  describe('Joins with localization', () => {
    let localizedCategory: Category

    beforeAll(async () => {
      localizedCategory = await payload.create({
        collection: 'localized-categories',
        locale: 'en',
        data: {
          name: 'localized category',
        },
      })
      const post1 = await payload.create({
        collection: 'localized-posts',
        locale: 'en',
        data: {
          title: 'english post 1',
          category: localizedCategory.id,
        },
      })
      await payload.update({
        collection: 'localized-posts',
        id: post1.id,
        locale: 'es',
        data: {
          title: 'spanish post',
          category: localizedCategory.id,
        },
      })
      await payload.create({
        collection: 'localized-posts',
        locale: 'en',
        data: {
          title: 'english post 2',
          category: localizedCategory.id,
        },
      })
    })

    it('should populate joins using findByID with localization on the relationship', async () => {
      const enCategory = await payload.findByID({
        id: localizedCategory.id,
        collection: 'localized-categories',
        locale: 'en',
      })
      const esCategory = await payload.findByID({
        id: localizedCategory.id,
        collection: 'localized-categories',
        locale: 'es',
      })
      expect(enCategory.relatedPosts.docs).toHaveLength(2)
      expect(esCategory.relatedPosts.docs).toHaveLength(1)
    })
  })

  describe('Joins with versions', () => {
    afterEach(async () => {
      await payload.delete({ collection: 'versions', where: {} })
      await payload.delete({ collection: 'categories-versions', where: {} })
    })

    it('should populate joins when versions on both sides draft false', async () => {
      const category = await payload.create({ collection: 'categories-versions', data: {} })

      const version = await payload.create({
        collection: 'versions',
        data: { title: 'version', categoryVersion: category.id },
      })

      const res = await payload.find({ collection: 'categories-versions', draft: false })

      expect(res.docs[0].relatedVersions.docs[0].id).toBe(version.id)
    })

    it('should populate joins with hasMany relationships when versions on both sides draft false', async () => {
      const category = await payload.create({ collection: 'categories-versions', data: {} })

      const version = await payload.create({
        collection: 'versions',
        data: { title: 'version', categoryVersions: [category.id] },
      })

      const res = await payload.find({ collection: 'categories-versions', draft: false })

      expect(res.docs[0].relatedVersionsMany.docs[0].id).toBe(version.id)
    })

    it('should populate joins with hasMany relationships when versions on both sides draft true payload.db.queryDrafts', async () => {
      const category = await payload.create({ collection: 'categories-versions', data: {} })

      const version = await payload.create({
        collection: 'versions',
        data: { title: 'version', categoryVersion: category.id },
      })

      const res = await payload.find({
        collection: 'categories-versions',
        draft: true,
      })

      expect(res.docs[0].relatedVersions.docs[0].id).toBe(version.id)
    })

    it('should apply the join query when reading drafts', async () => {
      const category = await payload.create({ collection: 'categories-versions', data: {} })

      for (const title of ['first', 'second', 'third']) {
        await payload.create({
          collection: 'versions',
          data: { categoryVersion: category.id, title },
        })
      }

      const res = await payload.find({
        collection: 'categories-versions',
        draft: true,
        joins: {
          relatedVersions: {
            limit: 1,
            where: { title: { not_equals: 'first' } },
          },
        },
      })

      expect(res.docs[0].relatedVersions.docs).toHaveLength(1)
      expect(res.docs[0].relatedVersions.hasNextPage).toBe(true)
      expect(res.docs[0].relatedVersions.docs[0].title).not.toBe('first')
    })

    it('should populate joins with hasMany when on both sides documents are in draft', async () => {
      const category = await payload.create({
        collection: 'categories-versions',
        data: { _status: 'draft' },
        draft: true,
      })

      const version = await payload.create({
        collection: 'versions',
        data: { title: 'original-title', _status: 'draft', categoryVersion: category.id },
        draft: true,
      })

      await payload.update({
        collection: 'versions',
        id: version.id,
        data: { title: 'updated-title' },
        draft: true,
      })

      const res = await payload.find({
        collection: 'categories-versions',
        draft: true,
      })

      expect(res.docs[0].relatedVersions.docs[0].id).toBe(version.id)
      expect(res.docs[0].relatedVersions.docs[0].title).toBe('updated-title')
    })

    it('should populate joins when versions on both sides draft true payload.db.queryDrafts', async () => {
      const category = await payload.create({ collection: 'categories-versions', data: {} })

      const version = await payload.create({
        collection: 'versions',
        data: { categoryVersions: [category.id], title: 'version' },
      })

      const res = await payload.find({
        collection: 'categories-versions',
        draft: true,
      })

      expect(res.docs[0].relatedVersionsMany.docs[0].id).toBe(version.id)
    })
  })

  describe('REST', () => {
    it('should have simple paginate for joins', async () => {
      const query = {
        depth: 1,
        where: {
          name: { equals: 'paginate example' },
        },
        joins: {
          relatedPosts: {
            sort: 'createdAt',
            limit: 4,
          },
        },
      }
      const pageWithLimit = await restClient.GET(`/categories`, { query }).then((res) => res.json())

      query.joins.relatedPosts.limit = 0
      const unlimited = await restClient.GET(`/categories`, { query }).then((res) => res.json())

      expect(pageWithLimit.docs[0].relatedPosts.docs).toHaveLength(4)
      expect(pageWithLimit.docs[0].relatedPosts.docs[0].title).toStrictEqual('test 0')
      expect(pageWithLimit.docs[0].relatedPosts.hasNextPage).toStrictEqual(true)

      expect(unlimited.docs[0].relatedPosts.docs).toHaveLength(15)
      expect(unlimited.docs[0].relatedPosts.docs[0].title).toStrictEqual('test 0')
      expect(unlimited.docs[0].relatedPosts.hasNextPage).toStrictEqual(false)
    })

    it('should have simple paginate with page for joins', async () => {
      const query = {
        depth: 1,
        where: {
          name: { equals: 'paginate example' },
        },
        joins: {
          relatedPosts: {
            sort: 'createdAt',
            limit: 2,
            page: 1,
          },
        },
      }
      let pageWithLimit = await restClient.GET(`/categories`, { query }).then((res) => res.json())

      query.joins.relatedPosts.limit = 0
      const unlimited = await restClient.GET(`/categories`, { query }).then((res) => res.json())

      expect(pageWithLimit.docs[0].relatedPosts.docs).toHaveLength(2)
      expect(pageWithLimit.docs[0].relatedPosts.docs[0].id).toBe(
        unlimited.docs[0].relatedPosts.docs[0].id,
      )
      expect(pageWithLimit.docs[0].relatedPosts.docs[1].id).toBe(
        unlimited.docs[0].relatedPosts.docs[1].id,
      )
      query.joins.relatedPosts.limit = 2
      query.joins.relatedPosts.page = 2

      pageWithLimit = await restClient.GET(`/categories`, { query }).then((res) => res.json())

      expect(pageWithLimit.docs[0].relatedPosts.docs).toHaveLength(2)
      expect(pageWithLimit.docs[0].relatedPosts.docs[0].id).toBe(
        unlimited.docs[0].relatedPosts.docs[2].id,
      )
      expect(pageWithLimit.docs[0].relatedPosts.docs[1].id).toBe(
        unlimited.docs[0].relatedPosts.docs[3].id,
      )
    })

    it('should respect access control for join collections', async () => {
      const { docs } = await payload.find({
        collection: categoriesJoinRestrictedSlug,
        where: {
          name: { equals: 'categoryJoinRestricted' },
        },
        overrideAccess: false,
        user,
      })
      const [categoryWithRestrictedPosts] = docs
      expect(categoryWithRestrictedPosts.collectionRestrictedJoin.docs).toHaveLength(1)
      expect(categoryWithRestrictedPosts.collectionRestrictedJoin.docs[0].title).toStrictEqual(
        'should allow read',
      )
    })

    it('should respect access control for join request `where` queries', async () => {
      await expect(
        payload.findByID({
          id: category.id,
          collection: categoriesSlug,
          overrideAccess: false,
          user,
          joins: {
            relatedPosts: {
              where: {
                restrictedField: { equals: 'restricted' },
              },
            },
          },
        }),
      ).rejects.toThrow('The following path cannot be queried: restrictedField')
    })

    it('should respect access control of join field configured `where` queries', async () => {
      const restrictedCategory = await payload.create({
        collection: restrictedCategoriesSlug,
        data: {
          name: 'restricted category',
        },
      })
      await createPost({
        collection: restrictedPostsSlug,
        data: {
          title: 'restricted post',
          category: restrictedCategory.id,
        },
      })
      await expect(
        payload.findByID({
          id: category.id,
          collection: restrictedCategoriesSlug,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: restrictedField')
    })

    it('should sort joins', async () => {
      const response = await restClient
        .GET(`/categories/${category.id}?joins[relatedPosts][sort]=-title`)
        .then((res) => res.json())
      expect(response.relatedPosts.docs[0].title).toStrictEqual('test 9')
    })

    it('should query in on collections with joins', async () => {
      const response = await restClient
        .GET(`/categories?where[id][in]=${category.id}`)
        .then((res) => res.json())
      expect(response.docs[0].name).toStrictEqual(category.name)
    })
  })

  describe('GraphQL', () => {
    it('should have simple paginate for joins', async () => {
      const queryWithLimit = `query {
    Categories(where: {
            name: { equals: "paginate example" }
          }) {
          docs {
            relatedPosts(
              sort: "createdAt",
              limit: 4
            ) {
              docs {
                title
              }
              hasNextPage
            }
          }
        }
      }`
      const pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())

      const queryUnlimited = `query {
        Categories(
          where: {
            name: { equals: "paginate example" }
          }
        ) {
          docs {
            relatedPosts(
              sort: "createdAt",
              limit: 0
            ) {
              docs {
                title
                createdAt
              }
              hasNextPage
            }
          }
        }
      }`

      const unlimited = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryUnlimited }) })
        .then((res) => res.json())

      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs).toHaveLength(4)
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs[0].title).toStrictEqual(
        'test 0',
      )
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.hasNextPage).toStrictEqual(true)

      expect(unlimited.data.Categories.docs[0].relatedPosts.docs).toHaveLength(15)
      expect(unlimited.data.Categories.docs[0].relatedPosts.docs[0].title).toStrictEqual('test 0')
      expect(unlimited.data.Categories.docs[0].relatedPosts.hasNextPage).toStrictEqual(false)
    })

    it('should return totalDocs with count: true', async () => {
      const queryWithLimit = `query {
    Categories(where: {
            name: { equals: "paginate example" }
          }) {
          docs {
            relatedPosts(
              sort: "createdAt",
              limit: 4,
              count: true
            ) {
              docs {
                title
              }
              hasNextPage
              totalDocs
            }
          }
        }
      }`
      const pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs).toHaveLength(4)
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs[0].title).toStrictEqual(
        'test 0',
      )
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.hasNextPage).toStrictEqual(true)
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.totalDocs).toStrictEqual(15)
    })

    it('should have simple paginate with page for joins', async () => {
      let queryWithLimit = `query {
    Categories(where: {
            name: { equals: "paginate example" }
          }) {
          docs {
            relatedPosts(
              sort: "createdAt",
              limit: 2
            ) {
              docs {
                title
              }
              hasNextPage
            }
          }
        }
      }`
      let pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())

      const queryUnlimited = `query {
        Categories(
          where: {
            name: { equals: "paginate example" }
          }
        ) {
          docs {
            relatedPosts(
              sort: "createdAt",
              limit: 0
            ) {
              docs {
                title
                createdAt
              }
              hasNextPage
            }
          }
        }
      }`

      const unlimited = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryUnlimited }) })
        .then((res) => res.json())

      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs).toHaveLength(2)
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs[0].id).toStrictEqual(
        unlimited.data.Categories.docs[0].relatedPosts.docs[0].id,
      )
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs[1].id).toStrictEqual(
        unlimited.data.Categories.docs[0].relatedPosts.docs[1].id,
      )

      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.hasNextPage).toStrictEqual(true)

      queryWithLimit = `query {
        Categories(where: {
                name: { equals: "paginate example" }
              }) {
              docs {
                relatedPosts(
                  sort: "createdAt",
                  limit: 2,
                  page: 2,
                ) {
                  docs {
                    title
                  }
                  hasNextPage
                }
              }
            }
          }`

      pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())

      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs[0].id).toStrictEqual(
        unlimited.data.Categories.docs[0].relatedPosts.docs[2].id,
      )
      expect(pageWithLimit.data.Categories.docs[0].relatedPosts.docs[1].id).toStrictEqual(
        unlimited.data.Categories.docs[0].relatedPosts.docs[3].id,
      )
    })

    it('should return every document once across GraphQL join pages', async () => {
      const getJoin = async (args: string) => {
        const query = `query {
          Category(id: ${categoryID}) {
            relatedPosts(sort: "title", ${args}) {
              docs {
                title
              }
              hasNextPage
              totalDocs
            }
          }
        }`

        const { data } = await restClient
          .GRAPHQL_POST({ body: JSON.stringify({ query }) })
          .then((res) => res.json())

        return data.Category.relatedPosts
      }

      const all = await getJoin('limit: 0')
      expect(all.docs).toHaveLength(15)

      for (const count of [false, true]) {
        const pages = []

        for (const page of [1, 2, 3, 4]) {
          pages.push(await getJoin(`limit: 4, page: ${page}, count: ${count}`))
        }

        expect(pages.flatMap(({ docs }) => docs)).toEqual(all.docs)
        expect(pages.map(({ hasNextPage }) => hasNextPage)).toEqual([true, true, true, false])
        expect(pages.map(({ totalDocs }) => totalDocs)).toEqual(Array(4).fill(count ? 15 : null))
      }
    })

    it('should have simple paginate with page for joins polymorphic', async () => {
      let queryWithLimit = `query {
    Categories(where: {
            name: { equals: "paginate example" }
          }) {
          docs {
            polymorphic(
              sort: "createdAt",
              limit: 2
            ) {
              docs {
                title
              }
              hasNextPage
            }
          }
        }
      }`
      let pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())

      const queryUnlimited = `query {
        Categories(
          where: {
            name: { equals: "paginate example" }
          }
        ) {
          docs {
            polymorphic(
              sort: "createdAt",
              limit: 0
            ) {
              docs {
                title
                createdAt
              }
              hasNextPage
            }
          }
        }
      }`

      const unlimited = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryUnlimited }) })
        .then((res) => res.json())

      expect(pageWithLimit.data.Categories.docs[0].polymorphic.docs).toHaveLength(2)
      expect(pageWithLimit.data.Categories.docs[0].polymorphic.docs[0].id).toStrictEqual(
        unlimited.data.Categories.docs[0].polymorphic.docs[0].id,
      )
      expect(pageWithLimit.data.Categories.docs[0].polymorphic.docs[1].id).toStrictEqual(
        unlimited.data.Categories.docs[0].polymorphic.docs[1].id,
      )

      expect(pageWithLimit.data.Categories.docs[0].polymorphic.hasNextPage).toStrictEqual(true)

      queryWithLimit = `query {
        Categories(where: {
                name: { equals: "paginate example" }
              }) {
              docs {
                polymorphic(
                  sort: "createdAt",
                  limit: 2,
                  page: 2,
                ) {
                  docs {
                    title
                  }
                  hasNextPage
                }
              }
            }
          }`

      pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())

      expect(pageWithLimit.data.Categories.docs[0].polymorphic.docs[0].id).toStrictEqual(
        unlimited.data.Categories.docs[0].polymorphic.docs[2].id,
      )
      expect(pageWithLimit.data.Categories.docs[0].polymorphic.docs[1].id).toStrictEqual(
        unlimited.data.Categories.docs[0].polymorphic.docs[3].id,
      )
    })

    it('should populate joins with hasMany when on both sides documents are in draft', async () => {
      const category = await payload.create({
        collection: 'categories-versions',
        data: { _status: 'draft' },
        draft: true,
      })

      const version = await payload.create({
        collection: 'versions',
        data: { _status: 'draft', title: 'original-title', categoryVersion: category.id },
        draft: true,
      })

      await payload.update({
        collection: 'versions',
        draft: true,
        id: version.id,
        data: { title: 'updated-title' },
      })

      const query = `query {
        CategoriesVersions(draft: true) {
              docs {
                  relatedVersions(
                    limit: 1
                  ) {
                    docs {
                      id,
                      title
                    }
                    hasNextPage
                  }
                }
            }
          }`

      const res = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())

      expect(res.data.CategoriesVersions.docs[0].relatedVersions.docs[0].id).toBe(version.id)
      expect(res.data.CategoriesVersions.docs[0].relatedVersions.docs[0].title).toBe(
        'updated-title',
      )
    })

    it('should have simple paginate for joins inside groups', async () => {
      const queryWithLimit = `query {
    Categories(where: {
            name: { equals: "paginate example" }
          }) {
          docs {
            group {
              relatedPosts(
                sort: "createdAt",
                limit: 4
              ) {
                docs {
                  title
                }
                hasNextPage
              }
            }
          }
        }
      }`
      const pageWithLimit = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryWithLimit }) })
        .then((res) => res.json())

      const queryUnlimited = `query {
        Categories(
          where: {
            name: { equals: "paginate example" }
          }
        ) {
          docs {
            group {
              relatedPosts(
                sort: "createdAt",
                limit: 0
              ) {
                docs {
                  title
                }
                hasNextPage
              }
            }
          }
        }
      }`

      const unlimited = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query: queryUnlimited }) })
        .then((res) => res.json())

      expect(pageWithLimit.data.Categories.docs[0].group.relatedPosts.docs).toHaveLength(4)
      expect(pageWithLimit.data.Categories.docs[0].group.relatedPosts.docs[0].title).toStrictEqual(
        'test 0',
      )
      expect(pageWithLimit.data.Categories.docs[0].group.relatedPosts.hasNextPage).toStrictEqual(
        true,
      )

      expect(unlimited.data.Categories.docs[0].group.relatedPosts.docs).toHaveLength(15)
      expect(unlimited.data.Categories.docs[0].group.relatedPosts.docs[0].title).toStrictEqual(
        'test 0',
      )
      expect(unlimited.data.Categories.docs[0].group.relatedPosts.hasNextPage).toStrictEqual(false)
    })

    it('should sort joins', async () => {
      const query = `query {
        Category(id: ${categoryID}) {
          relatedPosts(
            sort: "-title"
          ) {
            docs {
              title
            }
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())
      expect(response.data.Category.relatedPosts.docs[0].title).toStrictEqual('test 9')
    })

    it('should query in on collections with joins', async () => {
      const query = `query {
         Category(id: ${categoryID}) {
          relatedPosts(
            where: {
              title: {
                equals: "test 3"
              }
            }
          ) {
            docs {
              title
            }
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())
      expect(response.data.Category.relatedPosts.docs[0].title).toStrictEqual('test 3')
    })

    it('should respect access control for join collections', async () => {
      const query = `query {
        CategoriesJoinRestricteds {
          docs {
            name
            collectionRestrictedJoin {
              docs {
                title
                canRead
              }
            }
          }
        }
      }`

      const response = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((res) => res.json())
      const [categoryWithRestrictedPosts] = response.data.CategoriesJoinRestricteds.docs
      expect(categoryWithRestrictedPosts.collectionRestrictedJoin.docs).toHaveLength(1)
      expect(categoryWithRestrictedPosts.collectionRestrictedJoin.docs[0].title).toStrictEqual(
        'should allow read',
      )
    })
  })

  it('should work id.in command delimited querying with joins', async () => {
    const allCategories = await payload.find({ collection: categoriesSlug, pagination: false })

    const allCategoriesByIds = await restClient
      .GET(`/categories`, {
        query: {
          where: {
            id: {
              in: allCategories.docs.map((each) => each.id).join(','),
            },
          },
        },
      })
      .then((res) => res.json())

    expect(allCategories.totalDocs).toBe(allCategoriesByIds.totalDocs)
  })

  it('should join with singular collection name', async () => {
    const {
      docs: [category],
    } = await payload.find({ collection: categoriesSlug, limit: 1, depth: 0 })

    const singular = await payload.create({
      collection: 'singular',
      data: { category: category.id },
    })

    const categoryWithJoins = await payload.findByID({
      collection: categoriesSlug,
      id: category.id,
    })

    expect((categoryWithJoins.singulars.docs[0] as Singular).id).toBe(singular.id)
  })

  it('local API should not populate individual join by providing schemaPath=false', async () => {
    const {
      docs: [res],
    } = await payload.find({
      collection: categoriesSlug,
      where: {
        id: { equals: category.id },
      },
      joins: {
        relatedPosts: false,
      },
    })

    // removed from the result
    expect(res.relatedPosts).toBeUndefined()

    expect(res.hasManyPosts.docs).toBeDefined()
    expect(res.hasManyPostsLocalized.docs).toBeDefined()
    expect(res.group.relatedPosts.docs).toBeDefined()
    expect(res.group.camelCasePosts.docs).toBeDefined()
  })

  it('rEST API should not populate individual join by providing schemaPath=false', async () => {
    const {
      docs: [res],
    } = await restClient
      .GET(`/${categoriesSlug}`, {
        query: {
          where: {
            id: { equals: category.id },
          },
          joins: {
            relatedPosts: false,
          },
        },
      })
      .then((res) => res.json())

    // removed from the result
    expect(res.relatedPosts).toBeUndefined()

    expect(res.hasManyPosts.docs).toBeDefined()
    expect(res.hasManyPostsLocalized.docs).toBeDefined()
    expect(res.group.relatedPosts.docs).toBeDefined()
    expect(res.group.camelCasePosts.docs).toBeDefined()
  })

  it('should have correct totalDocs', async () => {
    for (let i = 0; i < 50; i++) {
      await payload.create({ collection: categoriesSlug, data: { name: 'totalDocs' } })
    }

    const count = await payload.count({
      collection: categoriesSlug,
      where: { name: { equals: 'totalDocs' } },
    })
    expect(count.totalDocs).toBe(50)

    const find = await payload.find({
      collection: categoriesSlug,
      limit: 5,
      where: { name: { equals: 'totalDocs' } },
    })
    expect(find.totalDocs).toBe(50)
    expect(find.docs).toHaveLength(5)

    await payload.delete({ collection: categoriesSlug, where: { name: { equals: 'totalDocs' } } })
  })

  it('should self join', async () => {
    const doc_1 = await payload.create({ collection: 'self-joins', data: {} })
    const doc_2 = await payload.create({ collection: 'self-joins', data: { rel: doc_1 }, depth: 0 })

    const data = await payload.findByID({ collection: 'self-joins', id: doc_1.id, depth: 1 })

    expect((data.joins.docs[0] as TypeWithID).id).toBe(doc_2.id)
  })

  it('should populate joins on depth 2', async () => {
    const depthJoin_2 = await payload.create({ collection: 'depth-joins-2', data: {}, depth: 0 })
    const depthJoin_1 = await payload.create({
      collection: 'depth-joins-1',
      data: { rel: depthJoin_2 },
      depth: 0,
    })

    const depthJoin_3 = await payload.create({
      collection: 'depth-joins-3',
      data: { rel: depthJoin_1 },
      depth: 0,
    })

    const data = await payload.findByID({
      collection: 'depth-joins-2',
      id: depthJoin_2.id,
      depth: 2,
    })

    const joinedDoc = data.joins.docs[0] as DepthJoins1

    expect(joinedDoc.id).toBe(depthJoin_1.id)

    const joinedDoc2 = joinedDoc.joins.docs[0] as DepthJoins3

    expect(joinedDoc2.id).toBe(depthJoin_3.id)
  })

  describe('Array of collection', () => {
    it('should join across multiple collections', async () => {
      let parent = await payload.create({
        collection: 'multiple-collections-parents',
        depth: 0,
        data: {},
      })

      const child_1 = await payload.create({
        collection: 'multiple-collections-1',
        depth: 0,
        data: {
          parent,
          title: 'doc-1',
        },
      })

      const child_2 = await payload.create({
        collection: 'multiple-collections-2',
        depth: 0,
        data: {
          parent,
          title: 'doc-2',
        },
      })

      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 0,
      })

      const child1Reference = parent.children.docs.find(
        ({ relationTo }) => relationTo === 'multiple-collections-1',
      )
      const child2Reference = parent.children.docs.find(
        ({ relationTo }) => relationTo === 'multiple-collections-2',
      )

      expect(child1Reference?.value).toBe(child_1.id)
      expect(child2Reference?.value).toBe(child_2.id)

      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
      })

      const populatedChild1Reference = parent.children.docs.find(
        ({ relationTo }) => relationTo === 'multiple-collections-1',
      )
      const populatedChild2Reference = parent.children.docs.find(
        ({ relationTo }) => relationTo === 'multiple-collections-2',
      )

      expect(populatedChild1Reference?.value.id).toBe(child_1.id)
      expect(populatedChild2Reference?.value.id).toBe(child_2.id)

      // Pagination across collections
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            limit: 1,
            sort: 'title',
          },
        },
      })

      expect(parent.children.docs).toHaveLength(1)
      expect(parent.children?.hasNextPage).toBe(true)

      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            limit: 2,
            sort: 'title',
          },
        },
      })

      expect(parent.children.docs).toHaveLength(2)
      expect(parent.children?.hasNextPage).toBe(false)

      // Sorting across collections
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            sort: 'title',
          },
        },
      })

      expect(parent.children.docs[0]?.value.title).toBe('doc-1')
      expect(parent.children.docs[1]?.value.title).toBe('doc-2')

      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            sort: '-title',
          },
        },
      })

      expect(parent.children.docs[0]?.value.title).toBe('doc-2')
      expect(parent.children.docs[1]?.value.title).toBe('doc-1')

      // WHERE across collections
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            where: {
              title: {
                equals: 'doc-1',
              },
            },
          },
        },
      })

      expect(parent.children?.docs).toHaveLength(1)
      expect(parent.children.docs[0]?.value.title).toBe('doc-1')

      // WHERE by relationTo (join for specific collectionSlug)
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            where: {
              relationTo: {
                equals: 'multiple-collections-2',
              },
            },
          },
        },
      })

      // WHERE by relationTo with overrideAccess:false
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        overrideAccess: false,
        depth: 1,
        joins: {
          children: {
            where: {
              relationTo: {
                equals: 'multiple-collections-2',
              },
            },
          },
        },
      })

      expect(parent.children?.docs).toHaveLength(1)
      expect(parent.children.docs[0]?.value.title).toBe('doc-2')

      // counting
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
      })

      expect(parent.children?.totalDocs).toBe(2)

      // counting filtered
      parent = await payload.findByID({
        collection: 'multiple-collections-parents',
        id: parent.id,
        depth: 1,
        joins: {
          children: {
            count: true,
            where: {
              relationTo: {
                equals: 'multiple-collections-2',
              },
            },
          },
        },
      })

      expect(parent.children?.totalDocs).toBe(1)
    })

    it('should return all docs across multiple collections with limit 0', async () => {
      const parent = await payload.create({
        collection: 'multiple-collections-parents',
        data: {},
        depth: 0,
      })

      const child1 = await payload.create({
        collection: 'multiple-collections-1',
        data: {
          parent: parent.id,
          title: 'doc-1',
        },
        depth: 0,
      })

      const child2 = await payload.create({
        collection: 'multiple-collections-2',
        data: {
          parent: parent.id,
          title: 'doc-2',
        },
        depth: 0,
      })

      const result = await payload.findByID({
        id: parent.id,
        collection: 'multiple-collections-parents',
        depth: 0,
        joins: {
          children: {
            limit: 0,
          },
        },
      })

      expect(result.children.docs).toHaveLength(2)
      expect(result.children.docs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ relationTo: 'multiple-collections-1', value: child1.id }),
          expect.objectContaining({ relationTo: 'multiple-collections-2', value: child2.id }),
        ]),
      )
      expect(result.children.hasNextPage).toBe(false)
    })
  })

  describeDatabase('Constrained joins', { db: 'drizzle' }, () => {
    afterEach(async () => {
      await payload.delete({ collection: accessJoinArticlesSlug, where: {} })
      await payload.delete({ collection: accessJoinNotesSlug, where: {} })
      await payload.delete({ collection: accessJoinParentsSlug, where: {} })
    })

    const createConstrainedJoinDocuments = async () => {
      const parent = await payload.create({
        collection: accessJoinParentsSlug,
        data: {},
        depth: 0,
      })

      const allowedChild = await payload.create({
        collection: accessJoinArticlesSlug,
        data: {
          articleMeta: {
            articleTags: ['available'],
            status: 'reviewed',
          },
          articleTags: ['available'],
          availability: 'available',
          details: {
            articleTags: ['available'],
            mixedTags: ['available'],
            status: 'available',
            tags: ['available'],
          },
          owner: user,
          parent,
          score: 5,
          settings: { approved: true },
          tags: ['available', 'allowed-marker'],
          title: 'available child',
          variantSelect: 'available',
        },
        depth: 0,
      })

      const restrictedChild = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          articleMeta: { status: 'reviewed' },
          availability: 'unavailable',
          details: {
            mixedTags: 'available',
            tags: ['available'],
          },
          details_status: 'available',
          owner: user,
          parent,
          score: 15,
          settings: { approved: true },
          tags: ['available', 'not-permitted'],
          title: 'restricted child',
          variantSelect: 'available',
        },
        depth: 0,
      })

      const missingAvailabilityChild = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          articleMeta: { status: 'reviewed' },
          availability: 'missing',
          details: {
            mixedTags: 'available',
            tags: ['available'],
          },
          details_status: 'available',
          owner: user,
          parent,
          score: 20,
          settings: { approved: true },
          tags: ['available'],
          title: 'available child',
        },
        depth: 0,
      })

      const partialTagChild = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          articleMeta: { status: 'reviewed' },
          availability: 'available',
          details: {
            mixedTags: 'available',
            tags: ['available'],
          },
          details_status: 'available',
          owner: user,
          parent,
          score: 25,
          settings: { approved: true },
          tags: ['unavailable'],
          title: 'available child',
        },
        depth: 0,
      })

      return {
        allowedChild,
        children: [allowedChild, restrictedChild, missingAvailabilityChild, partialTagChild],
        missingAvailabilityChild,
        parent,
        partialTagChild,
        restrictedChild,
      }
    }

    it('should apply all access constraints through the Local API', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
      expect(result.children.totalDocs).toBe(1)
    })

    it('should apply all access constraints through REST', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 1,
            joins: {
              children: {
                count: true,
              },
            },
          },
        })
        .then((response) => response.json())

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
      expect(result.children.totalDocs).toBe(1)
    })

    it('should apply access constraints to joins nested in a group with an underscore', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 0,
            joins: {
              'join_group.articles': { count: true },
              'join_group.children': { count: true },
            },
          },
        })
        .then((response) => response.json())

      expect(result.join_group.children.docs).toHaveLength(1)
      expect(result.join_group.children.docs[0]?.value).toBe(allowedChild.id)
      expect(result.join_group.children.totalDocs).toBe(1)
      expect(result.join_group.articles.docs).toStrictEqual([allowedChild.id])
      expect(result.join_group.articles.totalDocs).toBe(1)
    })

    it('should apply the where query of a join nested in a group with an underscore', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 0,
            joins: {
              'join_group.children': {
                count: true,
                where: { title: { equals: 'no such title' } },
              },
            },
          },
        })
        .then((response) => response.json())

      expect(result.join_group.children.docs).toHaveLength(0)
      expect(result.join_group.children.totalDocs).toBe(0)
    })

    it('should ignore join queries keyed on a path that is not a join field', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      // The group is named `join_group`, so `join.group.*` does not match any field
      const response = await restClient.GET(`/${accessJoinParentsSlug}/${parent.id}`, {
        query: {
          depth: 0,
          joins: {
            'join.group.articles': { count: true, where: { title: { exists: true } } },
            'join.group.children': { count: true, where: { title: { exists: true } } },
          },
        },
      })

      expect(response.status).toBe(200)

      const result = await response.json()

      expect(result.join_group.children.docs).toHaveLength(1)
      expect(result.join_group.children.docs[0]?.value).toBe(allowedChild.id)
      expect(result.join_group.children.totalDocs).toBeUndefined()
      expect(result.join_group.articles.docs).toStrictEqual([allowedChild.id])
    })

    it('should normalize REST values for has-many select join constraints', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const noTagsResult = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 1,
            joins: {
              children: {
                count: true,
                where: { tags: { exists: 'false' } },
              },
            },
          },
        })
        .then((response) => response.json())
      const matchingTagResult = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 1,
            joins: {
              children: {
                count: true,
                where: { tags: { in: 'available' } },
              },
            },
          },
        })
        .then((response) => response.json())

      expect(noTagsResult.children.docs).toHaveLength(0)
      expect(noTagsResult.children.totalDocs).toBe(0)
      expect(matchingTagResult.children.docs).toHaveLength(1)
      expect(matchingTagResult.children.docs[0]?.value.id).toBe(allowedChild.id)
      expect(matchingTagResult.children.totalDocs).toBe(1)
    })

    it('should normalize REST values for absent scalar and relationTo constraints', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()
      const allowedNote = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          availability: 'available',
          parent,
          tags: ['available'],
          title: 'available note',
        },
        depth: 0,
      })

      const absentScalarResult = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 1,
            joins: {
              children: {
                count: true,
                where: { 'details.status': { exists: 'false' } },
              },
            },
          },
        })
        .then((response) => response.json())
      const relationToResult = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 1,
            joins: {
              children: {
                count: true,
                where: {
                  relationTo: { in: `${accessJoinArticlesSlug},${accessJoinNotesSlug}` },
                },
              },
            },
          },
        })
        .then((response) => response.json())
      const relationToReferences = relationToResult.children.docs
        .map(({ relationTo, value }) => `${relationTo}:${value.id.toString()}`)
        .sort()

      expect(absentScalarResult.children.docs).toHaveLength(1)
      expect(absentScalarResult.children.docs[0]?.value.id).toBe(allowedNote.id)
      expect(absentScalarResult.children.totalDocs).toBe(1)
      expect(relationToReferences).toEqual(
        [
          `${accessJoinArticlesSlug}:${allowedChild.id.toString()}`,
          `${accessJoinNotesSlug}:${allowedNote.id.toString()}`,
        ].sort(),
      )
      expect(relationToResult.children.totalDocs).toBe(2)
    })

    it('should reject an access value that cannot be normalized', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useUndefinedInAccessConstraint: true },
          depth: 1,
          joins: { children: { count: true } },
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: id.in')
    })

    it('should apply all operators in Local API join constraints', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            where: {
              score: {
                greater_than: 0,
                less_than: 10,
              },
            },
          },
        },
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
    })

    it('should match null values with equals join constraints', async () => {
      const { parent } = await createConstrainedJoinDocuments()
      const childWithoutAvailability = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          parent,
          title: 'child without availability',
        },
        depth: 0,
      })

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            where: {
              availability: {
                equals: null,
              },
            },
          },
        },
      })
      const resultReferences = result.children.docs
        .map(({ relationTo, value }) => `${relationTo}:${value.id.toString()}`)
        .sort()

      expect(resultReferences).toEqual([
        `${accessJoinNotesSlug}:${childWithoutAvailability.id.toString()}`,
      ])
    })

    it('should include null values with not_equals join constraints', async () => {
      const { allowedChild, missingAvailabilityChild, parent, partialTagChild } =
        await createConstrainedJoinDocuments()
      const childWithoutAvailability = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          parent,
          title: 'child without availability',
        },
        depth: 0,
      })

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            where: {
              availability: {
                not_equals: 'unavailable',
              },
            },
          },
        },
      })
      const resultReferences = result.children.docs
        .map(({ relationTo, value }) => `${relationTo}:${value.id.toString()}`)
        .sort()

      expect(resultReferences).toEqual(
        [
          `${accessJoinArticlesSlug}:${allowedChild.id.toString()}`,
          `${accessJoinNotesSlug}:${childWithoutAvailability.id.toString()}`,
          `${accessJoinNotesSlug}:${missingAvailabilityChild.id.toString()}`,
          `${accessJoinNotesSlug}:${partialTagChild.id.toString()}`,
        ].sort(),
      )
    })

    it('should exclude null values with not_equals null join constraints', async () => {
      const { allowedChild, missingAvailabilityChild, parent, partialTagChild, restrictedChild } =
        await createConstrainedJoinDocuments()
      const childWithoutAvailability = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          parent,
          title: 'child without availability',
        },
        depth: 0,
      })

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            where: {
              availability: {
                not_equals: null,
              },
            },
          },
        },
      })
      const resultReferences = result.children.docs
        .map(({ relationTo, value }) => `${relationTo}:${value.id.toString()}`)
        .sort()

      expect(resultReferences).toEqual(
        [
          `${accessJoinArticlesSlug}:${allowedChild.id.toString()}`,
          `${accessJoinNotesSlug}:${missingAvailabilityChild.id.toString()}`,
          `${accessJoinNotesSlug}:${partialTagChild.id.toString()}`,
          `${accessJoinNotesSlug}:${restrictedChild.id.toString()}`,
        ].sort(),
      )
      expect(resultReferences).not.toContain(
        `${accessJoinNotesSlug}:${childWithoutAvailability.id.toString()}`,
      )
    })

    it('should match null values in in join constraints', async () => {
      const { parent, restrictedChild } = await createConstrainedJoinDocuments()
      const childWithoutAvailability = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          parent,
          title: 'child without availability',
        },
        depth: 0,
      })

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            where: {
              availability: {
                in: ['unavailable', null],
              },
            },
          },
        },
      })
      const resultReferences = result.children.docs
        .map(({ relationTo, value }) => `${relationTo}:${value.id.toString()}`)
        .sort()

      expect(resultReferences).toEqual(
        [
          `${accessJoinNotesSlug}:${childWithoutAvailability.id.toString()}`,
          `${accessJoinNotesSlug}:${restrictedChild.id.toString()}`,
        ].sort(),
      )
    })

    it('should apply all operators to has-many select join constraints', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        depth: 1,
        joins: {
          children: {
            where: {
              tags: {
                equals: 'available',
                in: ['allowed-marker'],
              },
            },
          },
        },
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
    })

    itDatabase(
      'should reject polymorphic join access constraints that cannot be applied',
      { db: (adapter) => adapter === 'postgres' },
      async () => {
        const { parent } = await createConstrainedJoinDocuments()

        await expect(
          payload.findByID({
            id: parent.id,
            collection: accessJoinParentsSlug,
            context: { useNearAccessConstraint: true },
            depth: 1,
            overrideAccess: false,
            user,
          }),
        ).rejects.toThrow('The following path cannot be queried: coordinates.near')
      },
    )

    it('should reject polymorphic join constraints for incompatible field shapes', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useMixedFieldShapeAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: mixedTags.equals')
    })

    it('should apply nested has-many select access constraints', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useNestedHasManyAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(0)
      expect(result.children.totalDocs).toBe(0)
    })

    it('should match empty nested has-many select fields with exists false', async () => {
      const { parent } = await createConstrainedJoinDocuments()
      const childWithoutTags = await payload.create({
        collection: accessJoinNotesSlug,
        data: {
          parent,
          title: 'available child',
        },
        depth: 0,
      })

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useNestedHasManyAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.relationTo).toBe(accessJoinNotesSlug)
      expect(result.children.docs[0]?.value.id).toBe(childWithoutTags.id)
      expect(result.children.totalDocs).toBe(1)
    })

    it('should reject polymorphic join constraints for incompatible nested field shapes', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useNestedMixedFieldShapeAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: details.mixedTags.equals')
    })

    it('should use exact matching for has-many select contains access constraints', async () => {
      const { allowedChild, parent, partialTagChild } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useContainsAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      const resultIDs = result.children.docs.map(({ value }) =>
        (typeof value === 'object' ? value.id : value).toString(),
      )

      expect(resultIDs).toContain(allowedChild.id.toString())
      expect(resultIDs).not.toContain(partialTagChild.id.toString())
      expect(result.children.totalDocs).toBe(3)
    })

    it('should reject polymorphic join constraints for incompatible scalar field shapes', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useMixedScalarFieldShapeAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: variantValue.equals')
    })

    it('should filter matching scalar select fields across polymorphic join targets', async () => {
      const { allowedChild, parent, restrictedChild } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useScalarSelectAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })
      const resultReferences = result.children.docs
        .map(({ relationTo, value }) => `${relationTo}:${value.id.toString()}`)
        .sort()

      expect(resultReferences).toEqual(
        [
          `${accessJoinArticlesSlug}:${allowedChild.id.toString()}`,
          `${accessJoinNotesSlug}:${restrictedChild.id.toString()}`,
        ].sort(),
      )
      expect(result.children.totalDocs).toBe(2)
    })

    it('should reject polymorphic join constraints for localized has-many fields', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useLocalizedHasManyAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: localizedTags.equals')
    })

    it('should reject polymorphic join constraints for has-many fields in arrays', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useArrayHasManyAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: items.tags.exists')
    })

    it('should reject unsupported has-many select access operators', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useNotEqualsAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: tags.not_equals')
      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useNotInAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: tags.not_in')
    })

    it('should return no polymorphic join results for an empty in constraint', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useEmptyInAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(0)
      expect(result.children.totalDocs).toBe(0)
    })

    it('should combine multi-value has-many access constraints with sibling fields', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useMultipleInAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
      expect(result.children.totalDocs).toBe(1)
    })

    it('should support has-many fields that are absent from a joined collection', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useMissingHasManyAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(3)
      expect(
        result.children.docs.every(({ relationTo }) => relationTo === accessJoinNotesSlug),
      ).toBe(true)
      expect(result.children.totalDocs).toBe(3)
    })

    it('should support has-many group fields that are absent from a joined collection', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useMissingGroupHasManyAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(3)
      expect(
        result.children.docs.every(({ relationTo }) => relationTo === accessJoinNotesSlug),
      ).toBe(true)
      expect(result.children.totalDocs).toBe(3)
    })

    it('should support has-many tab fields that are absent from a joined collection', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useMissingTabHasManyAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(3)
      expect(
        result.children.docs.every(({ relationTo }) => relationTo === accessJoinNotesSlug),
      ).toBe(true)
      expect(result.children.totalDocs).toBe(3)
    })

    it('should reject access paths that are absent from every joined collection', async () => {
      const { parent } = await createConstrainedJoinDocuments()
      const missingPathContexts = [
        {
          context: { useMissingEverywhereAccessConstraint: true },
          path: 'missingTags.exists',
        },
        {
          context: { useMissingGroupEverywhereAccessConstraint: true },
          path: 'details.missingTags.exists',
        },
        {
          context: { useMissingTabEverywhereAccessConstraint: true },
          path: 'articleMeta.missingTags.exists',
        },
      ]

      const results = await Promise.allSettled(
        missingPathContexts.map(({ context }) =>
          payload.findByID({
            id: parent.id,
            collection: accessJoinParentsSlug,
            context,
            depth: 1,
            overrideAccess: false,
            user,
          }),
        ),
      )
      const errorMessages = results.map((result) =>
        result.status === 'rejected' && result.reason instanceof Error
          ? result.reason.message
          : undefined,
      )

      expect(errorMessages).toEqual(
        missingPathContexts.map(({ path }) => `The following path cannot be queried: ${path}`),
      )
    })

    it('should not match flattened field names from another joined collection', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useFlattenedFieldCollisionAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
      expect(result.children.totalDocs).toBe(1)
    })

    it('should not match nested fields to top-level paths from another joined collection', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useReverseFlattenedFieldCollisionAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(3)
      expect(
        result.children.docs.every(({ relationTo }) => relationTo === accessJoinNotesSlug),
      ).toBe(true)
      expect(result.children.totalDocs).toBe(3)
    })

    it('should reject distinct schema paths that share a flattened field name', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useCombinedFlattenedFieldCollisionAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow(
        /The following path cannot be queried: (details\.status|details_status)\.equals/,
      )
    })

    it('should filter polymorphic joins by document id', async () => {
      const { allowedChild, children, parent } = await createConstrainedJoinDocuments()
      const matchingChildren = children.filter(({ id }) => id === allowedChild.id)

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: {
          allowedChildID: allowedChild.id,
          useIDAccessConstraint: true,
        },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(matchingChildren.length)
      expect(result.children.docs.every(({ value }) => value.id === allowedChild.id)).toBe(true)
      expect(result.children.totalDocs).toBe(matchingChildren.length)
    })

    it('should use exact matching for number like access constraints', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await payload.findByID({
        id: parent.id,
        collection: accessJoinParentsSlug,
        context: { useNumberLikeAccessConstraint: true },
        depth: 1,
        joins: {
          children: {
            count: true,
          },
        },
        overrideAccess: false,
        user,
      })

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
      expect(result.children.totalDocs).toBe(1)
    })

    it('should reject nested relationship paths in polymorphic join constraints', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useNestedRelationshipAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: owner.email.exists')
    })

    it('should reject nested JSON paths in polymorphic join constraints', async () => {
      const { parent } = await createConstrainedJoinDocuments()

      await expect(
        payload.findByID({
          id: parent.id,
          collection: accessJoinParentsSlug,
          context: { useNestedJSONAccessConstraint: true },
          depth: 1,
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: settings.approved.exists')
    })

    it('should preserve substring matching in REST join constraints', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()

      const result = await restClient
        .GET(`/${accessJoinParentsSlug}/${parent.id}`, {
          query: {
            depth: 1,
            joins: {
              children: {
                where: {
                  title: {
                    contains: 'available',
                  },
                },
              },
            },
          },
        })
        .then((response) => response.json())

      expect(result.children.docs).toHaveLength(1)
      expect(result.children.docs[0]?.value.id).toBe(allowedChild.id)
    })

    it('should apply all access constraints through GraphQL', async () => {
      const { allowedChild, parent } = await createConstrainedJoinDocuments()
      await payload.create({
        collection: accessJoinArticlesSlug,
        data: {
          availability: 'unavailable',
          parent,
          tags: ['available'],
          title: 'restricted child',
        },
      })

      const query = `query {
        AccessJoinParents {
          docs {
            articles(count: true) {
              docs {
                id
              }
              totalDocs
            }
          }
        }
      }`
      const result = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((response) => response.json())

      expect(result.data.AccessJoinParents.docs[0].articles.docs).toHaveLength(1)
      expect(result.data.AccessJoinParents.docs[0].articles.docs[0].id.toString()).toBe(
        allowedChild.id.toString(),
      )
      expect(result.data.AccessJoinParents.docs[0].articles.totalDocs).toBe(1)
    })

    it('should reject polymorphic joins through GraphQL', async () => {
      await createConstrainedJoinDocuments()

      const query = `query {
        AccessJoinParents {
          docs {
            children {
              docs
            }
          }
        }
      }`
      const result = await restClient
        .GRAPHQL_POST({ body: JSON.stringify({ query }) })
        .then((response) => response.json())

      expect(result.data.AccessJoinParents.docs[0].children).toBeNull()
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0].message).toBe('Something went wrong.')
    })
  })

  it('should only pass configured join paths to the database adapter', async () => {
    const findSpy = vi.spyOn(payload.db, 'find')

    try {
      const response = await restClient.GET(`/${accessJoinParentsSlug}`, {
        query: {
          depth: 0,
          joins: {
            'join.group.articles': { limit: 1 },
            'join_group.articles': { limit: 2 },
          },
        },
      })

      expect(response.status).toBe(200)

      const findArgs = findSpy.mock.calls.find(
        ([args]) => args.collection === accessJoinParentsSlug,
      )?.[0]

      expect(findArgs?.joins).not.toHaveProperty(['join.group.articles'])
      expect(findArgs?.joins).toHaveProperty(['join_group.articles', 'limit'], 2)
    } finally {
      findSpy.mockRestore()
    }
  })

  it('should support where querying by a top level join field', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    await payload.create({
      collection: 'posts',
      data: { category: category.id, title: 'my-title' },
    })
    const found = await payload.find({
      collection: 'categories',
      where: { 'relatedPosts.title': { equals: 'my-title' } },
    })

    expect(found.docs).toHaveLength(1)
    expect(found.docs[0].id).toBe(category.id)
  })

  it('should support where querying by a join field as ID', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    const post = await payload.create({
      collection: 'posts',
      data: { category: category.id, title: 'my-title' },
    })
    const found_1 = await payload.find({
      collection: 'categories',
      where: { 'relatedPosts.id': { equals: post.id } },
      overrideAccess: true,
    })

    expect(found_1.docs).toHaveLength(1)
    expect(found_1.docs[0].id).toBe(category.id)

    const found_2 = await payload.find({
      collection: 'categories',
      where: { relatedPosts: { equals: post.id } },
      overrideAccess: true,
    })

    expect(found_2.docs).toHaveLength(1)
    expect(found_2.docs[0].id).toBe(category.id)
  })

  it('should support where querying by a join field with hasMany relationship', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    await payload.create({
      collection: 'posts',
      data: { categories: [category.id], title: 'my-title' },
    })

    const found = await payload.find({
      collection: 'categories',
      where: { 'hasManyPosts.title': { equals: 'my-title' } },
    })
    expect(found.docs).toHaveLength(1)
    expect(found.docs[0].id).toBe(category.id)
  })

  it('should support where querying by a join field with relationship nested to a group', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    await payload.create({
      collection: 'posts',
      data: { group: { category: category.id }, title: 'my-category-title' },
    })
    const found = await payload.find({
      collection: 'categories',
      where: { 'group.relatedPosts.title': { equals: 'my-category-title' } },
    })

    expect(found.docs).toHaveLength(1)
    expect(found.docs[0].id).toBe(category.id)
  })

  it('should support where querying by a join field with relationship nested to an array', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    const post = await payload.create({
      collection: 'posts',
      data: { array: [{ category: category.id }], title: 'array-join-where-test' },
    })
    const found = await payload.find({
      collection: 'categories',
      where: { 'arrayPosts.title': { equals: 'array-join-where-test' } },
    })

    expect(found.docs).toHaveLength(1)
    expect(found.docs[0].id).toBe(category.id)

    await payload.delete({ collection: 'posts', id: post.id })
    await payload.delete({ collection: 'categories', id: category.id })
  })

  it('should support where querying by a join field multiple times', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    await payload.create({
      collection: 'posts',
      data: { group: { category: category.id }, isFiltered: true, title: 'my-category-title' },
    })

    const found = await payload.find({
      collection: 'categories',
      where: {
        and: [
          {
            'group.relatedPosts.title': { equals: 'my-category-title' },
          },
          {
            'group.relatedPosts.title': { exists: true },
          },
          {
            'group.relatedPosts.isFiltered': { equals: true },
          },
        ],
      },
    })

    expect(found.docs).toHaveLength(1)
    expect(found.docs[0].id).toBe(category.id)
  })

  it('should support where querying by a join field with hasMany relationship multiple times', async () => {
    const category = await payload.create({ collection: 'categories', data: {} })
    await payload.create({
      collection: 'posts',
      data: { categories: [category.id], title: 'my-title', isFiltered: true },
    })

    const found = await payload.find({
      collection: 'categories',
      where: {
        and: [
          {
            'hasManyPosts.title': { equals: 'my-title' },
          },
          {
            'hasManyPosts.title': { exists: true },
          },
          {
            'hasManyPosts.isFiltered': { equals: true },
          },
        ],
      },
    })
    expect(found.docs).toHaveLength(1)
    expect(found.docs[0].id).toBe(category.id)
  })

  describe('Polymorphic join query validation', () => {
    itDatabase(
      'should reject unknown operators and not delay response',
      { db: (adapter) => adapter === 'postgres' },
      async () => {
        const startTime = Date.now()

        const response = await restClient.GET('/categories', {
          query: {
            limit: 1,
            joins: {
              polymorphicJoin: {
                limit: 1,
                where: { x: { $raw: 'EXISTS(SELECT 1 FROM pg_sleep(3))' } },
              },
            },
          },
        })

        const elapsedSeconds = (Date.now() - startTime) / 1000

        expect(response.status).toBe(400)
        expect(elapsedSeconds).toBeLessThan(1)
      },
    )

    it('should reject unknown operators in polymorphic join where', async () => {
      const response = await restClient.GET('/categories', {
        query: {
          limit: 1,
          joins: {
            polymorphicJoin: {
              limit: 1,
              where: { x: { $raw: 'true' } },
            },
          },
        },
      })

      expect(response.status).toBe(400)
    })

    it('should allow valid operators in polymorphic join where', async () => {
      const response = await restClient.GET('/categories', {
        query: {
          limit: 1,
          joins: {
            polymorphicJoin: {
              limit: 1,
              where: { title: { equals: 'test' } },
            },
          },
        },
      })

      expect(response.status).toBe(200)
    })

    it('should reject hidden fields in polymorphic join where', async () => {
      const response = await restClient.GET('/categories', {
        query: {
          joins: {
            polymorphicJoin: {
              limit: 1,
              where: { hiddenSecret: { equals: 'secret' } },
            },
          },
          limit: 1,
        },
      })

      expect(response.status).toBe(400)
    })

    it('should reject hidden fields in Local API polymorphic join where', async () => {
      await expect(
        payload.find({
          collection: categoriesSlug,
          joins: {
            polymorphicJoin: {
              where: { hiddenSecret: { equals: 'secret' } },
            },
          },
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: hiddenSecret')
    })

    it('should reject access-controlled fields in Local API polymorphic join where', async () => {
      await expect(
        payload.find({
          collection: categoriesSlug,
          joins: {
            polymorphicJoin: {
              where: { restrictedField: { equals: 'restricted' } },
            },
          },
          overrideAccess: false,
          user,
        }),
      ).rejects.toThrow('The following path cannot be queried: restrictedField')
    })

    it('should reject unknown operators regardless of value type', async () => {
      const payloads = [
        { title: { bogus_operator: 'primitive' } },
        { title: { not_a_real_op: { nested: 'object' } } },
        { title: { fake: { deeply: { nested: true } } } },
      ]

      for (const where of payloads) {
        const response = await restClient.GET('/categories', {
          query: {
            limit: 1,
            joins: {
              polymorphicJoin: {
                limit: 1,
                where,
              },
            },
          },
        })

        expect(response.status).toBe(400)
      }
    })

    it('should reject unknown operators when value is an array', async () => {
      // When qs parses [$raw][0]=value, the value becomes an array.
      // Arrays must be rejected the same as other value types.
      const response = await restClient.GET('/categories', {
        query: {
          limit: 1,
          joins: {
            polymorphicJoin: {
              limit: 1,
              where: { x: { $raw: ['true'] } },
            },
          },
        },
      })

      expect(response.status).toBe(400)
    })

    it('should reject disallowed characters in polymorphic join where paths', async () => {
      // Polymorphic joins suppress "field not found" errors so that
      // fields unique to one collection are accepted. But paths with
      // disallowed characters must always be rejected.
      const badPaths = [
        "title'",
        "title'; DROP TABLE posts; --",
        'title"bad',
        'title;bad',
        'title(bad',
        'title)bad',
      ]

      for (const path of badPaths) {
        const response = await restClient.GET('/categories', {
          query: {
            limit: 1,
            joins: {
              polymorphicJoin: {
                limit: 1,
                where: { [path]: { equals: 'test' } },
              },
            },
          },
        })

        expect(response.status).toBe(400)
      }
    })

    it('should reject $raw in non-polymorphic join where clause', async () => {
      // Non-polymorphic joins use the full parseParams pipeline, not
      // buildSQLWhere. The $raw operator must still be rejected.
      const response = await restClient.GET('/categories', {
        query: {
          limit: 1,
          joins: {
            relatedPosts: {
              limit: 1,
              where: { title: { $raw: 'true' } },
            },
          },
        },
      })

      expect(response.status).toBe(400)
    })
  })

  describe('Top-level query validation', () => {
    it('should reject $raw operator on top-level collection queries via REST', async () => {
      // $raw is an internal-only operator and must be rejected
      // at the top-level collection query as well as in joins.
      const response = await restClient.GET(`/${postsSlug}`, {
        query: {
          limit: 1,
          where: { title: { $raw: 'true' } },
        },
      })

      expect(response.status).toBe(400)
    })

    it('should reject $raw operator via Local API', async () => {
      // The Local API goes through the same validateQueryPaths pipeline.
      await expect(
        payload.find({
          collection: postsSlug,
          limit: 1,
          where: { title: { $raw: 'true' } } as any,
        }),
      ).rejects.toBeTruthy()
    })

    it('should reject unknown operators on top-level collection queries', async () => {
      const response = await restClient.GET(`/${postsSlug}`, {
        query: {
          limit: 1,
          where: { title: { bogus_operator: 'test' } },
        },
      })

      expect(response.status).toBe(400)
    })

    it('should reject $raw nested inside AND combinator', async () => {
      // Unrecognized operators inside boolean combinators should
      // also be caught by recursive validation.
      const response = await restClient.GET(`/${postsSlug}`, {
        query: {
          limit: 1,
          where: {
            and: [{ title: { $raw: 'true' } }],
          },
        },
      })

      expect(response.status).toBe(400)
    })

    it('should reject $raw nested inside OR combinator', async () => {
      const response = await restClient.GET(`/${postsSlug}`, {
        query: {
          limit: 1,
          where: {
            or: [{ title: { $raw: 'true' } }],
          },
        },
      })

      expect(response.status).toBe(400)
    })

    it('should reject $raw nested inside AND combinator in join where', async () => {
      const response = await restClient.GET('/categories', {
        query: {
          limit: 1,
          joins: {
            polymorphicJoin: {
              limit: 1,
              where: {
                and: [{ title: { $raw: 'true' } }],
              },
            },
          },
        },
      })

      expect(response.status).toBe(400)
    })
  })
  describe('all operator', () => {
    const createAllFixture = async () => {
      const create = (data: Record<string, unknown>) =>
        payload.create({ collection: categoriesSlug, data })

      const [news, sports] = await Promise.all([
        create({ name: 'all news' }),
        create({ name: 'all sports' }),
      ])

      return { create, news, sports }
    }

    it('should query a join field with all through one joined document', async () => {
      const { create, news, sports } = await createAllFixture()
      const [splitAcrossPosts, heldByOnePost] = await Promise.all([
        create({ name: 'all split' }),
        create({ name: 'all held' }),
      ])

      const posts = await Promise.all(
        [
          { categories: [news.id], category: splitAcrossPosts.id },
          { categories: [sports.id], category: splitAcrossPosts.id },
          { categories: [news.id, sports.id], category: heldByOnePost.id },
        ].map((data) =>
          payload.create({
            collection: postsSlug,
            data: { ...data, title: 'all' },
          }),
        ),
      )

      // One joined post must hold every category, as MongoDB runs `$all` inside the joined
      // collection.
      const { docs } = await payload.find({
        collection: categoriesSlug,
        depth: 0,
        pagination: false,
        where: {
          'relatedPosts.categories': {
            all: [news.id, sports.id],
          },
        },
      })

      expect(docs.map(({ id }) => id)).toEqual([heldByOnePost.id])

      for (const { id } of posts) {
        await payload.delete({ id, collection: postsSlug })
      }

      for (const { id } of [news, sports, splitAcrossPosts, heldByOnePost]) {
        await payload.delete({ id, collection: categoriesSlug })
      }
    })

    it('should query a localized join with an explicit locale with all like with equals', async () => {
      const category = await payload.create({
        collection: categoriesSlug,
        data: { name: 'all localized join' },
      })

      // `hasManyPostsLocalized` joins through the posts' localized `categoriesLocalized`.
      const post = await payload.create({
        collection: postsSlug,
        data: { categoriesLocalized: [category.id], title: 'all localized join' },
        locale: 'es',
      })

      const findIDs = async (operator: 'all' | 'equals') => {
        const { docs } = await payload.find({
          collection: categoriesSlug,
          depth: 0,
          pagination: false,
          where: {
            'hasManyPostsLocalized.es.title':
              operator === 'all'
                ? { all: ['all localized join'] }
                : { equals: 'all localized join' },
          },
        })

        return docs.map(({ id }) => id)
      }

      // MongoDB's `equals` doesn't match through an explicit locale on a join while the SQL
      // adapters' does, so only the agreement between the two operators is checked.
      const allIDs = await findIDs('all')

      expect(allIDs).toEqual(await findIDs('equals'))

      await payload.delete({ id: post.id, collection: postsSlug })
      await payload.delete({ id: category.id, collection: categoriesSlug })
    })
  })
})

async function createPost(overrides?: Partial<Post>, locale?: Config['locale']) {
  return payload.create({
    collection: postsSlug,
    locale,
    data: {
      title: 'test',
      ...overrides,
    },
  })
}
