import { expect } from 'vitest'

import { test } from '../__helpers/int/vitest.js'
import { customSchemaSlug, postsSlug, relationASlug } from './shared.js'

test.suite('Drizzle relationship joins', { config: './config.ts', db: 'drizzle' }, () => {
  test('should filter the same hasMany field independently through different relationships', async ({
    payload,
  }) => {
    const category = await payload.create({
      collection: 'categories',
      data: { title: 'Music' },
      overrideAccess: true,
    })
    const matching = await payload.create({
      collection: postsSlug,
      data: { categories: [category.id], title: 'Concert' },
      overrideAccess: true,
    })
    const other = await payload.create({
      collection: postsSlug,
      data: { title: 'Exhibition' },
      overrideAccess: true,
    })
    const expected = await payload.create({
      collection: 'virtual-relations',
      data: { post: matching.id, posts: [matching.id] },
      overrideAccess: true,
    })

    await payload.create({
      collection: 'virtual-relations',
      data: { post: matching.id, posts: [other.id] },
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: 'virtual-relations',
      depth: 0,
      overrideAccess: true,
      where: {
        'post.categories': { equals: category.id },
        'posts.categories': { equals: category.id },
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([expected.id])
  })

  test('should join array rows to the correct related document', async ({ payload }) => {
    const first = await payload.create({
      collection: postsSlug,
      data: { arrayWithIDs: [{ text: 'first' }], title: 'First' },
      overrideAccess: true,
    })
    const second = await payload.create({
      collection: postsSlug,
      data: { arrayWithIDs: [{ text: 'second' }], title: 'Second' },
      overrideAccess: true,
    })
    const expected = await payload.create({
      collection: 'virtual-relations',
      data: { post: first.id, posts: [second.id] },
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: 'virtual-relations',
      depth: 0,
      overrideAccess: true,
      where: {
        'post.arrayWithIDs.text': { equals: 'first' },
        'posts.arrayWithIDs.text': { equals: 'second' },
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([expected.id])
  })

  test('should read a localized group from a related array row', async ({ payload }) => {
    const post = await payload.create({
      collection: postsSlug,
      data: { arrayWithIDs: [{ details: { title: 'Concert' } }], title: 'Events' },
      overrideAccess: true,
    })
    const expected = await payload.create({
      collection: 'virtual-relations',
      data: { post: post.id },
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: 'virtual-relations',
      depth: 0,
      overrideAccess: true,
      where: { 'post.arrayWithIDs.details.title': { equals: 'Concert' } },
    })

    expect(docs.map(({ id }) => id)).toEqual([expected.id])
  })

  test('should read localized fields from each related document in the requested locale', async ({
    payload,
  }) => {
    const first = await payload.create({
      collection: postsSlug,
      data: { localized: 'Concert', title: 'First' },
      overrideAccess: true,
    })
    const second = await payload.create({
      collection: postsSlug,
      data: { localized: 'Exhibition', title: 'Second' },
      overrideAccess: true,
    })
    const expected = await payload.create({
      collection: 'virtual-relations',
      data: { post: first.id, posts: [second.id] },
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: 'virtual-relations',
      depth: 0,
      locale: 'en',
      overrideAccess: true,
      where: {
        'post.localized': { equals: 'Concert' },
        'posts.localized': { equals: 'Exhibition' },
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([expected.id])
  })

  test('should keep nested all joins distinct from a root array regardless of filter order', async ({
    payload,
  }) => {
    const options = { depth: 0, joins: false, overrideAccess: true } as const
    const post = await payload.create({
      ...options,
      collection: postsSlug,
      data: { arrayWithIDs: [{ text: 'First' }], title: 'First' },
    })
    const category = await payload.create({
      ...options,
      collection: 'categories',
      data: { hideout: { camera1: { time1Image: post.id } }, title: 'Music' },
    })

    await payload.create({
      ...options,
      collection: postsSlug,
      data: { category: category.id, numbersHasMany: [1, 2], title: 'Second' },
    })

    const root = { 'arrayWithIDs.text': { equals: 'First' } }
    const nested = { 'linkedCategories.arrayWithIDs.numbersHasMany': { all: [1, 2] } }

    for (const where of [
      { ...root, ...nested },
      { ...nested, ...root },
    ]) {
      const { docs } = await payload.find({ ...options, collection: postsSlug, where })

      expect(docs.map(({ id }) => id)).toEqual([post.id])
    }
  })

  test('should filter two columns on the same hasMany target', async ({ payload }) => {
    const category = await payload.create({
      collection: 'categories',
      data: { _status: 'published', title: 'Music' },
      overrideAccess: true,
    })
    const post = await payload.create({
      collection: postsSlug,
      data: { categories: [category.id], title: 'Concert' },
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: postsSlug,
      depth: 0,
      overrideAccess: true,
      where: {
        'categories._status': { equals: 'published' },
        'categories.title': { equals: 'Music' },
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([post.id])
  })

  test('should filter the same field in two explicit locales', async ({ payload }) => {
    const post = await payload.create({
      collection: postsSlug,
      data: { localized: 'Hello', title: 'Greeting' },
      locale: 'en',
      overrideAccess: true,
    })

    await payload.update({
      id: post.id,
      collection: postsSlug,
      data: { localized: 'Hola' },
      locale: 'es',
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: postsSlug,
      locale: 'all',
      overrideAccess: true,
      where: {
        'localized.en': { equals: 'Hello' },
        'localized.es': { equals: 'Hola' },
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([post.id])
  })

  test('should scope hasMany relationship joins to their explicit locales', async ({ payload }) => {
    const english = await payload.create({
      collection: relationASlug,
      data: { title: 'Hello' },
      overrideAccess: true,
    })
    const spanish = await payload.create({
      collection: relationASlug,
      data: { title: 'Hola' },
      overrideAccess: true,
    })
    const parent = await payload.create({
      collection: customSchemaSlug,
      data: { localizedRelationship: [english.id] },
      locale: 'en',
      overrideAccess: true,
    })

    await payload.update({
      id: parent.id,
      collection: customSchemaSlug,
      data: { localizedRelationship: [spanish.id] },
      locale: 'es',
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: customSchemaSlug,
      depth: 0,
      locale: 'all',
      overrideAccess: true,
      where: {
        'localizedRelationship.en.title': { equals: 'Hello' },
        'localizedRelationship.es.title': { equals: 'Hola' },
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([parent.id])
  })

  test('should filter the same block type in separate OR branches', async ({ payload }) => {
    const post = await payload.create({
      collection: postsSlug,
      data: { blocksWithIDs: [{ blockType: 'block-first', text: 'Body' }], title: 'Post' },
      overrideAccess: true,
    })

    const { docs } = await payload.find({
      collection: postsSlug,
      overrideAccess: true,
      where: {
        or: [
          { 'blocksWithIDs.blockType': { equals: 'block-first' }, title: { equals: 'Other' } },
          { 'blocksWithIDs.blockType': { equals: 'block-first' }, title: { equals: 'Post' } },
        ],
      },
    })

    expect(docs.map(({ id }) => id)).toEqual([post.id])
  })
})
