import type { PipelineStage } from 'mongoose'
import type { Config, FlattenedField, SanitizedConfig } from 'payload'
import { describe, beforeAll, it, expect } from 'vitest'

import { sanitizeConfig } from 'payload'

import { buildSortParam } from './buildSortParam.js'
import { MongooseAdapter } from '../index.js'

let config: SanitizedConfig

describe('builds sort params', () => {
  beforeAll(async () => {
    config = sanitizeConfig({
      localization: {
        defaultLocale: 'en',
        fallback: true,
        locales: ['en', 'es'],
      },
    } as Config)
  })
  it('adds a fallback on non-unique field', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'title',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
        },
      ],
      locale: 'en',
      sort: 'order',
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ order: 'asc', createdAt: 'desc' })
  })

  it('adds a fallback when sort isnt provided', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'title',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
        },
      ],
      locale: 'en',
      sort: undefined,
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ createdAt: 'desc' })
  })

  it('does not add a fallback on non-unique field when disableFallbackSort is true', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'title',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
        },
      ],
      locale: 'en',
      sort: 'order',
      timestamps: true,
      adapter: {
        disableFallbackSort: true,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ order: 'asc' })
  })

  // This test should be true even when disableFallbackSort is false
  it('does not add a fallback on unique field', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'title',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
          required: true,
          unique: true, // Marking this field as unique
        },
      ],
      locale: 'en',
      sort: 'order',
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ order: 'asc' })
  })

  it('does not add a fallback on descending unique field', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'title',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
          required: true,
          unique: true,
        },
      ],
      locale: 'en',
      sort: '-order',
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ order: 'desc' })
  })

  // Optional unique fields get a sparse index, so any number of documents can be missing the value and tie
  it('adds a fallback on optional unique field', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'order',
          type: 'number',
          unique: true,
        },
      ],
      locale: 'en',
      sort: '-order',
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ order: 'desc', createdAt: 'desc' })
  })

  // Localized unique fields are unique per locale with a sparse index, so documents missing a locale tie
  it('adds a fallback on localized unique field', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'order',
          type: 'number',
          localized: true,
          required: true,
          unique: true,
        },
      ],
      locale: 'en',
      sort: '-order',
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ 'order.en': 'desc', createdAt: 'desc' })
  })

  // Version collections are built without unique indexes
  it('adds a fallback on unique field when sorting versions', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'version',
          type: 'group',
          flattenedFields: [
            {
              name: 'order',
              type: 'number',
              required: true,
              unique: true,
            },
          ],
        },
      ],
      locale: 'en',
      sort: '-version.order',
      timestamps: true,
      versions: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ 'version.order': 'desc', createdAt: 'desc' })
  })

  // Draft queries run against the versions collection, where the snapshot fields live under
  // `version.`. Callers that omit the sort (queryDrafts then falls back to the collection
  // defaultSort) pass the unprefixed collection field name, so it is prefixed here.
  it('prefixes an unprefixed sort property with version. when sorting drafts', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'version',
          type: 'group',
          flattenedFields: [
            {
              name: 'date',
              type: 'date',
            },
            {
              name: 'title',
              type: 'text',
            },
          ],
        },
      ],
      locale: 'en',
      sort: '-date',
      timestamps: true,
      versions: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ 'version.date': 'desc', createdAt: 'desc' })
  })

  it('prefixes a localized sort property with version. when sorting drafts', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'version',
          type: 'group',
          flattenedFields: [
            {
              localized: true,
              name: 'title',
              type: 'text',
            },
          ],
        },
      ],
      locale: 'en',
      sort: '-title',
      timestamps: true,
      versions: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ 'version.title.en': 'desc', createdAt: 'desc' })
  })

  it('prefixes a nested sort property with version. when sorting drafts', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'version',
          type: 'group',
          flattenedFields: [
            {
              flattenedFields: [
                {
                  name: 'rank',
                  type: 'number',
                },
              ],
              name: 'meta',
              type: 'group',
            },
          ],
        },
      ],
      locale: 'en',
      sort: '-meta.rank',
      timestamps: true,
      versions: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ 'version.meta.rank': 'desc', createdAt: 'desc' })
  })

  it('adds a fallback on descending non-unique field', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'title',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
        },
      ],
      locale: 'en',
      sort: '-title',
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ title: 'desc', createdAt: 'desc' })
  })

  it('does not add a fallback when any key of a multi-key descending sort is unique', () => {
    const result = buildSortParam({
      config,
      parentIsLocalized: false,
      fields: [
        {
          name: 'status',
          type: 'text',
        },
        {
          name: 'order',
          type: 'number',
          required: true,
          unique: true,
        },
      ],
      locale: 'en',
      sort: ['-status', '-order'],
      timestamps: true,
      adapter: {
        disableFallbackSort: false,
      } as MongooseAdapter,
    })

    expect(result).toStrictEqual({ status: 'desc', order: 'desc' })
  })

  it('joins the related collection when sorting by a related field', () => {
    const sortAggregation: PipelineStage[] = []

    const result = buildSortParam({
      adapter: createAdapterWithAuthors(),
      config,
      fields: postFields,
      locale: 'en',
      sort: 'author.name',
      sortAggregation,
      timestamps: true,
    })

    expect(result).toStrictEqual({ '__author.name': 'asc' })
    expect(sortAggregation).toHaveLength(1)
  })

  it('does not join the related collection when sorting by an unknown related field', () => {
    const sortAggregation: PipelineStage[] = []

    buildSortParam({
      adapter: createAdapterWithAuthors(),
      config,
      fields: postFields,
      locale: 'en',
      sort: 'author.unknownField',
      sortAggregation,
      timestamps: true,
    })

    expect(sortAggregation).toHaveLength(0)
  })

  // Many posts can share an author, so the related slug doesn't make the sort unique even though the post slug is
  it('adds a fallback when sorting by a related field named like a unique root field', () => {
    const result = buildSortParam({
      adapter: createAdapterWithAuthors({ disableFallbackSort: false }),
      config,
      fields: [...postFields, { name: 'slug', type: 'text', required: true, unique: true }],
      locale: 'en',
      sort: '-author.slug',
      sortAggregation: [],
      timestamps: true,
    })

    expect(result).toStrictEqual({ '__author.slug': 'desc', createdAt: 'desc' })
  })

  it('does not add a fallback when sorting by a required unique root field next to a relationship', () => {
    const result = buildSortParam({
      adapter: createAdapterWithAuthors({ disableFallbackSort: false }),
      config,
      fields: [...postFields, { name: 'slug', type: 'text', required: true, unique: true }],
      locale: 'en',
      sort: '-slug',
      sortAggregation: [],
      timestamps: true,
    })

    expect(result).toStrictEqual({ slug: 'desc' })
  })
})

const postFields: FlattenedField[] = [
  {
    name: 'author',
    type: 'relationship',
    relationTo: 'authors',
  },
]

function createAdapterWithAuthors({
  disableFallbackSort = true,
}: { disableFallbackSort?: boolean } = {}): MongooseAdapter {
  return {
    collections: {
      authors: { collection: { name: 'authors' } },
    },
    disableFallbackSort,
    payload: {
      collections: {
        authors: {
          config: {
            flattenedFields: [
              {
                name: 'name',
                type: 'text',
              },
              {
                name: 'slug',
                type: 'text',
              },
            ],
          },
        },
      },
    },
  } as unknown as MongooseAdapter
}
