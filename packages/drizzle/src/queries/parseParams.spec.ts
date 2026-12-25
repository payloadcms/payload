import type { RelationshipField, SanitizedCollectionConfig, SanitizedConfig, Where } from 'payload'

import { getTableName } from 'drizzle-orm'
import { integer as pgInteger, PgDialect, pgTable, text as pgText, uuid } from 'drizzle-orm/pg-core'
import { integer, SQLiteSyncDialect, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { BasePayload, flattenAllFields } from 'payload'
import { describe, expect, it } from 'vitest'

import type { DrizzleAdapter, GenericTable } from '../types.js'

import { createJSONQuery } from '../postgres/createJSONQuery/index.js'
import { convertPathToJSONTraversal } from '../sqlite/createJSONQuery/convertPathToJSONTraversal.js'
import { buildQuery } from './buildQuery.js'
import { operatorMap } from './operatorMap.js'

const relationTo = ['authors', 'teams', 'users']
const author: RelationshipField = { name: 'author', type: 'relationship', relationTo }
const fields = flattenAllFields({
  fields: [
    author,
    { ...author, name: 'localized', localized: true },
    { name: 'image', type: 'upload', relationTo },
    { name: 'items', type: 'array', fields: [author] },
    { name: 'content', type: 'blocks', blocks: [{ slug: 'quote', fields: [author] }] },
    {
      type: 'tabs',
      tabs: [{ name: 'meta', fields: [{ name: 'info', type: 'group', fields: [author] }] }],
    },
  ],
})

const postgres: Record<string, GenericTable> = {
  posts: pgTable('posts', { id: pgInteger('id'), content: pgText('content') }),
  posts_blocks_quote: pgTable('posts_blocks_quote', { _parentID: pgInteger('_parent_id') }),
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
  posts_blocks_quote: sqliteTable('posts_blocks_quote', { _parentID: integer('_parent_id') }),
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
    operators: operatorMap,
    payload,
    relationshipsSuffix: '_rels',
    tableNameMap: new Map([...relationTo, ...Object.keys(tables)].map((slug) => [slug, slug])),
    tables,
  } as DrizzleAdapter

  const query = ({ locale, where }: { locale?: string; where: Where }) => {
    const result = buildQuery({ adapter, fields, locale, tableName: 'posts', where })
    expect(result.joins).toHaveLength(1)
    const [join] = result.joins
    return {
      alias: getTableName(join.table),
      params: dialect.sqlToQuery(join.condition).params,
      sql: dialect.sqlToQuery(result.where).sql,
    }
  }

  describe.each([
    'author',
    'author.value',
    'author__value',
    'meta.info.author',
    'meta.info.author.value',
    'meta__info__author__value',
    'image',
    'image.value',
  ])('%s', (path) => {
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
      const { alias, params, sql } = query({ where: { [path]: condition } })
      const comparison = present ? 'is not null' : 'is null'
      const conditions = relationTo.map((slug) => `"${alias}"."${slug}_id" ${comparison}`)
      expect(sql).toBe(`(${conditions.join(present ? ' or ' : ' and ')})`)
      expect(params).toEqual([path.replaceAll('__', '.').replace(/\.value$/, '')])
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

  it.each(['items', 'content'])('keeps the row join for %s', (parent) => {
    const { joins, where } = buildQuery({
      adapter,
      fields,
      tableName: 'posts',
      where: { [`${parent}.author`]: { not_equals: 'null' } },
    })
    expect(joins).toHaveLength(2)
    expect(joins[0].fansOut).toBe(true)
    expect(dialect.sqlToQuery(joins[1].condition).params).toEqual([`${parent}.%.author`])
    expect(dialect.sqlToQuery(where).sql).toContain('"users_id" is not null')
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
