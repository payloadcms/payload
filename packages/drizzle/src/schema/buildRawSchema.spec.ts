import type { Block, CollectionConfig, Config, SanitizedConfig } from 'payload'
import { sanitizeConfig } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { setColumnID } from '../postgres/schema/setColumnID.js'
import type { DrizzleAdapter } from '../types.js'
import { checkTruncatedIdentifiers } from '../utilities/checkTruncatedIdentifiers.js'
import { hasCompanionRelation } from '../utilities/hasCompanionRelation.js'
import { warnRenamedSubTables } from '../utilities/warnRenamedSubTables.js'
import { warnSharedTableNames } from '../utilities/warnSharedTableNames.js'
import { buildRawSchema } from './buildRawSchema.js'

const headlineBlock: Block = {
  slug: 'headline',
  fields: [
    {
      name: 'title',
      type: 'text',
    },
  ],
}

const createContainerBlock = (slug: string): Block => ({
  slug,
  fields: [
    {
      name: 'content',
      type: 'blocks',
      blocks: ['headline'],
    },
  ],
})

const createAdapter = (
  config: SanitizedConfig,
  warn: (...args: any[]) => void = () => {},
  name: 'postgres' | 'sqlite' = 'postgres',
): DrizzleAdapter =>
  ({
    name,
    blocksAsJSON: false,
    fieldConstraints: {},
    idType: 'serial',
    localesSuffix: '_locales',
    payload: {
      blocks: Object.fromEntries(config.blocks.map((block) => [block.slug, block])),
      collections: Object.fromEntries(
        config.collections.map((collection) => [
          collection.slug,
          {
            config: collection,
            customIDType: undefined,
          },
        ]),
      ),
      config,
      logger: { warn },
    },
    rawRelations: {},
    rawTables: {},
    relationshipsSuffix: '_rels',
    tableNameMap: new Map(),
    versionsSuffix: '_versions',
  }) as unknown as DrizzleAdapter

describe('buildRawSchema', () => {
  it('should separate logical nested row IDs from primary keys only for branchable entities', () => {
    const nestedFields: NonNullable<Config['collections']>[number]['fields'] = [
      {
        name: 'items',
        type: 'array',
        fields: [{ name: 'label', type: 'text' }],
      },
      {
        name: 'layout',
        type: 'blocks',
        blocks: [{ slug: 'headline', fields: [{ name: 'title', type: 'text' }] }],
      },
    ]
    const config = sanitizeConfig({
      branching: true,
      collections: [
        { slug: 'pages', fields: nestedFields },
        { slug: 'excluded', branching: false, fields: nestedFields },
      ],
      globals: [{ slug: 'header', fields: nestedFields }],
      secret: 'test-secret',
    } as Config)
    const adapter = createAdapter(config)

    buildRawSchema({ adapter, setColumnID })

    for (const tableName of [
      'pages_items',
      'pages_blocks_headline',
      'header_items',
      'header_blocks_headline',
    ]) {
      expect(adapter.rawTables[tableName].columns.id).toMatchObject({
        type: 'serial',
        primaryKey: true,
      })
      expect(adapter.rawTables[tableName].columns._uuid).toMatchObject({ type: 'varchar' })
    }

    for (const tableName of ['excluded_items', 'excluded_blocks_headline']) {
      expect(adapter.rawTables[tableName].columns.id).toMatchObject({
        type: 'varchar',
        primaryKey: true,
      })
      expect(adapter.rawTables[tableName].columns._uuid).toBeUndefined()
    }
  })

  it('should build branch-scoped localized unique indexes in the locales table', () => {
    const config = sanitizeConfig({
      branching: true,
      collections: [
        {
          slug: 'articles',
          fields: [
            {
              name: 'slug',
              type: 'text',
              localized: true,
              unique: true,
            },
          ],
          versions: { drafts: true },
        },
      ],
      localization: {
        defaultLocale: 'en',
        locales: ['en', 'de'],
      },
    } as Config)
    const adapter = createAdapter(config)

    expect(() => buildRawSchema({ adapter, setColumnID })).not.toThrow()

    const localesTable = adapter.rawTables.articles_locales

    expect(localesTable.columns._branch).toMatchObject({
      default: 'main',
      name: '_branch',
      notNull: true,
      type: 'varchar',
    })
    expect(Object.values(localesTable.indexes ?? {})).toContainEqual(
      expect.objectContaining({
        on: ['slug', '_branch', '_locale'],
        unique: true,
      }),
    )

    const slugIndex = Object.values(localesTable.indexes ?? {}).find(
      (index) => index.on.includes('slug') && index.unique,
    )!

    expect(adapter.fieldConstraints.articles_locales[slugIndex.name]).toBe('slug')

    const versionLocalesTable = adapter.rawTables._articles_versions_locales

    expect(versionLocalesTable.columns._branch).toMatchObject({
      default: 'main',
      name: '_branch',
      notNull: true,
      type: 'varchar',
    })
    expect(Object.values(versionLocalesTable.indexes ?? {})).toContainEqual(
      expect.objectContaining({
        on: ['version_slug', '_branch', '_locale'],
        unique: false,
      }),
    )
  })

  it('should map branch-scoped unique constraints to their configured field paths', () => {
    const config = sanitizeConfig({
      branching: true,
      collections: [
        {
          slug: 'articles',
          fields: [
            { name: 'code', type: 'text', unique: true },
            {
              name: 'details',
              type: 'group',
              fields: [{ name: 'reference', type: 'text', unique: true }],
            },
          ],
        },
      ],
    } as Config)
    const adapter = createAdapter(config)

    buildRawSchema({ adapter, setColumnID })

    const indexes = Object.values(adapter.rawTables.articles.indexes ?? {})
    const codeIndex = indexes.find((index) => index.on.includes('code') && index.unique)!
    const referenceIndex = indexes.find(
      (index) => index.on.includes('details_reference') && index.unique,
    )!

    expect(adapter.fieldConstraints.articles[codeIndex.name]).toBe('code')
    expect(adapter.fieldConstraints.articles[referenceIndex.name]).toBe('details.reference')
  })

  it('should create suffixed block tables for different schemas with the same slug', async () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'pages',
          fields: [
            {
              name: 'primaryContent',
              type: 'blocks',
              localized: true,
              blocks: [
                {
                  slug: 'content',
                  fields: [
                    {
                      name: 'title',
                      type: 'text',
                    },
                  ],
                },
              ],
            },
            {
              name: 'secondaryContent',
              type: 'blocks',
              localized: true,
              blocks: [
                {
                  slug: 'content',
                  fields: [
                    {
                      name: 'description',
                      type: 'textarea',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      localization: {
        defaultLocale: 'en',
        locales: ['en', 'de'],
      },
    } as Config)

    const adapter = createAdapter(config)

    buildRawSchema({
      adapter,
      setColumnID,
    })

    expect(adapter.rawTables.pages_blocks_content.columns.title).toBeDefined()
    expect(adapter.rawTables.pages_blocks_content.columns._locale).toBeDefined()
    expect(adapter.rawTables.pages_blocks_content_2.columns.description).toBeDefined()
    expect(adapter.rawTables.pages_blocks_content_2.columns._locale).toBeDefined()
  })

  it('should not create duplicate suffixed block tables for identical reused blocks under localized ancestors', async () => {
    const layoutBlocks = [createContainerBlock('container'), createContainerBlock('container50')]

    const config = sanitizeConfig({
      blocks: [headlineBlock],
      collections: [
        {
          slug: 'pages',
          fields: [
            {
              name: 'layout',
              type: 'blocks',
              localized: true,
              blocks: layoutBlocks,
            },
          ],
        },
        {
          slug: 'posts',
          fields: [
            {
              name: 'layout',
              type: 'blocks',
              localized: true,
              blocks: layoutBlocks,
            },
          ],
        },
      ],
      localization: {
        defaultLocale: 'en',
        locales: ['en', 'de'],
      },
    } as Config)

    const adapter = createAdapter(config)

    buildRawSchema({
      adapter,
      setColumnID,
    })

    expect(adapter.rawTables.pages_blocks_headline).toBeDefined()
    expect(adapter.rawTables.pages_blocks_headline.columns._locale).toBeDefined()
    expect(adapter.rawTables.pages_blocks_headline_2).toBeUndefined()
    expect(adapter.rawTables.pages_blocks_headline_2_locales).toBeUndefined()
    expect(adapter.rawTables.posts_blocks_headline).toBeDefined()
    expect(adapter.rawTables.posts_blocks_headline.columns._locale).toBeDefined()
    expect(adapter.rawTables.posts_blocks_headline_2).toBeUndefined()
    expect(adapter.rawTables.posts_blocks_headline_2_locales).toBeUndefined()
  })

  it('should lead the _locales unique index with _parent_id so parent-only lookups use it', async () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'posts',
          fields: [
            {
              name: 'title',
              type: 'text',
              localized: true,
            },
          ],
          versions: true,
        },
      ],
      localization: {
        defaultLocale: 'en',
        locales: ['en', 'de'],
      },
    } as Config)

    const adapter = createAdapter(config)

    buildRawSchema({ adapter, setColumnID })

    const localesIndex = adapter.rawTables.posts_locales?.indexes._localeParent
    expect(localesIndex).toBeDefined()
    expect(localesIndex?.unique).toBe(true)
    expect(localesIndex?.on).toEqual(['_parentID', '_locale'])

    const versionLocalesIndex = adapter.rawTables._posts_versions_locales?.indexes._localeParent
    expect(versionLocalesIndex).toBeDefined()
    expect(versionLocalesIndex?.unique).toBe(true)
    expect(versionLocalesIndex?.on).toEqual(['_parentID', '_locale'])
  })

  it('should warn when a localized field pushes the _locales companion table past 63 chars', async () => {
    // Base table name (61 chars) is under the limit, but `${base}_locales` (69) overflows it.
    const longSlug = `localized_collection_${'x'.repeat(40)}`

    const config = sanitizeConfig({
      collections: [
        {
          slug: longSlug,
          fields: [
            {
              name: 'title',
              type: 'text',
              localized: true,
            },
          ],
          timestamps: false,
          versions: false,
        },
      ],
      localization: {
        defaultLocale: 'en',
        locales: ['en', 'de'],
      },
    } as Config)

    const warn = vi.fn()
    const adapter = createAdapter(config, warn)

    buildRawSchema({ adapter, setColumnID })

    expect(adapter.rawTables[`${longSlug}_locales`]).toBeDefined()

    expect(() => checkTruncatedIdentifiers({ adapter, logWarnings: true })).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain(`${longSlug}_locales`)
  })

  it('should not warn when the _locales companion table fits within 63 chars', async () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'short_localized',
          fields: [
            {
              name: 'title',
              type: 'text',
              localized: true,
            },
          ],
          timestamps: false,
          versions: false,
        },
      ],
      localization: {
        defaultLocale: 'en',
        locales: ['en', 'de'],
      },
    } as Config)

    const warn = vi.fn()
    const adapter = createAdapter(config, warn)

    buildRawSchema({ adapter, setColumnID })

    expect(adapter.rawTables.short_localized_locales).toBeDefined()

    checkTruncatedIdentifiers({ adapter, logWarnings: true })

    expect(warn).not.toHaveBeenCalled()
  })

  it('should keep array sub-table index and foreign key names within 63 chars', async () => {
    const arrayFieldName = 'a'.repeat(58)

    const config = sanitizeConfig({
      collections: [
        {
          slug: 'p',
          fields: [
            {
              name: arrayFieldName,
              type: 'array',
              fields: [{ name: 'title', type: 'text' }],
            },
          ],
          timestamps: false,
          versions: false,
        },
      ],
    } as Config)

    const warn = vi.fn()
    const adapter = createAdapter(config, warn)

    buildRawSchema({ adapter, setColumnID })

    const arrayTable = adapter.rawTables[`p_${arrayFieldName}`]

    expect(arrayTable).toBeDefined()

    const names = [
      arrayTable.indexes._orderIdx.name,
      arrayTable.indexes._parentIDIdx.name,
      arrayTable.foreignKeys._parentIDFk.name,
    ]

    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(63)
      expect(name).toMatch(/_[\da-f]{8}_(idx|fk)$/)
    }

    expect(new Set(names).size).toBe(names.length)

    checkTruncatedIdentifiers({ adapter, logWarnings: true })

    expect(warn).not.toHaveBeenCalled()
  })

  it('should move a relationship foreign key past 63 chars to a named table-level foreign key', async () => {
    const groupName = 'g'.repeat(40)

    const config = sanitizeConfig({
      collections: [
        {
          slug: 'p',
          fields: [
            {
              name: groupName,
              type: 'group',
              fields: [{ name: 'author', type: 'relationship', relationTo: 'authors' }],
            },
          ],
          timestamps: false,
          versions: false,
        },
        {
          slug: 'authors',
          fields: [],
          timestamps: false,
          versions: false,
        },
      ],
    } as Config)

    const adapter = createAdapter(config)

    buildRawSchema({ adapter, setColumnID })

    const table = adapter.rawTables.p
    const columnKey = `${groupName}_author`

    expect(table.columns[columnKey].reference).toBeUndefined()

    const foreignKey = table.foreignKeys?.[`${columnKey}Fk`]

    expect(foreignKey).toBeDefined()
    expect(foreignKey?.name.length).toBeLessThanOrEqual(63)
    expect(foreignKey?.name.endsWith('_fk')).toBe(true)
    expect(foreignKey?.columns).toEqual([columnKey])
    expect(foreignKey?.foreignColumns).toEqual([{ name: 'id', table: 'authors' }])
    expect(foreignKey?.onDelete).toBe('set null')
  })

  it('should keep the inline reference for a relationship foreign key within 63 chars', async () => {
    const config = sanitizeConfig({
      collections: [
        {
          slug: 'posts',
          fields: [{ name: 'author', type: 'relationship', relationTo: 'authors' }],
          timestamps: false,
          versions: false,
        },
        {
          slug: 'authors',
          fields: [],
          timestamps: false,
          versions: false,
        },
      ],
    } as Config)

    const adapter = createAdapter(config)

    buildRawSchema({ adapter, setColumnID })

    const table = adapter.rawTables.posts

    expect(table.columns.author.reference).toEqual({
      name: 'id',
      onDelete: 'set null',
      table: 'authors',
    })
    expect(table.foreignKeys?.authorFk).toBeUndefined()
  })

  it('should keep sub-table index and foreign key names of up to 63 chars unchanged', () => {
    // `p_` + 48 chars + `_parent_id_idx` is 64 chars, `_parent_id_fk` 63 and `_order_idx` 60.
    // Only the index over 63 chars is renamed; names Postgres already stores in full stay as they are.
    const arrayFieldName = 'a'.repeat(48)

    const config = sanitizeConfig({
      collections: [
        {
          slug: 'p',
          fields: [{ name: arrayFieldName, type: 'array', fields: [{ name: 't', type: 'text' }] }],
          timestamps: false,
          versions: false,
        },
      ],
    } as Config)

    const adapter = createAdapter(config)

    buildRawSchema({ adapter, setColumnID })

    const tableName = `p_${arrayFieldName}`
    const arrayTable = adapter.rawTables[tableName]

    expect(arrayTable.indexes._orderIdx.name).toBe(`${tableName}_order_idx`)
    expect(arrayTable.foreignKeys._parentIDFk.name).toBe(`${tableName}_parent_id_fk`)
    expect(arrayTable.indexes._parentIDIdx.name).not.toBe(`${tableName}_parent_id_idx`)
    expect(arrayTable.indexes._parentIDIdx.name).toHaveLength(63)
  })

  it('should not rename long sub-table identifiers on other tables when a sibling field is added', () => {
    const prefix = 'x'.repeat(54)

    const buildArrayTable = (fieldNames: string[]) => {
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: fieldNames.map((name) => ({
              name,
              type: 'array' as const,
              fields: [{ name: 't', type: 'text' as const }],
            })),
            timestamps: false,
            versions: false,
          },
        ],
      } as Config)

      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      const table = adapter.rawTables[`p_${prefix}_beta`]

      return {
        foreignKeys: Object.values(table.foreignKeys).map(({ name }) => name),
        indexes: Object.values(table.indexes).map(({ name }) => name),
      }
    }

    const before = buildArrayTable([`${prefix}_alpha`, `${prefix}_beta`])
    const after = buildArrayTable([`${prefix}_aaa`, `${prefix}_alpha`, `${prefix}_beta`])

    expect(after).toEqual(before)
  })

  it('should not rename identifiers or move foreign keys on non-Postgres adapters', () => {
    const arrayFieldName = 'a'.repeat(58)
    const groupName = 'g'.repeat(40)

    const config = sanitizeConfig({
      collections: [
        {
          slug: 'p',
          fields: [
            { name: arrayFieldName, type: 'array', fields: [{ name: 't', type: 'text' }] },
            {
              name: groupName,
              type: 'group',
              fields: [{ name: 'author', type: 'relationship', relationTo: 'authors' }],
            },
          ],
          timestamps: false,
          versions: false,
        },
        { slug: 'authors', fields: [], timestamps: false, versions: false },
      ],
    } as Config)

    const adapter = createAdapter(config, undefined, 'sqlite')

    buildRawSchema({ adapter, setColumnID })

    const arrayTableName = `p_${arrayFieldName}`
    const arrayTable = adapter.rawTables[arrayTableName]

    expect(arrayTable.indexes._orderIdx.name).toBe(`${arrayTableName}_order_idx`)
    expect(arrayTable.indexes._parentIDIdx.name).toBe(`${arrayTableName}_parent_id_idx`)
    expect(arrayTable.foreignKeys._parentIDFk.name).toBe(`${arrayTableName}_parent_id_fk`)

    const columnKey = `${groupName}_author`

    expect(adapter.rawTables.p.columns[columnKey].reference).toEqual({
      name: 'id',
      onDelete: 'set null',
      table: 'authors',
    })
    expect(adapter.rawTables.p.foreignKeys?.[`${columnKey}Fk`]).toBeUndefined()
  })

  describe('sub-tables named like a companion table', () => {
    const buildCollection = (fields: CollectionConfig['fields']) => {
      const config = sanitizeConfig({
        collections: [
          { slug: 'p', fields, timestamps: false, versions: false },
          { slug: 'authors', fields: [], timestamps: false, versions: false },
        ],
      } as Config)

      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      return adapter
    }

    it('should rename an array table that shares its name with the relationships table', () => {
      const adapter = buildCollection([
        { name: 'rels', type: 'array', fields: [{ name: 'value', type: 'text' }] },
        { name: 'authors', type: 'relationship', hasMany: true, relationTo: 'authors' },
      ])

      expect(adapter.tableNameMap.get('p_rels')).toBe('p_rels_field')
      expect(adapter.rawTables.p_rels_field.columns.value).toBeDefined()
      expect(adapter.rawTables.p_rels.columns.authorsID).toBeDefined()
      expect(adapter.rawTables.p_rels.columns.value).toBeUndefined()
    })

    it('should rename array and select tables that share their names with the texts and numbers tables', () => {
      const adapter = buildCollection([
        { name: 'numbers', type: 'array', fields: [{ name: 'drawPosition', type: 'number' }] },
        { name: 'texts', type: 'select', hasMany: true, options: ['a', 'b'] },
        { name: 'scores', type: 'number', hasMany: true },
        { name: 'tags', type: 'text', hasMany: true },
      ])

      expect(adapter.tableNameMap.get('p_numbers')).toBe('p_numbers_field')
      expect(adapter.tableNameMap.get('p_texts')).toBe('p_texts_field')
      expect(adapter.rawTables.p_numbers_field.columns.drawPosition).toBeDefined()
      expect(adapter.rawTables.p_numbers.columns.number).toBeDefined()
      expect(adapter.rawTables.p_texts.columns.text).toBeDefined()
    })

    it('should pick an unused name when the suffixed name is taken by another field', () => {
      const adapter = buildCollection([
        { name: 'numbers', type: 'array', fields: [{ name: 'drawPosition', type: 'number' }] },
        { name: 'numbersField', type: 'array', fields: [{ name: 'label', type: 'text' }] },
        { name: 'scores', type: 'number', hasMany: true },
      ])

      expect(adapter.tableNameMap.get('p_numbers')).toBe('p_numbers_field_2')
      expect(adapter.tableNameMap.get('p_numbers_field')).toBe('p_numbers_field')
      expect(adapter.rawTables.p_numbers_field_2.columns.drawPosition).toBeDefined()
      expect(adapter.rawTables.p_numbers_field.columns.label).toBeDefined()
      expect(adapter.rawTables.p_numbers_field.columns.drawPosition).toBeUndefined()
      expect(adapter.rawTables.p_numbers.columns.number).toBeDefined()
    })

    it('should not rename into a name used as a prefix by nested tables', () => {
      // Only `p_numbers_field_items` exists, not `p_numbers_field`. Renaming `p_numbers` to
      // `p_numbers_field` would turn its nested `items` table into `p_numbers_field_items` too.
      const adapter = buildCollection([
        {
          name: 'numbers',
          type: 'array',
          fields: [
            { name: 'items', type: 'array', fields: [{ name: 'position', type: 'number' }] },
          ],
        },
        {
          name: 'numbersFieldItems',
          type: 'array',
          fields: [{ name: 'label', type: 'text' }],
        },
        { name: 'scores', type: 'number', hasMany: true },
      ])

      expect(adapter.tableNameMap.get('p_numbers')).toBe('p_numbers_field_2')
      expect(adapter.rawTables.p_numbers_field_2_items.columns.position).toBeDefined()
      expect(adapter.rawTables.p_numbers_field_items.columns.label).toBeDefined()
      expect(adapter.rawTables.p_numbers_field_items.columns.position).toBeUndefined()
    })

    it('should rename a nested table that clashes only after its parent was renamed', () => {
      // `p_numbers` is renamed to `p_numbers_field` because of the `scores` numbers table. Its
      // nested `locales` array then becomes `p_numbers_field_locales`, the name of the renamed
      // array's own locales table.
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: [
              {
                name: 'numbers',
                type: 'array',
                fields: [
                  { name: 'title', type: 'text', localized: true },
                  { name: 'locales', type: 'array', fields: [{ name: 'code', type: 'text' }] },
                ],
              },
              { name: 'scores', type: 'number', hasMany: true },
            ],
            timestamps: false,
            versions: false,
          },
        ],
        localization: { defaultLocale: 'en', locales: ['en', 'de'] },
      } as Config)

      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      const numbersTableName = adapter.tableNameMap.get('p_numbers')!
      const nestedLocalesTableName = adapter.tableNameMap.get(`${numbersTableName}_locales`)!

      expect(numbersTableName).toBe('p_numbers_field')
      expect(nestedLocalesTableName).not.toBe('p_numbers_field_locales')
      expect(adapter.rawTables[nestedLocalesTableName].columns.code).toBeDefined()
      expect(adapter.rawTables.p_numbers_field_locales.columns.title).toBeDefined()
      expect(adapter.rawTables.p_numbers_field_locales.columns.code).toBeUndefined()
    })

    it('should keep the table name when there is no companion table with that name', () => {
      // No `hasMany` number or text fields, so there are no `p_numbers` or `p_texts` companion tables.
      const adapter = buildCollection([
        { name: 'numbers', type: 'array', fields: [{ name: 'drawPosition', type: 'number' }] },
        { name: 'texts', type: 'array', fields: [{ name: 'value', type: 'text' }] },
      ])

      expect(adapter.tableNameMap.get('p_numbers')).toBe('p_numbers')
      expect(adapter.tableNameMap.get('p_texts')).toBe('p_texts')
      expect(adapter.rawTables.p_numbers.columns.drawPosition).toBeDefined()
      expect(adapter.rawTables.p_texts.columns.value).toBeDefined()
      expect(adapter.rawTables.p_numbers_field).toBeUndefined()
    })

    it('should rename an array table that takes the name of a companion table built before it', () => {
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: [
              {
                name: 'items',
                type: 'array',
                fields: [{ name: 'title', type: 'text', localized: true }],
              },
              { name: 'itemsLocales', type: 'array', fields: [{ name: 'label', type: 'text' }] },
            ],
            timestamps: false,
            versions: false,
          },
        ],
        localization: { defaultLocale: 'en', locales: ['en', 'es'] },
      } as Config)
      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      expect(adapter.tableNameMap.get('p_items_locales')).toBe('p_items_locales_field')
      expect(adapter.rawTables.p_items_locales.columns.title).toBeDefined()
      expect(adapter.rawTables.p_items_locales.columns.label).toBeUndefined()
      expect(adapter.rawTables.p_items_locales_field.columns.label).toBeDefined()
    })

    it('should not rename an array table that takes the dbName of a collection built after it', () => {
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: [{ name: 'items', type: 'array', fields: [{ name: 'label', type: 'text' }] }],
            timestamps: false,
            versions: false,
          },
          {
            slug: 'q',
            dbName: 'p_items',
            fields: [{ name: 'title', type: 'text' }],
            timestamps: false,
            versions: false,
          },
        ],
      } as Config)
      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      expect(adapter.tableNameMap.get('p_items')).toBe('p_items')
      expect(adapter.rawTables.p_items.columns.title).toBeDefined()
      expect(adapter.subTableNameReplacements?.size).toBe(0)
      expect(adapter.sharedTableNames).toEqual(new Set(['p_items']))
    })

    it('should keep the replacement name within the identifier length limit', () => {
      const slug = 'a'.repeat(51)
      const config = sanitizeConfig({
        collections: [
          {
            slug,
            fields: [
              {
                name: 'numbers',
                type: 'array',
                fields: [{ name: 'drawPosition', type: 'number' }],
              },
              { name: 'scores', type: 'number', hasMany: true },
            ],
            timestamps: false,
            versions: false,
          },
        ],
      } as Config)
      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      const replacement = adapter.tableNameMap.get(`${slug}_numbers`)

      expect(replacement).toHaveLength(63)
      expect(replacement?.endsWith('_field')).toBe(true)
      expect(adapter.rawTables[replacement!].columns.drawPosition).toBeDefined()
    })

    it('should not rename a table to the name of an enum', () => {
      const adapter = buildCollection([
        { name: 'numbers', type: 'array', fields: [{ name: 'drawPosition', type: 'number' }] },
        { name: 'scores', type: 'number', hasMany: true },
        { name: 'status', type: 'select', enumName: 'p_numbers_field', options: ['a', 'b'] },
      ])

      expect(adapter.tableNameMap.get('p_numbers')).toBe('p_numbers_field_2')
      expect(adapter.rawTables.p_numbers_field).toBeUndefined()
    })

    it('should not give a hasMany select enum the dbName of its table', () => {
      const adapter = buildCollection([
        { name: 'tags', type: 'select', dbName: 'p_tags_custom', hasMany: true, options: ['a'] },
      ])

      expect(adapter.rawTables.p_tags_custom.columns.value).toMatchObject({
        enumName: 'enum_p_tags_custom',
      })
    })

    it('should not give a renamed hasMany select table and its enum the same name', () => {
      const adapter = buildCollection([
        { name: 'values', type: 'select', dbName: 'p_numbers', hasMany: true, options: ['a'] },
        { name: 'scores', type: 'number', hasMany: true },
      ])

      expect(adapter.tableNameMap.get('p_values')).toBe('p_numbers_field')
      expect(adapter.rawTables.p_numbers_field.columns.value).toMatchObject({
        enumName: 'enum_p_numbers_field',
      })
      expect(adapter.rawTables.p_numbers.columns.number).toBeDefined()
    })

    it('should keep the enumName of a hasMany select that sets one', () => {
      const adapter = buildCollection([
        {
          name: 'tags',
          type: 'select',
          dbName: 'p_tags_custom',
          enumName: 'tags_enum',
          hasMany: true,
          options: ['a'],
        },
      ])

      expect(adapter.rawTables.p_tags_custom.columns.value).toMatchObject({
        enumName: 'tags_enum',
      })
    })

    it('should not report a locales table for an array whose only localized field is a hasMany number', () => {
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: [
              {
                name: 'items',
                type: 'array',
                fields: [{ name: 'scores', type: 'number', hasMany: true, localized: true }],
              },
              {
                name: 'withTitle',
                type: 'array',
                fields: [{ name: 'title', type: 'text', localized: true }],
              },
            ],
            timestamps: false,
            versions: false,
          },
        ],
        localization: { defaultLocale: 'en', locales: ['en', 'es'] },
      } as Config)
      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      expect(hasCompanionRelation({ adapter, relation: '_locales', tableName: 'p_items' })).toBe(
        false,
      )
      expect(
        hasCompanionRelation({ adapter, relation: '_locales', tableName: 'p_with_title' }),
      ).toBe(true)
    })

    it('should warn about renamed tables', () => {
      const adapter = buildCollection([
        { name: 'numbers', type: 'array', fields: [{ name: 'drawPosition', type: 'number' }] },
        { name: 'scores', type: 'number', hasMany: true },
      ])
      const warn = vi.fn()

      warnRenamedSubTables({ adapter: { ...adapter, payload: { logger: { warn } } } as any })

      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('p_numbers -> p_numbers_field')
    })

    it('should warn with the name a nested table had before its parent was renamed', () => {
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: [
              {
                name: 'numbers',
                type: 'array',
                fields: [
                  { name: 'title', type: 'text', localized: true },
                  { name: 'locales', type: 'array', fields: [{ name: 'code', type: 'text' }] },
                ],
              },
              { name: 'scores', type: 'number', hasMany: true },
            ],
            timestamps: false,
            versions: false,
          },
        ],
        localization: { defaultLocale: 'en', locales: ['en', 'de'] },
      } as Config)
      const adapter = createAdapter(config)
      const warn = vi.fn()

      buildRawSchema({ adapter, setColumnID })
      warnRenamedSubTables({ adapter: { ...adapter, payload: { logger: { warn } } } as any })

      expect(warn.mock.calls[0][0]).toContain('p_numbers_locales -> p_numbers_field_locales_field')
      expect(warn.mock.calls[0][0]).not.toContain('p_numbers_field_locales ->')
    })

    it('should not warn when no table was renamed', () => {
      const adapter = buildCollection([
        { name: 'numbers', type: 'array', fields: [{ name: 'drawPosition', type: 'number' }] },
      ])
      const warn = vi.fn()

      warnRenamedSubTables({ adapter: { ...adapter, payload: { logger: { warn } } } as any })

      expect(warn).not.toHaveBeenCalled()
    })
  })

  describe('tables that share a name without a companion table', () => {
    const arrayField = (name: string, fieldName = 'value') => ({
      name,
      type: 'array' as const,
      fields: [{ name: fieldName, type: 'text' as const }],
    })

    // Each config builds the same schema as before: the later table replaces the earlier one.
    // Renaming either table would change the schema of projects that run today.
    it.each([
      {
        name: 'an array and a named tab array that convert to the same name',
        config: {
          globals: [
            {
              slug: 'site-settings',
              fields: [
                arrayField('socialLinks', 'url'),
                {
                  type: 'tabs',
                  tabs: [{ name: 'social', fields: [arrayField('links', 'url')] }],
                },
              ],
              versions: false,
            },
          ],
        },
        tableName: 'site_settings_social_links',
      },
      {
        name: 'two arrays that convert to the same name',
        config: {
          collections: [
            {
              slug: 'p',
              fields: [arrayField('fooBar', 'a'), arrayField('foo_bar', 'b')],
              versions: false,
            },
          ],
        },
        tableName: 'p_foo_bar',
      },
      {
        name: 'an array and a hasMany select that convert to the same name',
        config: {
          collections: [
            {
              slug: 'p',
              fields: [
                { name: 'fooBar', type: 'select', hasMany: true, options: ['a'] },
                arrayField('foo_bar'),
              ],
              versions: false,
            },
          ],
        },
        tableName: 'p_foo_bar',
      },
      {
        name: 'an array and a collection with the same table name',
        config: {
          collections: [
            { slug: 'p', fields: [arrayField('items')], versions: false },
            { slug: 'p-items', fields: [{ name: 'title', type: 'text' }], versions: false },
          ],
        },
        tableName: 'p_items',
      },
      {
        name: 'a relationships table and a collection with the same table name',
        config: {
          collections: [
            {
              slug: 'posts',
              fields: [
                { name: 'related', type: 'relationship', hasMany: true, relationTo: 'posts' },
              ],
              versions: false,
            },
            { slug: 'posts-rels', fields: [{ name: 'title', type: 'text' }], versions: false },
          ],
        },
        tableName: 'posts_rels',
      },
      {
        name: 'two collections with the same dbName',
        config: {
          collections: [
            { slug: 'a', dbName: 'shared', fields: [{ name: 'x', type: 'text' }], versions: false },
            { slug: 'b', dbName: 'shared', fields: [{ name: 'y', type: 'text' }], versions: false },
          ],
        },
        tableName: 'shared',
      },
    ])('should keep the schema of $name', ({ config, tableName }) => {
      const adapter = createAdapter(sanitizeConfig(config as Config))

      buildRawSchema({ adapter, setColumnID })

      expect(adapter.rawTables[tableName]).toBeDefined()
      expect(adapter.subTableNameReplacements?.size).toBe(0)
      expect(adapter.sharedTableNames?.has(tableName)).toBe(true)
    })

    it('should keep the tables of an array and a collection with the same table name', () => {
      const config = sanitizeConfig({
        collections: [
          { slug: 'p', fields: [arrayField('items')], versions: false },
          { slug: 'p-items', fields: [{ name: 'title', type: 'text' }], versions: false },
        ],
      } as Config)
      const adapter = createAdapter(config)

      buildRawSchema({ adapter, setColumnID })

      expect(adapter.tableNameMap.get('p')).toBe('p')
      expect(adapter.tableNameMap.get('p_items')).toBe('p_items')
      expect(adapter.rawTables.p_items.columns.title).toBeDefined()
    })

    it('should warn about shared table names', () => {
      const config = sanitizeConfig({
        collections: [
          {
            slug: 'p',
            fields: [arrayField('fooBar', 'a'), arrayField('foo_bar', 'b')],
            versions: false,
          },
        ],
      } as Config)
      const adapter = createAdapter(config)
      const warn = vi.fn()

      buildRawSchema({ adapter, setColumnID })
      warnSharedTableNames({ adapter: { ...adapter, payload: { logger: { warn } } } as any })

      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('p_foo_bar')
    })

    it('should not warn when no table name is shared', () => {
      const config = sanitizeConfig({
        collections: [{ slug: 'p', fields: [arrayField('items')], versions: false }],
      } as Config)
      const adapter = createAdapter(config)
      const warn = vi.fn()

      buildRawSchema({ adapter, setColumnID })
      warnSharedTableNames({ adapter: { ...adapter, payload: { logger: { warn } } } as any })

      expect(warn).not.toHaveBeenCalled()
    })
  })
})
