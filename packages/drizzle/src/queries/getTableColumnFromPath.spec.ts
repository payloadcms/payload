import type { FlattenedBlock, FlattenedField } from 'payload'

import { getTableName } from 'drizzle-orm'
import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import type { DrizzleAdapter, GenericTable } from '../types.js'
import type { BuildQueryJoinAliases } from './buildQuery.js'

import { operatorMap } from './operatorMap.js'
import { getTableColumnFromPath } from './getTableColumnFromPath.js'

const articlesTable = pgTable('articles', {
  id: serial('id').primaryKey(),
})

const cardBlockTable = pgTable('articles_blocks_card', {
  id: serial('id').primaryKey(),
  _parentID: integer('_parent_id'),
  _path: text('_path'),
  caption: text('caption'),
  heading: text('heading'),
})

const textsTable = pgTable('articles_texts', {
  id: serial('id').primaryKey(),
  parent: integer('parent_id'),
  path: text('path'),
  text: text('text'),
})

const quoteBlockTable = pgTable('articles_blocks_quote', {
  id: serial('id').primaryKey(),
  _parentID: integer('_parent_id'),
  _path: text('_path'),
  body: text('body'),
})

const cardBlock = {
  fields: [
    { name: 'caption', type: 'text' },
    { name: 'heading', type: 'text' },
    { hasMany: true, name: 'tags', type: 'text' },
  ],
  flattenedFields: [
    { name: 'caption', type: 'text' },
    { name: 'heading', type: 'text' },
    { hasMany: true, name: 'tags', type: 'text' },
  ],
  slug: 'card',
} as unknown as FlattenedBlock

const quoteBlock = {
  fields: [{ name: 'body', type: 'text' }],
  flattenedFields: [{ name: 'body', type: 'text' }],
  slug: 'quote',
} as unknown as FlattenedBlock

const layoutField = {
  blocks: [cardBlock, quoteBlock],
  name: 'layout',
  type: 'blocks',
} as unknown as FlattenedField

const createAdapter = (): DrizzleAdapter => {
  const tables: Record<string, GenericTable> = {
    articles: articlesTable,
    articles_blocks_card: cardBlockTable,
    articles_blocks_quote: quoteBlockTable,
    articles_texts: textsTable,
  }

  const tableNameMap = new Map<string, string>([
    ['articles', 'articles'],
    ['articles_blocks_card', 'articles_blocks_card'],
    ['articles_blocks_quote', 'articles_blocks_quote'],
    ['articles_texts', 'articles_texts'],
  ])

  return {
    blocksAsJSON: false,
    idType: 'serial',
    name: 'postgres',
    operatorHandlers: [],
    operators: { ...operatorMap },
    payload: {
      blocks: { card: cardBlock, quote: quoteBlock },
      collections: {
        articles: {
          config: { fields: [layoutField], flattenedFields: [layoutField] },
        },
      },
      config: { localization: false },
    },
    tableNameMap,
    tables,
  } as unknown as DrizzleAdapter
}

const adapter = createAdapter()

const resolvePath = ({
  joins,
  pathSegments,
}: {
  joins: BuildQueryJoinAliases
  pathSegments: string[]
}) =>
  getTableColumnFromPath({
    adapter,
    fields: [layoutField],
    joins,
    parentIsLocalized: false,
    pathSegments,
    selectFields: {},
    tableName: 'articles',
    value: 'needle',
  })

describe('getTableColumnFromPath with blocks', () => {
  it('joins the block table once when two paths resolve through the same block', () => {
    const joins: BuildQueryJoinAliases = []

    // Two conditions in the same `or` both walk into the `card` block.
    resolvePath({ joins, pathSegments: ['layout', 'heading'] })
    resolvePath({ joins, pathSegments: ['layout', 'caption'] })

    expect(joins.map((join) => getTableName(join.table))).toEqual(['articles_blocks_card'])
  })

  it('joins each block table a query reaches', () => {
    const joins: BuildQueryJoinAliases = []

    resolvePath({ joins, pathSegments: ['layout', 'heading'] })
    resolvePath({ joins, pathSegments: ['layout', 'body'] })

    expect(joins.map((join) => getTableName(join.table))).toEqual([
      'articles_blocks_card',
      'articles_blocks_quote',
    ])
  })

  it('keeps a nested join after the block join when the block is already joined', () => {
    const joins: BuildQueryJoinAliases = []

    // `heading` adds the block join on its own. `tags` finds the block already joined and only
    // adds the texts table, which must still land after it.
    resolvePath({ joins, pathSegments: ['layout', 'heading'] })
    resolvePath({ joins, pathSegments: ['layout', 'tags'] })
    resolvePath({ joins, pathSegments: ['layout', 'caption'] })

    expect(joins).toHaveLength(2)
    expect(getTableName(joins[0].table)).toBe('articles_blocks_card')
    expect(getTableName(joins[1].table)).not.toBe('articles_blocks_card')
  })
})
