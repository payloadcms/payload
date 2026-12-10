import type { Client } from '@libsql/client'
import type { SQL } from 'drizzle-orm'
import type { Field, FlattenedJoinField, PayloadRequest, Where } from 'payload'

import { createClient } from '@libsql/client'
import { getTableName, like, notLike } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { drizzle as pgDrizzle } from 'drizzle-orm/node-postgres'
import { alias, integer as pgInteger, pgSchema, serial } from 'drizzle-orm/pg-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { branchChangesCollectionSlug, flattenAllFields, resolveBranch } from 'payload'
import toSnakeCase from 'to-snake-case'
import { afterAll, describe, expect, it } from 'vitest'

import type { DrizzleAdapter, GenericTable } from '../types.js'

import { operatorMap } from '../queries/operatorMap.js'
import { createJSONQuery } from '../sqlite/createJSONQuery/index.js'
import { buildPolymorphicJoinQuery } from './buildPolymorphicJoinQuery.js'

const parentsTable = sqliteTable('join_parents', {
  id: integer('id').primaryKey(),
})

const articlesTable = sqliteTable('join_articles', {
  _branch: text('_branch'),
  _branchDocID: integer('_branch_doc_id'),
  id: integer('id').primaryKey(),
  createdAt: text('created_at'),
  details_rank: integer('details_rank'),
  parent: integer('parent_id'),
  score: integer('score'),
  title: text('title'),
})

const articleVersionsTable = sqliteTable('join_article_versions', {
  id: integer('id').primaryKey(),
  latest: integer('latest', { mode: 'boolean' }),
  parent: integer('parent_id'),
  version_parent: integer('version_parent_id'),
  version_title: text('version_title'),
})

const notesTable = sqliteTable('join_notes', {
  _branch: text('_branch'),
  _branchDocID: integer('_branch_doc_id'),
  id: integer('id').primaryKey(),
  parent: integer('parent_id'),
  title: text('title'),
})

const tableWithoutID = sqliteTable('join_without_id', {
  parent: integer('parent_id'),
})

const tableWithoutParent = sqliteTable('join_without_parent', {
  id: integer('id').primaryKey(),
})

const branchChangesTable = sqliteTable('payload_branch_changes', {
  baseVersionID: text('base_version_i_d'),
  baseVersionUpdatedAt: text('base_version_updated_at'),
  branch: text('branch'),
  collectionSlug: text('collection_slug'),
  documentID: text('document_i_d'),
  operation: text('operation'),
})

const client: Client = createClient({ url: 'file::memory:' })
const db = drizzle(client, {
  schema: {
    articlesTable,
    branchChangesTable,
    notesTable,
    parentsTable,
    tableWithoutID,
    tableWithoutParent,
  },
})

type CollectionFixture = {
  fields: Field[]
  table: GenericTable
  versionsTable?: GenericTable
}

const createAdapter = (fixtures: Record<string, CollectionFixture>): DrizzleAdapter => {
  const collections: Record<
    string,
    { config: { fields: Field[]; flattenedFields: ReturnType<typeof flattenAllFields> } }
  > = {}
  const tableNameMap = new Map<string, string>()
  const tables: Record<string, GenericTable> = {
    [getTableName(parentsTable)]: parentsTable,
  }
  const branchChangesTableName = getTableName(branchChangesTable)
  tableNameMap.set(toSnakeCase(branchChangesCollectionSlug), branchChangesTableName)
  tables[branchChangesTableName] = branchChangesTable

  for (const [slug, fixture] of Object.entries(fixtures)) {
    const tableName = getTableName(fixture.table)

    collections[slug] = {
      config: {
        fields: fixture.fields,
        flattenedFields: flattenAllFields({ fields: fixture.fields }),
      },
    }
    tableNameMap.set(toSnakeCase(slug), tableName)
    tables[tableName] = fixture.table

    if (fixture.versionsTable) {
      Object.assign(collections[slug].config, { versions: { drafts: {} } })
      const versionsTableName = getTableName(fixture.versionsTable)

      tableNameMap.set(`_${toSnakeCase(slug)}_v`, versionsTableName)
      tables[versionsTableName] = fixture.versionsTable
    }
  }

  return {
    versionsSuffix: '_v',
    createJSONQuery,
    drizzle: db,
    idType: 'serial',
    name: 'sqlite',
    operatorHandlers: [],
    operators: {
      ...operatorMap,
      contains: like,
      like,
      not_like: notLike,
    },
    payload: { collections, config: { localization: false } },
    tableNameMap,
    tables,
  } as unknown as DrizzleAdapter
}

const adapter = createAdapter({
  articles: {
    fields: [
      { name: 'createdAt', type: 'date' },
      {
        name: 'details',
        type: 'group',
        fields: [{ name: 'rank', type: 'number' }],
      },
      { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
      { name: 'score', type: 'number' },
      { name: 'title', type: 'text' },
    ],
    table: articlesTable,
  },
  notes: {
    fields: [
      { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
      { name: 'title', type: 'text' },
    ],
    table: notesTable,
  },
})

const joinField = {
  collection: ['articles', 'notes'],
  name: 'children',
  on: 'parent',
  type: 'join',
} as unknown as FlattenedJoinField

const buildQuery = ({
  adapter: adapterArg = adapter,
  field = joinField,
  draftsEnabled,
  limit = 0,
  page,
  path = '',
  req,
  shouldCount = false,
  sort,
  where,
}: {
  adapter?: DrizzleAdapter
  field?: FlattenedJoinField
  draftsEnabled?: boolean
  limit?: number
  page?: number
  path?: string
  req?: Partial<PayloadRequest>
  shouldCount?: boolean
  sort?: string | string[]
  where?: Where
} = {}) =>
  buildPolymorphicJoinQuery({
    adapter: adapterArg,
    currentTableName: getTableName(parentsTable),
    field,
    draftsEnabled,
    limit,
    page,
    path,
    req,
    shouldCount,
    sort,
    where,
  })

const renderQuery = (query: ReturnType<typeof buildPolymorphicJoinQuery>) => {
  const selection: Record<string, SQL.Aliased> = { documents: query.documents }

  if (query.count) {
    selection.count = query.count
  }

  return db.select(selection).from(parentsTable).toSQL()
}

afterAll(() => client.close())

describe('buildPolymorphicJoinQuery', () => {
  it('selects latest version membership and original document IDs alongside unversioned targets', () => {
    const draftAdapter = createAdapter({
      articles: {
        fields: [
          { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
          { name: 'title', type: 'text' },
        ],
        table: articlesTable,
        versionsTable: articleVersionsTable,
      },
      notes: {
        fields: [
          { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
          { name: 'title', type: 'text' },
        ],
        table: notesTable,
      },
    })
    const query = renderQuery(
      buildQuery({
        adapter: draftAdapter,
        draftsEnabled: true,
        shouldCount: true,
        sort: 'title',
        where: { title: { equals: 'Draft title' } },
      }),
    )

    expect(query.sql).toContain('from "join_article_versions"')
    expect(query.sql).toContain('"version_parent_id" as "parent"')
    expect(query.sql).toContain('"version_title" as "sortValue"')
    expect(query.sql).toContain('"latest" = ?')
    expect(query.sql).toContain('"version_title" = ?')
    expect(query.sql).toContain('from "join_notes"')
    expect(query.sql).not.toContain('from "join_articles"')
    expect(query.sql).toContain('"parent_id" as "id"')
  })

  it('filters localized draft fields and versioned select values before counting', () => {
    const versionLocalesTable = sqliteTable('join_article_versions_locales', {
      _parentID: integer('_parent_id'),
      _locale: text('_locale'),
      version_localizedTitle: text('version_localized_title'),
    })
    const draftAdapter = createAdapter({
      articles: {
        fields: [
          { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
          { localized: true, name: 'localizedTitle', type: 'text' },
          { hasMany: true, name: 'tags', type: 'select', options: ['reviewed'] },
        ],
        table: articlesTable,
        versionsTable: articleVersionsTable,
      },
    })

    draftAdapter.localesSuffix = '_locales'
    draftAdapter.tables.join_article_versions_locales = versionLocalesTable
    draftAdapter.tableNameMap.set('_articles_v_version_tags', 'join_article_version_tags')

    const query = renderQuery(
      buildQuery({
        adapter: draftAdapter,
        draftsEnabled: true,
        field: { ...joinField, collection: ['articles'] },
        shouldCount: true,
        where: {
          and: [{ localizedTitle: { equals: 'Draft title' } }, { tags: { contains: 'reviewed' } }],
        },
      }),
    )

    expect(query.sql).toContain('left join "join_article_versions_locales"')
    expect(query.sql).toContain('"version_localized_title" = ?')
    expect(query.sql).toContain('from join_article_version_tags')
    expect(query.sql).toContain('parent_id = join_article_versions.id')
    expect(query.sql).toContain('"latest" = ?')
  })

  it('combines every target into one fixed polymorphic document projection', () => {
    const result = buildQuery({ path: 'content.' })
    const query = renderQuery(result)

    expect(result.columnName).toBe('content_children')
    expect(result.count).toBeUndefined()
    expect(query.sql).toContain('union all')
    expect(query.sql).toContain('select "id"')
    expect(query.sql).toContain('from "join_articles" union all')
    expect(query.sql).toContain('from "join_notes"')
    expect(query.sql).toContain('as "parent"')
    expect(query.sql).toContain('as "relationTo"')
    expect(query.sql).toContain("json_object('id',")
    expect(query.sql).toContain("'relationTo',")
    expect(query.params).toContain('articles')
    expect(query.params).toContain('notes')
  })

  it('sorts by createdAt descending by default when one target has timestamps', () => {
    const query = renderQuery(buildQuery())

    expect(query.sql).toContain('"created_at" as "sortValue" from "join_articles"')
    expect(query.sql).toContain('? as "sortValue" from "join_notes"')
    expect(query.sql).toContain('order by "sortValue" desc')
    expect(query.params).toContain(null)
  })

  it('uses id ascending by default when no target has a createdAt field', () => {
    const adapterWithoutTimestamps = createAdapter({
      articles: {
        fields: [{ name: 'parent', relationTo: 'join-parents', type: 'relationship' }],
        table: articlesTable,
      },
      notes: {
        fields: [{ name: 'parent', relationTo: 'join-parents', type: 'relationship' }],
        table: notesTable,
      },
    })
    const query = renderQuery(buildQuery({ adapter: adapterWithoutTimestamps }))

    expect(query.sql).toContain('"id" as "sortValue" from "join_articles"')
    expect(query.sql).toContain('"id" as "sortValue" from "join_notes"')
    expect(query.sql).toContain('order by "sortValue" asc')
  })

  it('supports an explicit ascending nested sort and substitutes null when it is absent', () => {
    const query = renderQuery(buildQuery({ sort: 'details.rank' }))

    expect(query.sql).toContain('"details_rank" as "sortValue" from "join_articles"')
    expect(query.sql).toContain('? as "sortValue" from "join_notes"')
    expect(query.sql).toContain('order by "sortValue" asc')
    expect(query.params).toContain(null)
  })

  it('applies the shared where clause independently to each target branch', () => {
    const query = renderQuery(buildQuery({ where: { title: { equals: 'available' } } }))

    expect(query.sql.match(/"title" = \?/g)).toHaveLength(2)
    expect(query.params.filter((value) => value === 'available')).toHaveLength(2)
  })

  it('resolves relationTo in each target branch and drops branches it excludes', () => {
    const query = renderQuery(
      buildQuery({
        where: {
          AND: [{ title: { equals: 'available' } }, { relationTo: { equals: 'articles' } }],
        },
      }),
    )

    expect(query.sql).toContain('from "join_articles"')
    expect(query.sql).not.toContain('from "join_notes"')
    expect(query.sql).not.toContain('? = ?')
    expect(query.sql.match(/"title" = \?/g)).toHaveLength(1)
    expect(query.params.filter((value) => value === 'available')).toHaveLength(1)
  })

  it('scopes every target to the active branch and returns canonical IDs', () => {
    const branchFields: Field[] = [
      { name: '_branch', type: 'text' },
      { name: '_branchDocID', relationTo: 'articles', type: 'relationship' },
    ]
    const branchAdapter = createAdapter({
      articles: {
        fields: [
          ...branchFields,
          { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
        ],
        table: articlesTable,
      },
      notes: {
        fields: [
          ...branchFields.map((field) =>
            field.name === '_branchDocID' ? ({ ...field, relationTo: 'notes' } as Field) : field,
          ),
          { name: 'parent', relationTo: 'join-parents', type: 'relationship' },
        ],
        table: notesTable,
      },
    })
    const req = {
      branch: 'campaign',
      context: {},
      payload: {
        config: {
          branching: {
            branchableCollections: new Set(['articles', 'notes']),
            enabled: true,
          },
        },
      },
    } as unknown as PayloadRequest

    resolveBranch({ req: req })

    const query = renderQuery(buildQuery({ adapter: branchAdapter, req }))

    expect(query.sql.match(/"_branch" = \?/g)).toHaveLength(4)
    expect(query.sql).not.toContain('_branch_op')
    expect(
      query.sql.match(/COALESCE\((?:"[^"]+"\.)?"_branch_doc_id", (?:"[^"]+"\.)?"id"\) as "id"/g),
    ).toHaveLength(2)
    expect(query.params.filter((value) => value === 'campaign')).toHaveLength(6)
  })

  it('adds a correlated count only when requested', () => {
    const result = buildQuery({ shouldCount: true })
    const query = renderQuery(result)

    expect(result.count).toBeDefined()
    expect(query.sql).toContain('select count(*) from')
    expect(query.sql).toContain('"join_parents"."id" = "children_subquery"."parent"')
  })

  it('uses the parent alias and mapped ID column in a custom-schema count', () => {
    const customSchema = pgSchema('custom')
    const pgParentsTable = customSchema.table('join_parents', {
      id: serial('custom_id').primaryKey(),
    })
    const pgArticlesTable = customSchema.table('join_articles', {
      id: serial('id').primaryKey(),
      parent: pgInteger('parent_id'),
    })
    const parentTableName = getTableName(pgParentsTable)
    const articleTableName = getTableName(pgArticlesTable)
    const fields: Field[] = [{ name: 'parent', relationTo: 'join-parents', type: 'relationship' }]
    const pgDB = pgDrizzle.mock()
    const pgAdapter = {
      drizzle: pgDB,
      name: 'postgres',
      payload: {
        config: { localization: false },
        collections: {
          articles: { config: { fields, flattenedFields: flattenAllFields({ fields }) } },
        },
      },
      tableNameMap: new Map([['articles', articleTableName]]),
      tables: {
        [articleTableName]: pgArticlesTable,
        [parentTableName]: pgParentsTable,
      },
    } as unknown as DrizzleAdapter
    const result = buildPolymorphicJoinQuery({
      adapter: pgAdapter,
      currentTableName: parentTableName,
      field: {
        collection: ['articles'],
        name: 'children',
        on: 'parent',
        type: 'join',
      } as FlattenedJoinField,
      limit: 0,
      path: '',
      shouldCount: true,
    })
    const query = pgDB
      .select({ count: result.count!, documents: result.documents })
      .from(alias(pgParentsTable, parentTableName))
      .toSQL()

    expect(query.sql).toContain('from "custom"."join_parents" "join_parents"')
    expect(query.sql).toContain('"join_parents"."custom_id" = "children_subquery"."parent"')
    expect(query.sql).not.toContain('"custom"."join_parents"."custom_id"')
  })

  it('adds limit and page offset to the document query', () => {
    const query = renderQuery(buildQuery({ limit: 11, page: 3 }))

    expect(query.sql).toContain('LIMIT ? OFFSET ?')
    expect(query.params.slice(-2)).toEqual([11, 22])
  })

  it('does not add limit or offset when limit is zero', () => {
    const query = renderQuery(buildQuery({ limit: 0, page: 3 }))
    const normalizedSQL = query.sql.toLowerCase()

    expect(normalizedSQL).not.toContain(' limit ')
    expect(normalizedSQL).not.toContain(' offset ')
  })

  it('rejects a join field with a non-polymorphic collection', () => {
    const scalarJoinField = {
      ...joinField,
      collection: 'articles',
    } as unknown as FlattenedJoinField

    expect(() => buildQuery({ field: scalarJoinField })).toThrow(
      'A polymorphic join requires a collection array',
    )
  })

  it('rejects a polymorphic join with no target collections', () => {
    const emptyJoinField = { ...joinField, collection: [] } as unknown as FlattenedJoinField

    expect(() => buildQuery({ field: emptyJoinField })).toThrow(
      'A polymorphic join requires at least one collection',
    )
  })

  it('rejects multiple sort fields with a descriptive error', () => {
    expect(() => buildQuery({ sort: ['title', '-createdAt'] })).toThrow(
      'Polymorphic joins do not support multiple sort fields',
    )
  })

  it('throws a descriptive error when a target collection is not configured', () => {
    const missingCollectionField = {
      ...joinField,
      collection: ['articles', 'missing'],
    } as unknown as FlattenedJoinField

    expect(() => buildQuery({ field: missingCollectionField })).toThrow(
      'Unknown polymorphic join collection "missing"',
    )
  })

  it('throws a descriptive error when a configured collection has no database table', () => {
    const adapterWithoutTable = createAdapter({
      articles: {
        fields: [{ name: 'parent', relationTo: 'join-parents', type: 'relationship' }],
        table: articlesTable,
      },
    })

    adapterWithoutTable.tables = {}

    const singleCollectionField = {
      ...joinField,
      collection: ['articles'],
    } as unknown as FlattenedJoinField

    expect(() =>
      buildQuery({ adapter: adapterWithoutTable, field: singleCollectionField }),
    ).toThrow('Polymorphic join collection "articles" has no database table')
  })

  it('rejects a hasMany relationship with a relationTo array explicitly', () => {
    const adapterWithPolymorphicRelationship = createAdapter({
      articles: {
        fields: [
          {
            name: 'parent',
            type: 'relationship',
            hasMany: true,
            relationTo: ['join-parents', 'other'],
          },
        ],
        table: tableWithoutParent,
      },
    })
    const singleCollectionField = {
      ...joinField,
      collection: ['articles'],
    } as unknown as FlattenedJoinField

    expect(() =>
      buildQuery({ adapter: adapterWithPolymorphicRelationship, field: singleCollectionField }),
    ).toThrow(
      'Polymorphic join collection "articles" does not support relationTo arrays at "parent"',
    )
  })

  it.each([
    [
      'id',
      createAdapter({
        articles: {
          fields: [{ name: 'parent', relationTo: 'join-parents', type: 'relationship' }],
          table: tableWithoutID,
        },
      }),
    ],
    [
      'parent',
      createAdapter({
        articles: {
          fields: [{ name: 'parent', relationTo: 'join-parents', type: 'relationship' }],
          table: tableWithoutParent,
        },
      }),
    ],
  ] as const)('rejects a target whose table has no %s column', (column, adapterArg) => {
    const singleCollectionField = {
      ...joinField,
      collection: ['articles'],
    } as unknown as FlattenedJoinField

    expect(() => buildQuery({ adapter: adapterArg, field: singleCollectionField })).toThrow(
      `Polymorphic join collection "articles" has no "${column}" column`,
    )
  })
})
