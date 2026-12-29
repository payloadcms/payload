import type { SQL } from 'drizzle-orm'

import { integer, PgDialect, pgTable, serial, text } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { getTableColumnFromPath } from './getTableColumnFromPath.js'

const pages = pgTable('pages', {
  id: serial('id').primaryKey(),
})

const pagesBlocksTextA = pgTable('pages_blocks_text_a', {
  _parentID: integer('_parent_id'),
  id: serial('id').primaryKey(),
})

const pagesBlocksTextB = pgTable('pages_blocks_text_b', {
  _parentID: integer('_parent_id'),
  id: serial('id').primaryKey(),
})

const pagesBlocksDocumentList = pgTable('pages_blocks_document_list', {
  _parentID: integer('_parent_id'),
  id: serial('id').primaryKey(),
})

const pagesRels = pgTable('pages_rels', {
  documentsID: integer('documents_id'),
  id: serial('id').primaryKey(),
  parent: integer('parent'),
  path: text('path'),
})

const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  title: text('title'),
})

const adapter = {
  idType: 'serial',
  name: 'postgres',
  payload: {
    blocks: {},
    collections: {
      documents: {
        config: {
          flattenedFields: [],
          slug: 'documents',
        },
      },
    },
    config: {},
  },
  relationshipsSuffix: '_rels',
  tableNameMap: new Map([
    ['documents', 'documents'],
    ['pages_blocks_document_list', 'pages_blocks_document_list'],
    ['pages_blocks_text_a', 'pages_blocks_text_a'],
    ['pages_blocks_text_b', 'pages_blocks_text_b'],
  ]),
  tables: {
    documents,
    pages,
    pages_blocks_document_list: pagesBlocksDocumentList,
    pages_blocks_text_a: pagesBlocksTextA,
    pages_blocks_text_b: pagesBlocksTextB,
    pages_rels: pagesRels,
  },
}

// Mirrors issue #18272: three blocks, the hasMany relationship lives in the LAST one.
const fields = [
  {
    blocks: [
      { flattenedFields: [{ name: 'text', type: 'text' }], slug: 'textA' },
      { flattenedFields: [{ name: 'text', type: 'text' }], slug: 'textB' },
      {
        flattenedFields: [
          { hasMany: true, name: 'documents', relationTo: 'documents', type: 'relationship' },
        ],
        slug: 'documentList',
      },
    ],
    name: 'layout',
    type: 'blocks',
  },
]

const buildPath = () => {
  const joins: { queryPath?: string }[] = []
  getTableColumnFromPath({
    adapter: adapter as never,
    collectionPath: 'pages',
    fields: fields as never,
    joins: joins as never,
    parentIsLocalized: false,
    pathSegments: ['layout', 'documents'],
    selectFields: {},
    tableName: 'pages',
    value: '1',
  })
  return joins.map((join) => join.queryPath).filter(Boolean) as string[]
}

describe('getTableColumnFromPath blocks constraintPath', () => {
  it('builds a single block path segment when the relationship is not in the first block', () => {
    const queryPaths = buildPath()

    // The relationship branch records joins with `${constraintPath}.${field.name}`;
    // constraintPath itself must hold exactly one `layout.%.` segment.
    expect(queryPaths).toContain('layout.%..documents')
    expect(queryPaths.filter((queryPath) => queryPath.includes('layout.%.layout.%'))).toEqual([])
  })
})

describe('relationship SQL path in blocks', () => {
  const dialect = new PgDialect()

  const likeParameters = (fieldConfigs: unknown, testAdapter: unknown, pathSegments: string[]) => {
    const joins: { condition: SQL; queryPath?: string }[] = []
    getTableColumnFromPath({
      adapter: testAdapter as never,
      collectionPath: 'pages',
      fields: fieldConfigs as never,
      joins: joins as never,
      parentIsLocalized: false,
      pathSegments,
      selectFields: {},
      tableName: 'pages',
      value: '1',
    })
    return joins.flatMap((join) => dialect.sqlToQuery(join.condition).params)
  }

  it.each([0, 1, 2])('uses the correct LIKE path for a relationship in block %i', (index) => {
    const blocks = [...fields[0].blocks]
    const target = blocks.pop()!
    blocks.splice(index, 0, target)
    const params = likeParameters([{ ...fields[0], blocks }], adapter, ['layout', 'documents'])
    expect(params).toContain('layout.%.documents')
    expect(
      params.filter((param) => typeof param === 'string' && param.includes('layout.%')),
    ).toEqual(['layout.%.documents'])
  })

  it('uses the relationship path when querying a field on the related document', () => {
    const withTitle = {
      ...adapter,
      payload: {
        ...adapter.payload,
        collections: {
          documents: {
            config: {
              ...adapter.payload.collections.documents.config,
              flattenedFields: [{ name: 'title', type: 'text' }],
            },
          },
        },
      },
    }
    const params = likeParameters(fields, withTitle, ['layout', 'documents', 'title'])
    expect(params).toContain('layout.%.documents')
  })

  it('preserves the nested array path inside a later block', () => {
    const groupTableName = 'pages_blocks_document_list_groups'
    const groups = pgTable(groupTableName, {
      _parentID: integer('_parent_id'),
      id: serial('id').primaryKey(),
    })
    const nestedAdapter = {
      ...adapter,
      tableNameMap: new Map([...adapter.tableNameMap, [groupTableName, groupTableName]]),
      tables: { ...adapter.tables, [groupTableName]: groups },
    }
    const blocks = fields[0].blocks.map((block) =>
      block.slug === 'documentList'
        ? {
            ...block,
            flattenedFields: [
              { name: 'groups', type: 'array', flattenedFields: block.flattenedFields },
            ],
          }
        : block,
    )
    const params = likeParameters([{ ...fields[0], blocks }], nestedAdapter, [
      'layout',
      'groups',
      'documents',
    ])
    expect(params).toContain('layout.%.groups.%.documents')
    expect(
      params.filter((param) => typeof param === 'string' && param.includes('layout.%')),
    ).toEqual(['layout.%.groups.%.documents'])
  })
})
