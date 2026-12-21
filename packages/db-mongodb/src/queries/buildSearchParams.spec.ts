import type { FlattenedField, Payload } from 'payload'

import { describe, expect, it } from 'vitest'

import { buildSearchParam } from './buildSearchParams.js'

const fields = [{ name: 'title', type: 'text' }] as FlattenedField[]

const payload = {
  config: {},
  collections: {},
  globals: {},
} as Payload

describe('buildSearchParam', () => {
  for (const operator of ['contains', 'like', 'not_like'] as const) {
    it(`rejects object values for ${operator}`, async () => {
      await expect(
        buildSearchParam({
          fields,
          incomingPath: 'title',
          operator,
          parentIsLocalized: false,
          payload,
          val: { pattern: 'title' },
        }),
      ).rejects.toThrow(`Invalid value for "${operator}"`)
    })
  }

  it('rejects arrays containing object values', async () => {
    await expect(
      buildSearchParam({
        fields,
        incomingPath: 'title',
        operator: 'like',
        parentIsLocalized: false,
        payload,
        val: [{ pattern: 'title' }],
      }),
    ).rejects.toThrow('Invalid value for "like"')
  })

  it('keeps custom text and number IDs when a join exists query follows the relationship', async () => {
    const objectID = { _bsontype: 'ObjectId', toHexString: () => 'aa'.repeat(12) }
    const found = await queryJoinParents({
      customIDType: 'text',
      parents: ['p1', ['p1', 'p2'], objectID],
    })

    expect(found).toEqual(['p1', 'p1', 'p2', objectID])

    const numbers = await queryJoinParents({
      customIDType: 'number',
      parents: [7, Number.NaN, '7'],
    })

    expect(numbers).toEqual([7])

    const longID = { _bsontype: 'Long', toString: () => '18014398509481984' }
    const leanNumbers = await queryJoinParents({
      customIDType: 'number',
      parents: [7, 8n, longID, Number.NaN, '7'],
      useBigIntForNumberIDs: true,
    })

    expect(leanNumbers).toEqual([7, 8n, longID])
  })

  it('uses the locale from a localized join path instead of the request locale', async () => {
    const chapterSelects: unknown[] = []
    const chapterQueries: unknown[] = []
    const localization = {
      defaultLocale: 'en',
      localeCodes: ['en', 'fr'],
    }
    const localizedJoinPayload = () =>
      payloadWithModels(
        {
          authors: {
            fields: [{ name: 'name', type: 'text' }] as FlattenedField[],
            model: {
              buildQuery: async ({ where }: { where: unknown }) => where,
              find: () => ({
                lean: () => ({
                  select: async () => [{ _id: 'author-1' }],
                }),
              }),
            },
          },
          books: { customIDType: 'text', fields: [] },
          chapters: {
            fields: [
              { name: 'author', type: 'relationship', relationTo: 'authors' },
              { name: 'book', type: 'relationship', relationTo: 'books', localized: true },
              { name: 'title', type: 'text' },
            ] as FlattenedField[],
            model: {
              buildQuery: async ({ where }: { where: unknown }) => where,
              distinct: async (path: string, query: unknown) => {
                chapterQueries.push({ path, query })
                return ['book-1']
              },
              find: () => ({
                lean: () => ({
                  select: async (select: unknown) => {
                    chapterSelects.push(select)
                    return [{ _id: 'chapter-1', book: { fr: 'book-fr' } }]
                  },
                }),
              }),
            },
          },
        },
        { localization },
      )

    const singleHop = await buildSearchParam({
      collectionSlug: 'books',
      fields: [
        {
          name: 'chapters',
          type: 'join',
          collection: 'chapters',
          on: 'book',
          localized: true,
        },
      ] as FlattenedField[],
      incomingPath: 'chapters.fr.title',
      locale: 'en',
      operator: 'exists',
      parentIsLocalized: false,
      payload: localizedJoinPayload(),
      val: true,
    })

    expect(chapterSelects).toEqual([{ _id: true, 'book.fr': true }])
    expect(singleHop).toMatchObject({ path: '_id', value: { $in: ['book-fr'] } })

    const multiHop = await buildSearchParam({
      collectionSlug: 'books',
      fields: [
        {
          name: 'chapters',
          type: 'join',
          collection: 'chapters',
          on: 'book',
          localized: true,
        },
      ] as FlattenedField[],
      incomingPath: 'chapters.fr.author.name',
      locale: 'en',
      operator: 'exists',
      parentIsLocalized: false,
      payload: localizedJoinPayload(),
      val: true,
    })

    expect(chapterQueries).toEqual([{ path: 'book.fr', query: { author: { $in: ['author-1'] } } }])
    expect(multiHop).toMatchObject({ path: '_id', value: { $in: ['book-1'] } })
  })

  it('does not treat a join named after a locale as an explicit locale', async () => {
    const chapterSelects: unknown[] = []
    const chapterQueries: unknown[] = []
    const localization = {
      defaultLocale: 'en',
      localeCodes: ['en', 'fr'],
    }
    const payload = payloadWithModels(
      {
        authors: {
          fields: [{ name: 'name', type: 'text' }] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: () => ({
              lean: () => ({
                select: async () => [{ _id: 'author-1' }],
              }),
            }),
          },
        },
        books: { customIDType: 'text', fields: [] },
        chapters: {
          fields: [
            { name: 'author', type: 'relationship', relationTo: 'authors' },
            { name: 'title', type: 'text' },
            {
              name: 'metadata',
              type: 'group',
              localized: true,
              flattenedFields: [{ name: 'book', type: 'relationship', relationTo: 'books' }],
            },
          ] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            distinct: async (path: string, query: unknown) => {
              chapterQueries.push({ path, query })
              return ['book-1']
            },
            find: () => ({
              lean: () => ({
                select: async (select: unknown) => {
                  chapterSelects.push(select)
                  return [{ _id: 'chapter-1', metadata: { en: { book: 'book-en' } } }]
                },
              }),
            }),
          },
        },
      },
      { localization },
    )

    const singleHop = await buildSearchParam({
      collectionSlug: 'books',
      fields: [
        { name: 'fr', type: 'join', collection: 'chapters', on: 'metadata.book' },
      ] as FlattenedField[],
      incomingPath: 'fr.title',
      locale: 'en',
      operator: 'exists',
      parentIsLocalized: false,
      payload,
      val: true,
    })

    expect(chapterSelects).toEqual([{ _id: true, 'metadata.en.book': true }])
    expect(singleHop).toMatchObject({ path: '_id', value: { $in: ['book-en'] } })

    const multiHop = await buildSearchParam({
      collectionSlug: 'books',
      fields: [
        { name: 'fr', type: 'join', collection: 'chapters', on: 'metadata.book' },
      ] as FlattenedField[],
      incomingPath: 'fr.author.name',
      locale: 'en',
      operator: 'exists',
      parentIsLocalized: false,
      payload,
      val: true,
    })

    expect(chapterQueries).toEqual([
      { path: 'metadata.en.book', query: { author: { $in: ['author-1'] } } },
    ])
    expect(multiHop).toMatchObject({ path: '_id', value: { $in: ['book-1'] } })
  })

  it('resolves a reversed multi-hop join query from the field that owns each edge', async () => {
    const chapterQueries: unknown[] = []
    const result = await buildSearchParam({
      collectionSlug: 'books',
      fields: [
        { name: 'chapters', type: 'join', collection: 'chapters', on: 'book' },
      ] as FlattenedField[],
      incomingPath: 'chapters.author.name',
      operator: 'exists',
      parentIsLocalized: false,
      payload: payloadWithModels({
        authors: {
          fields: [{ name: 'name', type: 'text' }] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: () => ({
              lean: () => ({
                select: async () => [{ _id: 'author-1' }],
              }),
            }),
          },
        },
        books: { fields: [] },
        chapters: {
          fields: [
            { name: 'author', type: 'relationship', relationTo: 'authors' },
            { name: 'book', type: 'relationship', relationTo: 'books' },
            { name: 'title', type: 'text' },
          ] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            distinct: async (path: string, query: unknown) => {
              chapterQueries.push({ path, query })
              return ['book-1']
            },
            find: () => [],
          },
        },
      }),
      val: true,
    })

    expect(chapterQueries).toEqual([{ path: 'book', query: { author: { $in: ['author-1'] } } }])
    expect(result).toMatchObject({ path: '_id', value: { $in: ['book-1'] } })
  })

  it('resolves an intermediate join through its backing relationship', async () => {
    const authorQueries: unknown[] = []
    const result = await buildSearchParam({
      collectionSlug: 'articles',
      fields: [{ name: 'author', type: 'relationship', relationTo: 'authors' }] as FlattenedField[],
      incomingPath: 'author.chapters.title',
      operator: 'exists',
      parentIsLocalized: false,
      payload: payloadWithModels({
        articles: { fields: [] },
        authors: {
          customIDType: 'text',
          fields: [
            { name: 'chapters', type: 'join', collection: 'chapters', on: 'author' },
          ] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: (query: unknown) => {
              authorQueries.push(query)
              return [{ _id: 'author-1' }]
            },
          },
        },
        chapters: {
          fields: [
            { name: 'author', type: 'relationship', relationTo: 'authors' },
            { name: 'title', type: 'text' },
          ] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: () => ({
              lean: () => ({
                select: async () => [{ _id: 'chapter-1', author: 'author-1' }],
              }),
            }),
          },
        },
      }),
      val: true,
    })

    expect(authorQueries).toEqual([{ _id: { $in: ['author-1'] } }])
    expect(result).toMatchObject({ value: { $in: ['author-1'] } })
  })

  it('matches nested exists through an array relationship with $in', async () => {
    const authorQueries: unknown[] = []
    const result = await buildSearchParam({
      collectionSlug: 'articles',
      fields: [{ name: 'author', type: 'relationship', relationTo: 'authors' }] as FlattenedField[],
      incomingPath: 'author.tags.title',
      operator: 'exists',
      parentIsLocalized: false,
      payload: payloadWithModels({
        authors: {
          fields: [
            { name: 'tags', type: 'relationship', relationTo: 'tags', hasMany: true },
          ] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: (query: unknown) => {
              authorQueries.push(query)
              return [{ _id: 'author-1' }]
            },
          },
        },
        tags: {
          fields: [{ name: 'title', type: 'text' }] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: () => ({
              lean: () => ({
                select: async () => [{ _id: 'tag-1' }, { _id: 'tag-2' }],
              }),
            }),
          },
        },
      }),
      val: true,
    })

    expect(authorQueries).toEqual([{ tags: { $in: ['tag-1', 'tag-2'] } }])
    expect(result).toMatchObject({ value: { $in: ['author-1'] } })
  })
})

const queryJoinParents = async ({
  customIDType,
  parents,
  useBigIntForNumberIDs = false,
}: {
  customIDType: 'number' | 'text'
  parents: unknown[]
  useBigIntForNumberIDs?: boolean
}) => {
  const result = await buildSearchParam({
    collectionSlug: 'books',
    fields: [
      { name: 'chapters', type: 'join', collection: 'chapters', on: 'book' },
    ] as FlattenedField[],
    incomingPath: 'chapters.title',
    operator: 'exists',
    parentIsLocalized: false,
    payload: payloadWithModels(
      {
        books: { customIDType, fields: [] },
        chapters: {
          fields: [
            { name: 'title', type: 'text' },
            { name: 'book', type: 'relationship', relationTo: 'books' },
          ] as FlattenedField[],
          model: {
            buildQuery: async ({ where }: { where: unknown }) => where,
            find: () => ({
              lean: () => ({
                select: async () => parents.map((book) => ({ _id: 'chapter', book })),
              }),
            }),
          },
        },
      },
      { useBigIntForNumberIDs },
    ),
    val: true,
  })

  return (result?.value as { $in?: unknown[] } | undefined)?.$in
}

const payloadWithModels = (
  collections: Record<
    string,
    {
      customIDType?: 'number' | 'text'
      fields: FlattenedField[]
      model?: {
        buildQuery: (args: { where: unknown }) => Promise<unknown>
        distinct?: (path: string, query: unknown) => Promise<unknown[]>
        find: (...args: unknown[]) => unknown
      }
    }
  >,
  {
    localization,
    useBigIntForNumberIDs = false,
  }: {
    localization?: { defaultLocale: string; localeCodes: string[] }
    useBigIntForNumberIDs?: boolean
  } = {},
): Payload => {
  const payload = {
    blocks: {},
    collections: {},
    config: localization ? { localization } : {},
    db: {
      collections: {},
      payload: undefined as unknown as Payload,
      useBigIntForNumberIDs,
    },
  } as Payload

  payload.db.payload = payload

  for (const [slug, collection] of Object.entries(collections)) {
    payload.collections[slug] = {
      config: {
        slug,
        flattenedFields: collection.fields,
      },
      customIDType: collection.customIDType,
    } as Payload['collections'][string]

    if (collection.model) {
      ;(payload.db.collections as Record<string, unknown>)[slug] = collection.model
    }
  }

  return payload
}
