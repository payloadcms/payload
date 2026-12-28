import type {
  BlocksField,
  RelationshipField,
  SanitizedCollectionConfig,
  SanitizedConfig,
  Where,
} from 'payload'

import { getTableName } from 'drizzle-orm'
import { drizzle as sqliteDrizzle } from 'drizzle-orm/libsql'
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres'
import { integer as pgInteger, PgDialect, pgTable, text as pgText, uuid } from 'drizzle-orm/pg-core'
import { integer, SQLiteSyncDialect, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { APIError, BasePayload, flattenAllFields } from 'payload'
import { describe, expect, it } from 'vitest'

import type { DrizzleAdapter, GenericTable } from '../types.js'

import { createJSONQuery } from '../postgres/createJSONQuery/index.js'
import { convertPathToJSONTraversal } from '../sqlite/createJSONQuery/convertPathToJSONTraversal.js'
import { buildQuery } from './buildQuery.js'
import { operatorMap } from './operatorMap.js'
import { resolveRelationshipPath } from './resolveRelationshipPath.js'

const relationTo = ['authors', 'teams', 'users']
const author: RelationshipField = { name: 'author', type: 'relationship', relationTo }
const contentField = ({ localized }: { localized?: 'blocks' | 'group' }): BlocksField => ({
  name: 'content',
  type: 'blocks',
  blocks: [
    {
      slug: 'quote',
      fields: [
        author,
        { name: 'meta', type: 'group', fields: [{ name: 'title', type: 'text' }] },
        { type: 'tabs', tabs: [{ name: 'details', fields: [{ name: 'title', type: 'text' }] }] },
      ],
    },
    {
      slug: 'article',
      fields: [
        { name: 'author', type: 'group', fields: [{ ...author, name: 'value' }] },
        {
          name: 'meta',
          type: 'group',
          fields: [author, { ...author, name: 'title' }],
          localized: localized === 'group',
        },
        { type: 'tabs', tabs: [{ name: 'details', fields: [{ ...author, name: 'value' }] }] },
      ],
    },
  ],
  localized: localized === 'blocks',
})
const fields = flattenAllFields({
  fields: [
    author,
    { ...author, name: 'relationshipMultiple' },
    { ...author, name: 'localized', localized: true },
    { name: 'image', type: 'upload', relationTo },
    { name: 'items', type: 'array', fields: [author] },
    contentField({}),
    {
      type: 'tabs',
      tabs: [{ name: 'meta', fields: [{ name: 'info', type: 'group', fields: [author] }] }],
    },
  ],
})

const postgres: Record<string, GenericTable> = {
  posts: pgTable('posts', { id: pgInteger('id'), content: pgText('content') }),
  posts_blocks_article: pgTable('posts_blocks_article', {
    id: pgInteger('id'),
    _locale: pgText('_locale'),
    _parentID: pgInteger('_parent_id'),
  }),
  posts_blocks_article_locales: pgTable('posts_blocks_article_locales', {
    _locale: pgText('_locale'),
    _parentID: pgInteger('_parent_id'),
  }),
  posts_blocks_intro: pgTable('posts_blocks_intro', { _parentID: pgInteger('_parent_id') }),
  posts_blocks_quote: pgTable('posts_blocks_quote', {
    _parentID: pgInteger('_parent_id'),
    meta_title: pgText('meta_title'),
  }),
  posts_blocks_section: pgTable('posts_blocks_section', { _parentID: pgInteger('_parent_id') }),
  posts_items: pgTable('posts_items', { _parentID: pgInteger('_parent_id') }),
  posts_rels: pgTable('posts_rels', {
    authorsID: pgInteger('authors_id'),
    locale: pgText('locale'),
    parent: pgInteger('parent_id'),
    path: pgText('path'),
    teamsID: pgText('teams_id'),
    usersID: uuid('users_id'),
  }),
}

const sqlite: Record<string, GenericTable> = {
  posts: sqliteTable('posts', { id: integer('id'), content: text('content') }),
  posts_blocks_article: sqliteTable('posts_blocks_article', {
    id: integer('id'),
    _locale: text('_locale'),
    _parentID: integer('_parent_id'),
  }),
  posts_blocks_article_locales: sqliteTable('posts_blocks_article_locales', {
    _locale: text('_locale'),
    _parentID: integer('_parent_id'),
  }),
  posts_blocks_intro: sqliteTable('posts_blocks_intro', { _parentID: integer('_parent_id') }),
  posts_blocks_quote: sqliteTable('posts_blocks_quote', {
    _parentID: integer('_parent_id'),
    meta_title: text('meta_title'),
  }),
  posts_blocks_section: sqliteTable('posts_blocks_section', { _parentID: integer('_parent_id') }),
  posts_items: sqliteTable('posts_items', { _parentID: integer('_parent_id') }),
  posts_rels: sqliteTable('posts_rels', {
    authorsID: integer('authors_id'),
    locale: text('locale'),
    parent: integer('parent_id'),
    path: text('path'),
    teamsID: text('teams_id'),
    usersID: text('users_id'),
  }),
}

describe.each([
  { name: 'postgres', dialect: new PgDialect(), tables: postgres },
  { name: 'sqlite', dialect: new SQLiteSyncDialect(), tables: sqlite },
])('single polymorphic relationships on $name', ({ name, dialect, tables }) => {
  // The default ID type is UUID, alongside custom numeric and text IDs.
  const payload = new BasePayload()
  payload.config = { localization: { localeCodes: ['en', 'es'] } } as SanitizedConfig
  for (const slug of relationTo) {
    payload.collections[slug] = { config: { slug } as SanitizedCollectionConfig }
  }
  payload.collections.authors.customIDType = 'number'
  payload.collections.teams.customIDType = 'text'

  const adapter = {
    name,
    idType: 'uuid',
    localesSuffix: '_locales',
    operators: operatorMap,
    payload,
    relationshipsSuffix: '_rels',
    tableNameMap: new Map([...relationTo, ...Object.keys(tables)].map((slug) => [slug, slug])),
    tables,
  } as DrizzleAdapter

  const query = ({
    locale,
    parentTable,
    where,
  }: {
    locale?: string
    parentTable?: string
    where: Where
  }) => {
    const result = buildQuery({ adapter, fields, locale, tableName: 'posts', where })
    expect(result.joins).toHaveLength(parentTable ? 2 : 1)
    if (parentTable) {
      expect(getTableName(result.joins[0].table)).toBe(parentTable)
      expect(result.joins[0].fansOut).toBe(true)
    }
    const join = result.joins.at(-1)!
    return {
      alias: getTableName(join.table),
      params: dialect.sqlToQuery(join.condition).params,
      sql: dialect.sqlToQuery(result.where).sql,
    }
  }

  it.each(['in', 'not_in', 'like', 'not_like', 'contains', 'greater_than', 'exists'])(
    'rejects a null operand for %s on a bare relationship',
    (operator) => {
      expect(() =>
        buildQuery({
          adapter,
          fields,
          tableName: 'posts',
          where: { relationshipMultiple: { [operator]: null } },
        }),
      ).toThrow(new APIError('Not supported'))
    },
  )

  describe.each([
    { path: 'author' },
    { path: 'author.value' },
    { path: 'author__value' },
    { path: 'meta.info.author' },
    { path: 'meta.info.author.value' },
    { path: 'meta__info__author__value' },
    { path: 'image' },
    { path: 'image.value' },
    { path: 'localized', locale: 'all' },
    { path: 'items.author', parentTable: 'posts_items', stored: 'items.%.author' },
    { path: 'content.author', parentTable: 'posts_blocks_quote', stored: 'content.%.author' },
    {
      path: 'content.author.value',
      parentTable: 'posts_blocks_article',
      stored: 'content.%.author.value',
    },
    {
      path: 'content.meta.author',
      parentTable: 'posts_blocks_article',
      stored: 'content.%.meta.author',
    },
    {
      path: 'content.meta.author.value',
      parentTable: 'posts_blocks_article',
      stored: 'content.%.meta.author',
    },
    {
      path: 'content.details.value',
      parentTable: 'posts_blocks_article',
      stored: 'content.%.details.value',
    },
  ])('$path', ({ locale, parentTable, path, stored }) => {
    it.each([
      { condition: { equals: null }, present: false },
      { condition: { equals: 'null' }, present: false },
      { condition: { not_equals: null }, present: true },
      { condition: { not_equals: 'null' }, present: true },
      { condition: { exists: false }, present: false },
      { condition: { exists: 'false' }, present: false },
      { condition: { exists: true }, present: true },
      { condition: { exists: 'true' }, present: true },
    ])('checks all targets for %j', ({ condition, present }) => {
      const { alias, params, sql } = query({ locale, parentTable, where: { [path]: condition } })
      const comparison = present ? 'is not null' : 'is null'
      const conditions = relationTo.map((slug) => `"${alias}"."${slug}_id" ${comparison}`)
      expect(sql).toBe(`(${conditions.join(present ? ' or ' : ' and ')})`)
      expect(params).toEqual([stored ?? path.replaceAll('__', '.').replace(/\.value$/, '')])
    })
  })

  it('applies additional operators on the same path and reuses its join', () => {
    const { sql } = query({ where: { 'author.value': { equals: null, exists: true } } })
    expect(sql).toContain('"users_id" is null) and (')
    expect(sql).toContain('"users_id" is not null')
  })

  it('keeps the target ID constraint alongside a presence check', () => {
    const { sql } = query({
      where: { author: { exists: true, equals: { relationTo: 'teams', value: 'editors' } } },
    })
    expect(sql).toContain('"users_id" is not null)')
    expect(sql).toContain('"teams_id" = ')
  })

  it.each([
    { locale: 'en', path: 'localized', params: ['localized', 'en'] },
    { locale: 'all', path: 'localized.es.value', params: ['localized', 'es'] },
    { locale: 'all', path: 'localized', params: ['localized'] },
    { locale: 'all', path: 'localized.value', params: ['localized'] },
  ])('checks populated rows for $path in $locale', ({ locale, params, path }) => {
    const result = query({ locale, where: { [path]: { not_equals: null } } })
    expect(result.params).toEqual(params)
    expect(result.sql).toContain('"users_id" is not null')
  })

  it('keeps the first complete path when only a later block uses a relationship', () => {
    const { sql } = query({ where: { 'content.meta.title': { equals: null } } })
    expect(sql).toBe('"posts_blocks_quote"."meta_title" is null')
  })

  it.each([
    { condition: { not_equals: 'editors' }, predicate: 'not exists' },
    { condition: { all: ['editors'] }, predicate: 'exists' },
  ])('keeps $predicate for block ID comparisons', ({ condition, predicate }) => {
    const { joins, where } = buildQuery({
      adapter: {
        ...adapter,
        drizzle: name === 'postgres' ? pgDrizzle.mock() : sqliteDrizzle.mock(),
      },
      fields,
      tableName: 'posts',
      where: { 'content.meta.author.value': condition },
    })
    expect(joins).toHaveLength(0)
    const { params, sql } = dialect.sqlToQuery(where)
    expect(sql.startsWith(`${predicate} (`)).toBe(true)
    expect(sql).toContain('from "posts_blocks_article"')
    expect(params).toEqual(['content.%.meta.author', 'editors'])
  })

  it.each([
    { localized: 'blocks', path: 'sections.content.en.meta.author' },
    { localized: 'group', path: 'sections.content.meta.en.author' },
  ] as const)('preserves nested block positions and locale for $path', ({ localized, path }) => {
    const content = contentField({ localized })
    const nestedFields = flattenAllFields({
      fields: [
        {
          name: 'sections',
          type: 'blocks',
          blocks: [
            { slug: 'intro', fields: [{ ...content, blocks: [content.blocks[0]] }] },
            { slug: 'section', fields: [content] },
          ],
        },
      ],
    })
    const result = resolveRelationshipPath({
      adapter,
      fields: nestedFields,
      locale: 'all',
      parentIsLocalized: false,
      path,
    })
    expect(result).toEqual({
      arrayPositionIndices: [1, 3],
      field: author,
      isLocalized: true,
      locale: 'en',
      path: 'sections.%.content.%.meta.author',
    })

    const { joins, where } = buildQuery({
      adapter,
      fields: nestedFields,
      locale: 'all',
      tableName: 'posts',
      where: { [path]: { exists: false } },
    })
    expect(getTableName(joins[0].table)).toBe('posts_blocks_section')
    expect(dialect.sqlToQuery(joins[1].condition).sql).toContain(
      '"posts"."id" = "posts_blocks_article"."_parent_id"',
    )
    expect(dialect.sqlToQuery(joins.at(-1)!.condition).params).toEqual([
      'sections.%.content.%.meta.author',
      'en',
    ])
    expect(dialect.sqlToQuery(where).sql).toContain('"users_id" is null')
  })

  it('keeps JSON block queries on their original path', () => {
    const { joins, where } = buildQuery({
      adapter: { ...adapter, blocksAsJSON: true, convertPathToJSONTraversal, createJSONQuery },
      fields,
      tableName: 'posts',
      where: { 'content.author': { exists: false } },
    })
    expect(joins).toHaveLength(0)
    expect(dialect.sqlToQuery(where).sql).toContain('author')
    expect(dialect.sqlToQuery(where).sql).not.toContain('value')
  })
})
