import type { FlattenedField } from 'payload'

import { describe, expect, it } from 'vitest'

import type { DrizzleAdapter } from '../../types.js'

import { transformForWrite } from './index.js'

describe('transformForWrite', () => {
  it('should preserve input when transforming blocks containing arrays and nested groups', () => {
    const adapter = {
      payload: {
        blocks: {},
        config: { localization: { localeCodes: ['en', 'fr'] } },
      },
      tableNameMap: new Map([
        ['documents_blocks_content', 'documents_blocks_content'],
        ['documents_blocks_content_items', 'documents_blocks_content_items'],
      ]),
      tables: {
        documents_blocks_content: { _uuid: {} },
        documents_blocks_content_items: { _uuid: {} },
      },
    } as unknown as DrizzleAdapter
    const fields = [
      {
        name: 'layout',
        type: 'blocks',
        blocks: [
          {
            slug: 'content',
            flattenedFields: [
              { name: 'id', type: 'text' },
              {
                name: 'items',
                type: 'array',
                flattenedFields: [
                  { name: 'id', type: 'text' },
                  {
                    name: 'settings',
                    type: 'group',
                    flattenedFields: [{ name: 'label', type: 'text' }],
                  },
                  {
                    name: 'translations',
                    type: 'group',
                    localized: true,
                    flattenedFields: [{ name: 'label', type: 'text' }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ] as FlattenedField[]
    const data = {
      layout: [
        {
          id: 'block-id',
          blockType: 'content',
          items: [
            {
              id: 'item-id',
              settings: { label: 'Shared label' },
              translations: { en: { label: 'English' }, fr: { label: 'French' } },
            },
          ],
        },
      ],
    }
    const original = structuredClone(data)

    const transformed = transformForWrite({ adapter, data, fields, tableName: 'documents' })

    const repeated = transformForWrite({ adapter, data, fields, tableName: 'documents' })

    expect(data).toEqual(original)
    expect(repeated).toEqual(transformed)
    expect(transformed.blocks.documents_blocks_content[0].row).toMatchObject({
      _uuid: 'block-id',
    })
    expect(
      transformed.blocks.documents_blocks_content[0].arrays.documents_blocks_content_items[0],
    ).toMatchObject({
      row: { _uuid: 'item-id', settings_label: 'Shared label' },
      locales: { en: { translations_label: 'English' }, fr: { translations_label: 'French' } },
    })
  })

  const localizedAdapter = {
    payload: { config: { localization: { localeCodes: ['de', 'en', 'fr'] } } },
    tableNameMap: new Map([
      ['documents_tags', 'documents_tags'],
      ['documents_metadata_tags', 'documents_metadata_tags'],
    ]),
  } as unknown as DrizzleAdapter
  const tags = { name: 'tags', type: 'select', hasMany: true, options: ['one', 'two'] }
  const categories = {
    name: 'categories',
    type: 'relationship',
    hasMany: true,
    relationTo: 'categories',
  }
  const metadata = {
    name: 'metadata',
    type: 'group',
    flattenedFields: [categories, tags],
    localized: true,
  }

  it('should skip omitted fields and undefined locale values when collecting deletes', () => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: {
        categories: { en: undefined },
        numbers: { en: undefined },
        tags: { en: undefined },
        texts: { en: undefined },
      },
      fields: [
        { ...categories, localized: true },
        { ...tags, localized: true },
        { name: 'numbers', type: 'number', hasMany: true, localized: true },
        { name: 'texts', type: 'text', hasMany: true, localized: true },
        { name: 'layout', type: 'blocks', blocks: [{ slug: 'content', flattenedFields: [] }] },
      ] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.blocksToDelete.size).toBe(0)
    expect(transformed.relationshipsToDelete).toEqual([])
    expect(transformed.selectsToDelete).toEqual({})
    expect(transformed.numbersToDelete).toEqual([])
    expect(transformed.textsToDelete).toEqual([])
  })

  it('should retain the supplied locale scope for localized has-many selects', () => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: { tags: { de: [], en: ['one'] } },
      fields: [{ ...tags, localized: true }] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.selectsToDelete).toEqual({
      documents_tags: [{ locale: 'de' }, { locale: 'en' }],
    })
  })

  it('should retain the parent locale scope for has-many selects in localized groups', () => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: { metadata: { de: { tags: [] }, en: { tags: ['one'] } } },
      fields: [metadata] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.selectsToDelete).toEqual({
      documents_metadata_tags: [{ locale: 'de' }, { locale: 'en' }],
    })
  })

  it.each([false, true])('should clear a null has-many select (localized=%s)', (localized) => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: { tags: localized ? { en: null } : null },
      fields: [{ ...tags, localized }] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.selectsToDelete.documents_tags).toEqual([
      { locale: localized ? 'en' : undefined },
    ])
    expect(transformed.selects.documents_tags).toEqual([])
  })

  it('should record empty localized has-many relationships as locale-scoped deletes', () => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: { categories: { de: [], en: ['english-category'] } },
      fields: [{ ...categories, localized: true }] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.relationshipsToDelete).toEqual([{ locale: 'de', path: 'categories' }])
    expect(transformed.relationships).toEqual([
      { categoriesID: 'english-category', locale: 'en', order: 1, path: 'categories' },
    ])
  })

  it('should retain the parent locale scope when clearing inherited has-many relationships', () => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: { metadata: { de: { categories: [] } } },
      fields: [metadata] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.relationshipsToDelete).toEqual([
      { locale: 'de', path: 'metadata.categories' },
    ])
  })

  it('should retain inherited locale scopes for relationship push and remove operations', () => {
    const transformed = transformForWrite({
      adapter: localizedAdapter,
      data: {
        metadata: {
          de: { categories: { $push: 'german-category' } },
          en: { categories: { $remove: 'english-category' } },
        },
      },
      fields: [metadata] as FlattenedField[],
      tableName: 'documents',
    })

    expect(transformed.relationshipsToAppend).toEqual([
      {
        locale: 'de',
        path: 'metadata.categories',
        relationTo: 'categories',
        value: 'german-category',
      },
    ])
    expect(transformed.relationshipsToDelete).toEqual([
      {
        itemToRemove: 'english-category',
        locale: 'en',
        path: 'metadata.categories',
        relationTo: 'categories',
      },
    ])
  })
})
